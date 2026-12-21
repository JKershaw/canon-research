// Put replacement files into a throwaway copy of Harbour and run Harbour's own tests there.
import fs from 'node:fs'; import path from 'node:path'; import { spawn, execFileSync } from 'node:child_process';
export const HARBOUR = path.resolve(process.env.HARBOUR ?? 'harbour'), WORK = path.resolve(process.env.WORK ?? 'work'), NODE = process.env.NODE24 ?? 'node', here = import.meta.dirname;
const ENV = { ...process.env, NODE_ENV: 'development', OPENROUTER_API_KEY: '', OPENROUTER_FREE_TIER_KEY: '' };
const { TEST_CREDENTIAL_KEY, CREDENTIAL_KEY_ENV } = await import(path.join(HARBOUR, 'lib/credential-envelope.js')); ENV[CREDENTIAL_KEY_ENV] = TEST_CREDENTIAL_KEY;
export const LICENCE = '// SPDX-License-Identifier: AGPL-3.0-or-later\n';
export function copy(name, files) { // hard links are cheap; replaced files are written fresh so the original is never touched
  const d = path.join(WORK, name); fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(WORK, { recursive: true }); execFileSync('cp', ['-al', HARBOUR, d]);
  for (const [f, text] of Object.entries(files)) { fs.rmSync(path.join(d, f)); fs.writeFileSync(path.join(d, f), text); } return d; }
export const runTest = (dir, file, ms = 60000) => new Promise((done) => { let out = ''; const p = spawn(NODE, ['--test', `--test-reporter=${path.join(here, 'reporter.mjs')}`, '--test-timeout=20000', file], { cwd: dir, env: ENV, stdio: ['ignore', 'pipe', 'ignore'], detached: true }); const kill = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} }, ms); p.stdout.on('data', (b) => { out += b; }); p.on('close', () => { clearTimeout(kill); const seen = {}; done(out.split('\n').filter((l) => l.startsWith('{')).map((l) => { const t = JSON.parse(l), k = `${file} ${t.at} ${t.name}`; seen[k] = (seen[k] ?? 0) + 1; return { ...t, key: k + (seen[k] > 1 ? ' #' + seen[k] : '') }; })); }); });
export async function pool(items, n, fn) { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } })); return out; }
export const run = async (dir, tests, n = 4) => (await pool(tests, n, (t) => runTest(dir, t))).flat();
