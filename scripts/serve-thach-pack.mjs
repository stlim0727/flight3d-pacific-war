import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const host = '127.0.0.1';
const game = 'http://127.0.0.1:5247';
const port = 5251;
// The game accepts local catalogs but requires HTTPS for executable modules.
// Rebind relative scripts to the same published bytes for local preview only.
const catalog = JSON.parse(readFileSync(new URL('catalog.json', root)));
const git = (...args) => execFileSync('git', args, { cwd: root });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const previews = new Map();
for (const entry of catalog.addons) {
  const source = new URL(entry.url, root);
  let edited = false;
  const manifest = JSON.parse(readFileSync(source), (_, value) => {
    if (!value?.url?.endsWith('.js') || value.url.startsWith('https://')) return value;
    const path = new URL(value.url, source).href.slice(root.href.length);
    if (!/^src\/[\w-]+\.js$/.test(path)) throw Error('Unexpected module ' + path);
    const revision = git('log', '-1', '--format=%H', '--', path).toString().trim();
    if (digest(git('show', revision + ':' + path)) !== value.sha256)
      throw Error('Committed module differs from manifest ' + path);
    edited = true;
    return { ...value, url: 'https://raw.githubusercontent.com/stlim0727/flight3d-pacific-war/' + revision + '/' + path };
  });
  if (edited) {
    const bytes = JSON.stringify(manifest);
    entry.sha256 = digest(bytes);
    previews.set('/' + entry.url, bytes);
  }
}
createServer((req, res) => {
  const pathname = req.url.split('?')[0];
  if (!/^\/(catalog\.json|behavior-approvals\.json|(?:addons|src|assets)\/[a-zA-Z0-9_.\/-]+)$/.test(pathname)
      || pathname.includes('..')) return res.writeHead(404).end();
  const path = fileURLToPath(new URL(pathname.slice(1), root));
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return res.writeHead(404).end();
  res.setHeader('Access-Control-Allow-Origin', game);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', path.endsWith('.json') ? 'application/json'
    : path.endsWith('.js') ? 'text/javascript' : 'application/octet-stream');
  if (pathname === '/catalog.json') return res.end(JSON.stringify(catalog));
  if (previews.has(pathname)) return res.end(previews.get(pathname));
  createReadStream(path).on('error', () => res.destroy()).pipe(res);
}).listen(port, host, () => {
  console.log(game + '/?pack=http://' + host + ':' + port + '/catalog.json&scenario=pacific/scenario/thach-weave-2v1');
});
