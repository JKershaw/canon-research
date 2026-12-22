// node ask.mjs BUILDS_DIR READER_DIR...   run every question's probe on every build → JSON. Counts a question only if the builds do what the reader says.
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { pathToFileURL } from 'node:url';
const [dir, ...readers] = process.argv.slice(2), SHOWN = ['A-plain-1', 'B-plain-1', 'C-plain-1', 'D-plain-1', 'A-stance-1'], make = {};
for (const n of fs.readdirSync(dir).sort()) make[n] = (await import(pathToFileURL(path.resolve(dir, n, 'queue.mjs')))).createQueue;
const run = (probe, n) => { let t = 1_700_000_000_000; const q = make[n]({ now: () => t }); try { return String(vm.runInNewContext(`(function(q,tick){${probe}\n})(q,tick)`, { q, tick: (ms) => { t += ms; } }, { timeout: 500 })); } catch (e) { return 'threw: ' + String(e.message).slice(0, 60); } };
const out = readers.flatMap((r) => { const text = fs.readFileSync(path.join(r, 'response.md'), 'utf8'), j = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  return j.questions.map((x, i) => { const a = Object.fromEntries(Object.keys(make).map((n) => [n, run(x.probe, n)])), shown = SHOWN.map((n) => a[n]), threw = shown.some((s) => s.startsWith('threw')), same = new Set(shown).size === 1, pool = {}; for (const v of Object.values(a)) pool[v] = (pool[v] ?? 0) + 1;
    return { id: path.basename(r) + (i + 1), kind: x.kind, holds: !threw && (x.kind === 'assume' ? same : !same), ask: x.ask, choices: x.choices, shown, pool }; }); });
console.log(JSON.stringify(out, null, 1));
