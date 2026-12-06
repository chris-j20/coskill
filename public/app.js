import { marked } from '/vendor/marked.js';
import DOMPurify from '/vendor/dompurify.js';

const byId = id => document.getElementById(id);
const app = document.querySelector('.app');
const search = byId('search');
const source = byId('source');
const reader = byId('reader');
const markdown = byId('markdown');
const kindNames = { personal: 'Personal skills', workspace: 'Project skills', plugin: 'Plugin skills', custom: 'Custom directories' };
const svgNamespace = 'http://www.w3.org/2000/svg';
const number = new Intl.NumberFormat();
let results = [];
let defaultSkill;
let current;
let pendingDocument;
let documentSequence = 0;
let listSequence = 0;
let debounce;
let toastTimer;
let rawMode = false;
let sections = new Map();
let scrollScheduled = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function icon(name) {
  const svg = document.createElementNS(svgNamespace, 'svg');
  const use = document.createElementNS(svgNamespace, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '/icons.svg#' + name);
  svg.append(use);
  return svg;
}

function href(id, file = 'SKILL.md', section) {
  const route = new URLSearchParams({ skill: id });
  if (file !== 'SKILL.md') route.set('file', file);
  if (section) route.set('section', section);
  return '#' + route;
}

async function api(path, options) {
  const response = await fetch(path, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Coskill could not complete the request.');
  return payload;
}

function setStatus(message) {
  const status = byId('list-status');
  status.textContent = message;
  status.hidden = !message;
}

function setSelectedRow() {
  for (const link of byId('skill-list').querySelectorAll('a')) {
    if (link.dataset.id === (pendingDocument?.id ?? current?.id)) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

function renderRows() {
  const duplicates = new Map();
  for (const skill of results) {
    const key = skill.name + '\0' + skill.locations[0].label;
    duplicates.set(key, (duplicates.get(key) || 0) + 1);
  }

  const rows = results.map(skill => {
    const li = element('li');
    const link = element('a', 'skill-row');
    link.href = href(skill.id);
    link.dataset.id = skill.id;
    link.title = skill.description || skill.name;
    const file = element('span', 'skill-icon');
    file.append(icon('file'));
    const info = element('span', 'skill-info');
    const location = skill.locations.find(item => item.source === source.value || item.group === source.value || item.kind === source.value) ?? skill.locations[0];
    const ambiguous = duplicates.get(skill.name + '\0' + skill.locations[0].label) > 1;
    let label = location.label;
    if (ambiguous && location.kind === 'plugin') {
      const [, collection, version] = /\/cache\/([^/]+)\/[^/]+\/([^/]+)\/skills\//.exec(location.path) || [];
      if (collection === 'chatgpt-global') label += ' · ChatGPT';
      else if (version) label += ' · ' + version;
    }
    info.append(element('span', 'skill-name', skill.name), element('span', 'skill-source', label));
    link.append(file, info, icon('chevron'));
    li.append(link);
    return li;
  });
  byId('skill-list').replaceChildren(...rows);
  setSelectedRow();
}

function renderSources(sources, warnings, total) {
  const available = sources.filter(item => item.count);
  const selected = source.value;
  const options = [new Option('All sources', '')];
  for (const [kind, label] of Object.entries(kindNames)) {
    const items = available.filter(item => item.kind === kind);
    if (!items.length) continue;
    const group = element('optgroup');
    group.label = label;
    group.append(new Option('All ' + label.toLowerCase(), kind));
    const unique = new Map();
    for (const item of items) {
      const name = item.kind === 'plugin' && items.some(other => other.id !== item.id && other.label === item.label)
        ? item.label + ' · ' + item.path.split('/').at(-2) + ' (' + item.path.split('/').at(-4) + ')'
        : item.label;
      const id = item.group ?? item.id;
      if (!unique.has(id)) group.append(new Option(name, id));
      unique.set(id, name);
    }
    options.push(group);
  }
  source.replaceChildren(...options);
  source.value = [...source.options].some(option => option.value === selected) ? selected : '';

  byId('sources-label').textContent = number.format(sources.length) + (sources.length === 1 ? ' directory' : ' directories');
  byId('sources-intro').textContent = number.format(total) + (total === 1 ? ' skill' : ' skills') + ' across ' + number.format(sources.length) + (sources.length === 1 ? ' directory.' : ' directories.');
  byId('source-list').replaceChildren(...sources.map(item => {
    const li = element('li');
    const row = element('div', 'source-meta');
    row.append(element('strong', '', item.label), element('small', '', item.count + (item.count === 1 ? ' skill' : ' skills')));
    li.append(row, element('code', '', item.path));
    return li;
  }));
  const warning = byId('scan-warnings');
  warning.hidden = !warnings.length;
  warning.textContent = warnings.map(item => item.message + ' · ' + item.path).join('\n');
  warning.title = warnings.length ? 'Some paths could not be read' : '';
}

async function refreshList() {
  const sequence = ++listSequence;
  const params = new URLSearchParams({ q: search.value, source: source.value });
  const data = await api('/api/library?' + params);
  if (sequence !== listSequence) return;
  results = data.skills;
  if (!search.value.trim() && !source.value) {
    defaultSkill = results[0];
    renderSources(data.sources, data.warnings, data.total);
  }
  byId('count').textContent = search.value.trim() || source.value
    ? number.format(results.length) + ' of ' + number.format(data.total)
    : number.format(data.total) + (data.total === 1 ? ' skill' : ' skills');
  renderRows();
  setStatus(results.length ? '' : data.total ? 'No skills match. Try another search or source.' : 'No SKILL.md files found. Check your skill directories.');
  return data;
}

function setReaderStatus(title, message = '') {
  byId('reader-grid').hidden = true;
  byId('reader-empty').hidden = false;
  byId('reader-status').textContent = title;
  byId('reader-message').textContent = message;
}

function cleanSlug(text) {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replace(/\s+/g, '-');
}

function decode(text) {
  try { return decodeURIComponent(text); }
  catch { return text; }
}

function resolveLink(link, file) {
  const [local, fragment] = link.split('#', 2);
  const reference = decode(local.split('?', 1)[0]);
  if (reference.startsWith('/') || reference.startsWith('~') || reference.includes('\\')) return {};
  return {
    file: reference ? file.split('/').slice(0, -1).concat(reference).join('/') : file,
    section: fragment ? decode(fragment) : undefined,
  };
}

function renderMarkdown(doc) {
  const content = DOMPurify.sanitize(marked.parse(doc.body, { gfm: true }), {
    RETURN_DOM_FRAGMENT: true, USE_PROFILES: { html: true },
    FORBID_TAGS: ['iframe', 'audio', 'video', 'source', 'form', 'button', 'select', 'textarea', 'label'],
    FORBID_ATTR: ['style', 'srcset', 'id', 'name', 'target', 'autofocus'],
  });

  const first = content.firstElementChild;
  const fallback = doc.file === 'SKILL.md' ? doc.name : doc.file.split('/').at(-1).replace(/\.(md|markdown)$/i, '');
  const title = first?.tagName === 'H1' && first.textContent.trim() ? first.textContent.trim() : fallback;
  if (first?.tagName === 'H1') first.remove();
  byId('document-title').textContent = title;
  document.title = title + ' · Coskill';

  sections = new Map();
  const headingLinks = [];
  for (const heading of content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const text = heading.textContent.trim();
    if (!text) continue;
    const base = cleanSlug(text) || 'section';
    let slug = base;
    for (let index = 1; sections.has(slug); index++) slug = base + '-' + index;
    heading.id = 'doc-' + slug;
    sections.set(slug, heading);
    if (heading.matches('h1,h2,h3')) {
      const li = element('li', heading.tagName === 'H3' ? 'nested' : '');
      const link = element('a', '', text);
      link.href = href(doc.id, doc.file, slug);
      link.dataset.section = slug;
      li.append(link);
      headingLinks.push(li);
    }
  }
  if (first?.tagName === 'H1') {
    const titleSlug = cleanSlug(title);
    if (titleSlug && !sections.has(titleSlug)) sections.set(titleSlug, byId('document-title'));
  }
  byId('headings').replaceChildren(...headingLinks);

  for (const link of content.querySelectorAll('a[href]')) {
    const target = link.getAttribute('href').trim();
    if (/^(https?:|mailto:)/i.test(target)) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      continue;
    }
    const reference = resolveLink(target, doc.file);
    if (reference.file && /\.(md|markdown)$/i.test(reference.file) && !/^[a-z][a-z+.-]*:/i.test(target)) {
      link.href = href(doc.id, reference.file, reference.section);
    } else {
      link.removeAttribute('href');
      link.classList.add('unavailable');
      link.title = 'Open the source directory to access this file.';
    }
  }
  for (const image of content.querySelectorAll('img')) {
    const target = image.getAttribute('src')?.trim() || '';
    const reference = resolveLink(target, doc.file);
    const omit = () => image.replaceWith(element('span', 'unavailable', image.alt || 'Image unavailable'));
    if (!target || !reference.file || /^(?:[a-z][a-z+.-]*:|\/)/i.test(target) || !/\.(png|jpe?g|gif|webp|avif)$/i.test(reference.file)) {
      omit();
      continue;
    }
    image.addEventListener('error', omit, { once: true });
    image.src = '/api/asset/' + doc.id + '?' + new URLSearchParams({ file: reference.file });
    image.loading = 'lazy';
  }
  for (const table of content.querySelectorAll('table')) {
    const wrapper = element('div', 'table-wrapper');
    wrapper.tabIndex = 0;
    wrapper.setAttribute('role', 'region');
    wrapper.setAttribute('aria-label', 'Markdown table');
    table.replaceWith(wrapper);
    wrapper.append(table);
  }
  markdown.replaceChildren(content);
}

function renderDocument(doc) {
  renderMarkdown(doc);
  const description = doc.metadata.description || (doc.file === 'SKILL.md' ? doc.description : '');
  byId('description').textContent = description;
  byId('description').hidden = !description;
  byId('raw-content').querySelector('code').textContent = doc.raw;

  const location = doc.locations[0];
  const trail = [element('span', '', location.label), icon('chevron')];
  if (doc.file !== 'SKILL.md') {
    const skillLink = element('a', '', doc.name);
    skillLink.href = href(doc.id);
    trail.push(skillLink, icon('chevron'));
  }
  trail.push(element('span', '', doc.documentPath.split('/').at(-1)));
  byId('breadcrumbs').replaceChildren(...trail);

  byId('filename').textContent = doc.documentPath.split('/').at(-1);
  byId('copy-path').title = 'Copy full file path';
  byId('file-path').textContent = doc.documentPath;
  const aliases = [...new Set(doc.locations.map(entry => entry.path))].filter(path => path !== doc.path);
  byId('aliases').hidden = !aliases.length;
  byId('aliases').open = false;
  byId('alias-title').textContent = 'Also found in ' + aliases.length + (aliases.length === 1 ? ' location' : ' locations');
  byId('alias-list').replaceChildren(...aliases.map(path => element('li', '', path)));

  setMode(false);
  byId('reader-grid').hidden = false;
  byId('reader-empty').hidden = true;
  setSelectedRow();
}

function setMode(isRaw) {
  rawMode = isRaw;
  byId('raw').setAttribute('aria-pressed', String(isRaw));
  byId('preview').setAttribute('aria-pressed', String(!isRaw));
  byId('raw-content').hidden = !isRaw;
  byId('markdown').hidden = isRaw;
  byId('outline').hidden = isRaw || !byId('headings').children.length;
}

function selectSection(slug) {
  for (const link of byId('headings').querySelectorAll('a')) {
    if (link.dataset.section === slug) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  }
}

function goToSection(slug) {
  if (slug && rawMode) setMode(false);
  if (slug && sections.has(slug)) {
    const heading = sections.get(slug);
    for (let parent = heading.parentElement; parent && parent !== markdown; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    heading.scrollIntoView({ block: 'start' });
    selectSection(slug);
  } else {
    reader.scrollTop = 0;
    selectSection('');
  }
}

async function syncRoute({ focus = false, force = false } = {}) {
  const route = new URLSearchParams(location.hash.slice(1));
  const id = route.get('skill') || defaultSkill?.id;
  const file = route.get('file') ?? 'SKILL.md';
  const section = route.get('section');
  const sequence = ++documentSequence;
  if (route.has('skill')) app.classList.add('reader-open');
  if (!id) {
    pendingDocument = current = null;
    setReaderStatus('Your skill library is empty', 'Add a skill directory and rescan to start reading.');
    return;
  }
  if (!force && current?.id === id && current.file === file) {
    pendingDocument = null;
    if (byId('reader-grid').hidden) renderDocument(current);
    reader.removeAttribute('aria-busy');
    setSelectedRow();
    goToSection(section);
    if (focus && !section) byId('document-title').focus({ preventScroll: true });
    return;
  }

  pendingDocument = { id, file };
  setSelectedRow();
  reader.setAttribute('aria-busy', 'true');
  try {
    const doc = await api('/api/skill/' + encodeURIComponent(id) + '?' + new URLSearchParams({ file }));
    if (sequence !== documentSequence) return;
    current = doc;
    renderDocument(doc);
    goToSection(section);
    if (focus && !section) byId('document-title').focus({ preventScroll: true });
  } catch (error) {
    if (sequence !== documentSequence) return;
    current = null;
    setReaderStatus('This file could not be opened', error.message);
  } finally {
    if (sequence === documentSequence) {
      pendingDocument = null;
      reader.removeAttribute('aria-busy');
      setSelectedRow();
    }
  }
}

function navigate(hash, focus) {
  if (location.hash !== hash) history.pushState({}, '', hash);
  void syncRoute({ focus });
}

function showLibrary() {
  app.classList.remove('reader-open');
  if (location.hash) history.pushState({}, '', location.pathname);
}

function toast(message) {
  const node = byId('toast');
  node.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.textContent = ''; }, 2600);
}

async function copy(text, message) {
  try {
    await navigator.clipboard.writeText(text);
    toast(message);
  } catch {
    toast('Clipboard access is unavailable in this browser.');
  }
}

function queueSearch(delay = 130) {
  clearTimeout(debounce);
  ++listSequence;
  debounce = setTimeout(() => {
    refreshList().catch(error => setStatus(error.message));
  }, delay);
}

search.addEventListener('input', () => queueSearch());
search.addEventListener('focus', () => {
  if (matchMedia('(max-width: 680px)').matches) showLibrary();
});
source.addEventListener('change', () => queueSearch(0));
byId('search-form').addEventListener('submit', async event => {
  event.preventDefault();
  clearTimeout(debounce);
  try {
    await refreshList();
    if (results[0]) navigate(href(results[0].id), true);
  } catch (error) {
    setStatus(error.message);
  }
});
document.addEventListener('keydown', event => {
  if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey && !byId('sources').open
    && !event.target.closest('input, textarea, select, [contenteditable]')) {
    event.preventDefault();
    search.focus();
  }
});
document.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#skill="]');
  if (!link || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
  event.preventDefault();
  navigate(link.getAttribute('href'), !!link.closest('.skill-nav'));
});
window.addEventListener('hashchange', () => {
  if (!location.hash) app.classList.remove('reader-open');
  void syncRoute();
});
byId('back').addEventListener('click', () => {
  showLibrary();
  const link = byId('skill-list').querySelector('[aria-current="page"]');
  (link || search).focus();
});
byId('preview').addEventListener('click', () => setMode(false));
byId('raw').addEventListener('click', () => setMode(true));
byId('copy').addEventListener('click', () => current && copy(current.raw, 'Markdown copied.'));
byId('copy-path').addEventListener('click', () => current && copy(current.documentPath, 'File path copied.'));
byId('sources-button').addEventListener('click', () => byId('sources').showModal());
byId('close-sources').addEventListener('click', () => byId('sources').close());
reader.addEventListener('scroll', () => {
  if (scrollScheduled || rawMode || !current) return;
  scrollScheduled = true;
  requestAnimationFrame(() => {
    scrollScheduled = false;
    const limit = reader.getBoundingClientRect().top + 72;
    const links = [...byId('headings').querySelectorAll('a')];
    const crossed = links.filter(link => sections.get(link.dataset.section).getBoundingClientRect().top < limit);
    selectSection(crossed.at(-1)?.dataset.section || '');
  });
}, { passive: true });

byId('rescan').addEventListener('click', async () => {
  const button = byId('rescan');
  button.disabled = true;
  button.querySelector('span').textContent = 'Scanning…';
  try {
    const refreshed = await api('/api/rescan', { method: 'POST' });
    const unfiltered = await api('/api/library');
    defaultSkill = unfiltered.skills[0];
    renderSources(unfiltered.sources, unfiltered.warnings, unfiltered.total);
    await refreshList();
    await syncRoute({ force: true });
    toast(number.format(refreshed.count) + (refreshed.count === 1 ? ' skill indexed.' : ' skills indexed.'));
  } catch (error) {
    toast(error.message);
  } finally {
    button.disabled = false;
    button.querySelector('span').textContent = 'Rescan';
  }
});

try {
  await refreshList();
  await syncRoute();
} catch (error) {
  setStatus(error.message);
  setReaderStatus('Coskill could not load the library', 'Use Rescan to try again.');
}
