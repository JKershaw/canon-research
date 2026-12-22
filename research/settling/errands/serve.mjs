// Turn a build into a program, and run it as a real server in its own folder with no secrets in its environment.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net'; import { spawn, spawnSync } from 'node:child_process';
export const TASKS = [{ id: 'a', title: 'Alpha', prompt: 'Do alpha', priority: 1, after: [] }, { id: 'b', title: 'Beta', prompt: 'Do beta', priority: 2, after: [] }, { id: 'c', title: 'Gamma', prompt: 'Do gamma', priority: 3, after: ['a'] }];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), kind = { node: 'server.mjs', python: 'server.py', rust: 'main.rs' };
export function make(dir) {
  const f = path.basename(dir).split('-')[0], b = [...fs.readFileSync(path.join(dir, 'response.md'), 'utf8').matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1]).sort((x, y) => y.length - x.length)[0], src = path.join(dir, kind[f]); if (!b) return { error: 'no code block' }; fs.writeFileSync(src, b);
  if (f !== 'rust') return { cmd: [f === 'node' ? process.execPath : 'python3', path.resolve(src)] };
  const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'errand-bin-')), 'server'), r = spawnSync('rustc', ['--edition', '2021', '-O', '-A', 'warnings', '-o', bin, src], { encoding: 'utf8', timeout: 120000 }); return r.status === 0 ? { cmd: [bin] } : { error: 'does not compile: ' + r.stderr.split('\n').find((l) => l.startsWith('error')) };
}
const port = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
export async function board(cmd) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-')), file = path.join(home, 'tasks.json'), data = path.join(home, 'data'); fs.mkdirSync(data); const tasks = (l) => fs.writeFileSync(file, JSON.stringify(l, null, 2)); tasks(TASKS); let p, child, err = '';
  const start = async () => { p = await port(); child = spawn(cmd[0], cmd.slice(1), { cwd: home, env: { PATH: process.env.PATH, HOME: home, PORT: String(p), TOKEN: 'sesame', TASKS: file, DATA: data }, stdio: ['ignore', 'ignore', 'pipe'] }); child.stderr.on('data', (d) => { err = (err + d).slice(-300); }); for (let i = 0; i < 100; i++) { if (child.exitCode !== null) break; try { await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(1000) }); return; } catch { await sleep(30); } } throw Error('did not start: ' + err.trim().split('\n').pop()); };
  const stop = async () => { if (child && child.exitCode === null && child.signalCode === null) { const gone = new Promise((r) => child.once('exit', r)); child.kill('SIGKILL'); await gone; } };
  const call = async (method, where, body, token = 'sesame') => { const r = await fetch(`http://127.0.0.1:${p}${where}`, { method, headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body), signal: AbortSignal.timeout(3000) }); const t = await r.text(); let j = t; try { j = JSON.parse(t); } catch {} return { status: r.status, body: j }; };
  await start().catch(async (e) => { await stop(); throw e; });
  return { call, tasks, data, restart: async () => { await stop(); await start(); }, end: async () => { await stop(); fs.rmSync(home, { recursive: true, force: true }); } };
}
