import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { discoverRoots, documentFile, publicSkill, scanLibrary, searchSkills, splitDocument } from './library.js';

const defaultPort = '4175';
const { values } = parseArgs({ options: {
  port: { type: 'string', default: process.env.PORT || defaultPort },
  root: { type: 'string', multiple: true },
  workspace: { type: 'string', multiple: true },
  'no-defaults': { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} });

if (values.help) {
  console.log(`Coskill

  npm start -- [--port ${defaultPort}] [--workspace PATH] [--root PATH] [--no-defaults]

  --workspace  Look for conventional skill directories in another project. Repeatable.
  --root       Scan this directory for SKILL.md files. Repeatable.
  --no-defaults  Scan only the explicitly supplied workspaces and roots.`);
  process.exit(0);
}

const port = Number(values.port);
if (!/^\d+$/.test(values.port) || port < 1 || port > 65535) throw new Error('Port must be an integer from 1 to 65535.');

const scanOptions = { roots: values.root, workspaces: values.workspace, defaults: !values['no-defaults'] };
let library;
let scanning;
function refresh() {
  scanning ??= discoverRoots(scanOptions)
    .then(scanLibrary)
    .then(result => { library = result; return result; })
    .finally(() => { scanning = null; });
  return scanning;
}

const staticFiles = new Map([
  ['/', ['./public/index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['./public/style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['./public/app.js', 'text/javascript; charset=utf-8']],
  ['/coskill.svg', ['./public/coskill.svg', 'image/svg+xml']],
  ['/assets/coskill-32-v2.png', ['./public/assets/coskill-32-v2.png', 'image/png']],
  ['/assets/coskill-180-v2.png', ['./public/assets/coskill-180-v2.png', 'image/png']],
  ['/coskill-192.png', ['./public/coskill-192.png', 'image/png']],
  ['/coskill-512.png', ['./public/coskill-512.png', 'image/png']],
  ['/manifest.webmanifest', ['./public/manifest.webmanifest', 'application/manifest+json']],
  ['/icons.svg', ['./public/icons.svg', 'image/svg+xml']],
  ['/vendor/marked.js', ['./node_modules/marked/lib/marked.esm.js', 'text/javascript; charset=utf-8']],
  ['/vendor/dompurify.js', ['./node_modules/dompurify/dist/purify.es.mjs', 'text/javascript; charset=utf-8']],
]);

const contentPolicy = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'",
  "connect-src 'self'", "manifest-src 'self'", "base-uri 'none'", "frame-ancestors 'none'", "form-action 'none'",
].join('; ');

function send(response, status, content, contentType = 'application/json; charset=utf-8') {
  response.writeHead(status, {
    'Content-Type': contentType, 'Cache-Control': 'no-store',
    'Content-Security-Policy': contentPolicy, 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  });
  response.end(contentType.startsWith('application/json') ? JSON.stringify(content) : content);
}

const server = createServer(async (request, response) => {
  try {
    const host = request.headers.host;
    const origin = request.headers.origin;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) {
      return send(response, 403, { error: 'Use the local Coskill address.' });
    }
    if (origin && origin !== `http://${host}`) return send(response, 403, { error: 'Coskill accepts same-origin requests.' });
    const url = new URL(request.url, `http://${host}`);
    if (request.method === 'POST' && url.pathname === '/api/rescan') {
      const result = await refresh();
      return send(response, 200, { count: result.skills.length });
    }
    if (request.method !== 'GET') return send(response, 405, { error: 'Method unavailable.' });
    const asset = staticFiles.get(url.pathname);
    if (asset) return send(response, 200, await readFile(new URL(asset[0], import.meta.url)), asset[1]);

    if (url.pathname === '/api/library') {
      const query = url.searchParams.get('q')?.slice(0, 400) || '';
      const source = url.searchParams.get('source');
      const skills = searchSkills(library.skills, query, source);
      return send(response, 200, {
        skills: skills.map(publicSkill), total: library.skills.length, sources: library.sources, warnings: library.warnings,
      });
    }
    const route = /^\/api\/(skill|asset)\/([a-f\d]{20})$/.exec(url.pathname);
    if (route) {
      const skill = library.byId.get(route[2]);
      if (!skill) return send(response, 404, { error: 'This skill is no longer in the library.' });
      const mode = route[1] === 'asset' ? 'asset' : 'document';
      const file = url.searchParams.get('file') ?? 'SKILL.md';
      const target = await documentFile(skill, file, mode);
      if (!target) return send(response, 404, { error: 'Coskill could not open this file within the indexed skill directories.' });
      if (mode === 'asset') return send(response, 200, await readFile(target.file), target.type);
      const raw = await readFile(target.file, 'utf8');
      return send(response, 200, { ...publicSkill(skill), file, documentPath: target.file, raw, ...splitDocument(raw) });
    }
    return send(response, 404, { error: 'Page unavailable.' });
  } catch (error) {
    console.error(error.message);
    return send(response, 500, { error: 'Coskill could not finish the request.' });
  }
});

await refresh();
server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? `Port ${port} is busy. Start Coskill with another --port.` : error.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Coskill · http://127.0.0.1:${port} · ${library.skills.length} skills`);
});
