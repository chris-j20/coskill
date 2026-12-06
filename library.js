import { createHash } from 'node:crypto';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { FAILSAFE_SCHEMA, load } from 'js-yaml';

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const compare = collator.compare;
const skipped = new Set(['node_modules', 'vendor', 'dist', 'build', '__pycache__']);
const assetTypes = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
};

const isInside = (root, file) => {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
};

function locationsFor(workspace) {
  const base = path.basename(workspace);
  const group = 'workspace-' + createHash('sha256').update(workspace).digest('hex').slice(0, 12);
  return ['skills', '.agents/skills', '.codex/skills', '.claude/skills'].map(directory => ({
    directory: path.join(workspace, directory), label: base, group, kind: 'workspace', optional: true,
  }));
}

export function expand(value) {
  return path.resolve(value === '~' || value.startsWith('~/') ? path.join(homedir(), value.slice(1)) : value);
}

async function pluginRoots(directory) {
  const directories = async parent => {
    try {
      return (await readdir(parent, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const groups = await Promise.all((await directories(directory)).map(async group => {
    const groupPath = path.join(directory, group);
    return Promise.all((await directories(groupPath)).map(async label => {
      const plugin = path.join(groupPath, label);
      const versions = (await directories(plugin)).sort(compare).reverse();
      for (const version of versions) {
        const directory = path.join(plugin, version, 'skills');
        if (await stat(directory).then(info => info.isDirectory(), () => false)) {
          return { directory, label, version, kind: 'plugin', optional: true };
        }
      }
    }));
  }));
  return groups.flat().filter(Boolean).sort((a, b) => compare(a.label, b.label));
}

export async function discoverRoots({ home = homedir(), workspaces = [], roots = [], defaults = true } = {}) {
  const codexHome = expand(process.env.CODEX_HOME || path.join(home, '.codex'));
  const standard = [
    { directory: path.join(codexHome, 'skills'), label: 'Codex', kind: 'personal', optional: true },
    { directory: path.join(home, '.agents/skills'), label: 'Agents', kind: 'personal', optional: true },
    { directory: path.join(home, '.claude/skills'), label: 'Claude', kind: 'personal', optional: true },
  ];
  const projects = [...new Set([...(defaults ? [process.cwd()] : []), ...workspaces.map(expand)])];
  return [
    ...roots.map(expand).map(directory => ({
      directory, label: path.basename(directory) === 'skills' ? path.basename(path.dirname(directory)) : path.basename(directory),
      kind: 'custom',
    })),
    ...projects.flatMap(locationsFor),
    ...(defaults ? [...standard, ...await pluginRoots(path.join(codexHome, 'plugins/cache'))] : []),
  ];
}

export function splitDocument(source) {
  const markdown = source.replace(/^\uFEFF/, '');
  const frontmatter = /^---[ \t]*\r?\n([\s\S]*?)^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(markdown);
  if (frontmatter?.index !== 0) return { body: markdown, metadata: {} };
  try {
    const fields = load(frontmatter[1], { schema: FAILSAFE_SCHEMA });
    const metadata = Object.fromEntries(Object.entries(fields ?? {}).filter(([, value]) => typeof value === 'string'));
    return { body: markdown.slice(frontmatter[0].length).trimStart(), metadata };
  } catch {
    return { body: markdown, metadata: {} };
  }
}

export async function scanLibrary(roots) {
  const byPath = new Map();
  const cachedCopies = new Map();
  const sources = [];
  const warnings = [];

  async function add(file, root, source, seenFiles) {
    try {
      const canonical = await realpath(file);
      if (!(await stat(canonical)).isFile()) return;
      let skill = byPath.get(canonical);
      if (source.kind === 'plugin' && source.version) {
        const raw = await readFile(canonical, 'utf8');
        const release = [source.label, source.version, path.relative(source.path, file)];
        const key = createHash('sha256').update(JSON.stringify(release)).update(raw).digest('hex');
        skill ??= cachedCopies.get(key) ?? makeSkill(canonical, file, raw);
        cachedCopies.set(key, skill);
      } else {
        skill ??= makeSkill(canonical, file, await readFile(canonical, 'utf8'));
      }
      byPath.set(canonical, skill);
      if (!skill.locations.some(location => location.path === file && location.source === source.id)) {
        skill.locations.push({ path: file, source: source.id, group: source.group, label: source.label, kind: source.kind });
      }
      if (canonical === skill.path && isInside(root, canonical)) skill.scopes.add(root);
      seenFiles.add(skill.path);
    } catch (error) {
      warnings.push({ path: file, message: error.code || 'Unable to read skill' });
    }
  }

  async function walk(directory, root, source, ancestors, seenFiles) {
    try {
      const actual = await realpath(directory);
      if (ancestors.has(actual)) return;
      const entries = await readdir(directory, { withFileTypes: true });
      const manifest = entries.find(entry => entry.name === 'SKILL.md' && (entry.isFile() || entry.isSymbolicLink()));
      if (manifest) await add(path.join(directory, manifest.name), root, source, seenFiles);
      const next = new Set([...ancestors, actual]);
      for (const entry of entries) {
        if (entry.name === 'SKILL.md' || skipped.has(entry.name)) continue;
        if (entry.name.startsWith('.') && entry.name !== '.system') continue;
        const child = path.join(directory, entry.name);
        const linkedDirectory = entry.isSymbolicLink() && await stat(child).then(info => info.isDirectory(), () => false);
        if (entry.isDirectory() || linkedDirectory) await walk(child, root, source, next, seenFiles);
      }
    } catch (error) {
      warnings.push({ path: directory, message: error.code || 'Unable to scan directory' });
    }
  }

  for (const config of roots) {
    const { directory, label, kind, group, version, optional } = config;
    let root;
    try {
      root = await realpath(directory);
    } catch (error) {
      if (!optional || error.code !== 'ENOENT') warnings.push({ path: directory, message: error.code });
      continue;
    }
    const id = createHash('sha256').update(directory).update(kind).digest('hex').slice(0, 12);
    if (sources.some(source => source.id === id)) continue;
    const source = { id, label, kind, group, version, path: directory, count: 0 };
    const seenFiles = new Set();
    await walk(directory, root, source, new Set(), seenFiles);
    source.count = seenFiles.size;
    sources.push(source);
  }

  const skills = [...new Set(byPath.values())].sort((a, b) => compare(a.name, b.name) || compare(a.path, b.path));
  return { byId: new Map(skills.map(skill => [skill.id, skill])), skills, sources, warnings };
}

function makeSkill(canonical, file, raw) {
  const { body, metadata } = splitDocument(raw);
  return {
    id: createHash('sha256').update(canonical).digest('hex').slice(0, 20),
    name: metadata.name?.trim() || path.basename(path.dirname(file)),
    description: metadata.description?.replace(/\s+/g, ' ').trim() || '',
    path: canonical,
    locations: [],
    scopes: new Set([path.dirname(canonical)]),
    searchText: body.toLowerCase(),
  };
}

export function publicSkill({ id, name, description, path, locations }) {
  return { id, name, description, path, locations };
}

export function searchSkills(skills, query, source) {
  const words = (query.toLowerCase().match(/\S+/g) || []);
  const matches = [];
  for (const skill of skills) {
    if (source && !skill.locations.some(location => location.source === source || location.group === source || location.kind === source)) continue;
    const name = skill.name.toLowerCase();
    const summary = [skill.description, ...skill.locations.map(location => location.label)].join(' ').toLowerCase();
    let score = 0;
    for (const word of words) {
      if (name.startsWith(word)) score += 12;
      else if (name.includes(word)) score += 9;
      else if (summary.includes(word)) score += 4;
      else if (skill.searchText.includes(word)) score += 1;
      else { score = -1; break; }
    }
    if (score >= 0) matches.push({ skill, score });
  }
  return matches.sort((a, b) => b.score - a.score).map(({ skill }) => skill);
}

export async function documentFile(skill, requested = 'SKILL.md', mode = 'document') {
  if (!requested || requested.includes('\0') || path.isAbsolute(requested)) return null;
  const extension = path.extname(requested).toLowerCase();
  if (mode === 'document' ? !['.md', '.markdown'].includes(extension) : !Object.hasOwn(assetTypes, extension)) return null;
  const candidate = requested === 'SKILL.md' ? skill.path : path.resolve(path.dirname(skill.path), requested);
  if (![...skill.scopes].some(scope => isInside(scope, candidate))) return null;
  try {
    const actual = await realpath(candidate);
    if (![...skill.scopes].some(scope => isInside(scope, actual))) return null;
    const targetExtension = path.extname(actual).toLowerCase();
    if (mode === 'document' ? !['.md', '.markdown'].includes(targetExtension) : !Object.hasOwn(assetTypes, targetExtension)) return null;
    if (!(await stat(actual)).isFile()) return null;
    return { file: actual, type: assetTypes[targetExtension] };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) return null;
    throw error;
  }
}
