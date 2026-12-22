// node check.mjs OUT.json ROUND_DIR   run the eleven firm checks on every build
import fs from 'node:fs'; import path from 'node:path'; import { firm } from './firm.mjs'; import { make, board } from './serve.mjs';
const [out, dir] = process.argv.slice(2), names = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'response.md'))).sort(), rows = {}, jobs = [];
for (const n of names) { const m = make(path.join(dir, n)); rows[n] = { lines: 0, failed: [] }; if (m.error) { rows[n].failed.push(m.error); continue; } for (const k of Object.keys(firm)) jobs.push([n, k, m.cmd]); }
await Promise.all(Array.from({ length: 6 }, async () => { for (let j; (j = jobs.shift());) { const [n, k, cmd] = j; let b, ok, why = ''; try { b = await board(cmd); ok = await firm[k](b); } catch (e) { ok = false; why = ' (' + e.message.slice(0, 80) + ')'; } finally { await b?.end(); } if (!ok) rows[n].failed.push(k + why); } }));
for (const n of names) rows[n].lines = Math.max(...[...fs.readFileSync(path.join(dir, n, 'response.md'), 'utf8').matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1].split('\n').length));
fs.writeFileSync(out, JSON.stringify({ node: process.version, checks: Object.keys(firm).length, rows }, null, 1) + '\n'); for (const n in rows) console.log(n, rows[n].lines + ' lines', rows[n].failed.length ? JSON.stringify(rows[n].failed) : 'all pass');
