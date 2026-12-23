// Starts what was built. It never runs on the app's own address.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { real, within } from './home.js';

// What the builder named in the first line of its notes.
export function startOf(project, part) {
  if (project.looking) return null;
  let t; try { t = fs.readFileSync(path.join(project.folder, part.folder, 'NOTES.md'), 'utf8'); } catch { t = null; }
  const m = t && /^[\s>*_#-]*Start:[\s*_]*(.+?)\s*$/im.exec(t.split('\n').slice(0, 6).join('\n'));
  if (!m) return fs.existsSync(path.join(project.folder, part.folder, 'index.html')) ? { page: 'index.html' } : null;
  const c = m[1].replace(/^`+(.*?)`+.*$/, '$1').trim();
  if (/^[^\s|&;<>$]+\.html?$/i.test(c)) return { page: c.replace(/^\.\//, '') };
  return { command: c };
}

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', wasm: 'application/wasm', woff2: 'font/woff2', woff: 'font/woff', mp3: 'audio/mpeg', wav: 'audio/wav', mp4: 'video/mp4', webmanifest: 'application/manifest+json', pdf: 'application/pdf' };
export const goodHost = h => /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(h || '');

export function serveFolder(folder, first) {
  const root = real(folder);
  const server = http.createServer((req, res) => {
    const no = (c, t) => { res.writeHead(c, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end(t); };
    if (!goodHost(req.headers.host)) return no(403, 'Only this computer can use this address.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return no(405, 'Only GET.');
    let p; try { p = decodeURIComponent(req.url.split(/[?#]/)[0]); } catch { return no(400, 'Not an address.'); }
    let f = path.join(root, p === '/' ? first : p);
    try {
      f = real(f); if (!within(root, f) || p.includes('\0')) return no(404, 'There is nothing here.');
      if (fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
      const s = fs.statSync(f); if (!s.isFile()) throw 0;
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream', 'Content-Length': s.size, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(f).on('error', () => res.destroy()).pipe(res);
    } catch { no(404, 'There is nothing here.'); }
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', () => ok(server)); });
}
const freePort = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const answers = port => new Promise(ok => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false)); });

export class Opened {
  constructor(project) { this.project = project; this.map = new Map(); }
  list() { return Object.fromEntries([...this.map].map(([k, v]) => [k, { address: v.address, command: v.command, ended: v.ended, output: v.output?.slice(-4000) }])); }
  async start(part, s, data, attach) {
    const old = this.map.get(part.name);
    if (old && !old.ended) return { address: old.address, command: old.command, already: true };
    const cwd = path.join(this.project.folder, part.folder);
    if (s.page) {
      const server = await serveFolder(cwd, s.page), at = s.page.split('/').map(encodeURIComponent).join('/');
      const e = { address: `http://127.0.0.1:${server.address().port}/${at === 'index.html' ? '' : at}`, stop: async () => { server.closeAllConnections?.(); server.close(); } };
      this.map.set(part.name, e); return { address: e.address };
    }
    fs.mkdirSync(data, { recursive: true });
    const port = await freePort(), env = { ...process.env, PORT: String(port), DATA_DIR: data };
    for (const k of Object.keys(env)) if (k.startsWith('CANON_')) delete env[k];
    const child = spawn(s.command, { shell: true, cwd, env, detached: !process.versions.webcontainer && !attach, stdio: attach === 'terminal' ? 'inherit' : attach === 'quiet' ? ['ignore', 2, 2] : ['ignore', 'pipe', 'pipe'] });
    const e = { command: s.command, output: '', ended: null };
    e.exit = new Promise(r => { child.on('error', x => { e.output += x.message; e.ended = { code: 1 }; r(1); }); child.on('exit', (code, signal) => { e.ended = { code, signal }; r(code ?? 1); }); });
    for (const o of [child.stdout, child.stderr]) o?.on('data', d => { e.output = (e.output + d).slice(-20000); });
    const kill = sig => { try { attach || process.versions.webcontainer ? child.kill(sig) : process.kill(-child.pid, sig); } catch { /* gone */ } };
    e.stop = async () => { kill('SIGTERM'); await Promise.race([e.exit, new Promise(r => setTimeout(r, 5000))]); kill('SIGKILL'); };
    this.map.set(part.name, e);
    for (let i = 0; i < 100 && !e.ended; i++) { if (await answers(port)) { e.address = `http://127.0.0.1:${port}/`; break; } await new Promise(r => setTimeout(r, i < 20 ? 100 : 200)); if (attach === 'terminal' && i > 40) break; }
    return { address: e.address, command: s.command, ...(e.ended ? { ended: e.ended.code, output: e.output } : {}), ...(attach ? { exit: e.exit } : {}) };
  }
  async stop(name) { const e = this.map.get(name); if (!e) return; this.map.delete(name); await e.stop(); }
  async stopAll() { await Promise.all([...this.map.keys()].map(k => this.stop(k))); }
}
