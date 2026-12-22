// node wobble.mjs READER_DIR,READER_DIR... BUILDS_DIR...   how often do two builds answer a question differently? The same twenty places in each array: every builder, plain once and with each stance.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { pathToFileURL } from 'node:url';
const [readers, ...dirs] = process.argv.slice(2), qs = readers.split(',').flatMap((r) => { const t = fs.readFileSync(path.join(r, 'response.md'), 'utf8'); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)).questions.map((x, i) => ({ ...x, id: path.basename(r) + (i + 1) })); });
const out = { questions: qs.length, arrays: {} };
for (const dir of dirs) { const names = fs.readdirSync(dir).filter((n) => /-(plain-1|stance-\d)$/.test(n)).sort(), a = {};
  for (const n of names) { const { createQueue } = await import(pathToFileURL(path.resolve(dir, n, 'queue.mjs'))); for (const x of qs) { let t = 1_700_000_000_000; const q = createQueue({ now: () => t }); let v; try { v = String(vm.runInNewContext(`(function(q,tick){${x.probe}\n})(q,tick)`, { q, tick: (ms) => { t += ms; } }, { timeout: 500 })); } catch (e) { v = 'threw'; } (a[x.id] ??= []).push(v); } }
  const differ = (v) => { let d = 0, p = 0; v.forEach((x, i) => v.slice(i + 1).forEach((y) => { p++; if (x !== y) d++; })); return d / p; };
  const rows = qs.map((x) => { const c = {}; a[x.id].forEach((v) => { c[v] = (c[v] ?? 0) + 1; }); return { id: x.id, kind: x.kind, ask: x.ask, differ: +differ(a[x.id]).toFixed(3), answers: c }; });
  out.arrays[path.basename(dir)] = { builds: names.length, twoBuildsDiffer: +(rows.reduce((s, r) => s + r.differ, 0) / rows.length).toFixed(4), moving: rows.filter((r) => r.differ > 0).length, rows }; }
console.log(JSON.stringify(out, null, 1));
