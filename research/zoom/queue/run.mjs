// node run.mjs observe BUILD_DIR...      observe every decision in each build → JSON
// node run.mjs definition ID,ID,...|all  print a definition stating only those decisions
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { decisions, world } from './decisions.mjs';
const [cmd, ...args] = process.argv.slice(2), here = import.meta.dirname, read = (f) => fs.readFileSync(path.join(here, f), 'utf8');
export function extract(dir) { // the fenced block, verbatim
  const m = [...fs.readFileSync(path.join(dir, 'response.md'), 'utf8').matchAll(/```(?:js|javascript|mjs)?\n([\s\S]*?)```/g)].map((x) => x[1]).filter((x) => x.includes('createQueue'));
  if (m.length !== 1) throw Error(`${dir}: ${m.length} code blocks`); fs.writeFileSync(path.join(dir, 'queue.mjs'), m[0]); return path.join(dir, 'queue.mjs');
}
if (cmd === 'definition') {
  const pick = args[0] === 'all' ? decisions.filter((d) => d.matters !== false).map((d) => d.id) : (args[0] || '').split(',').filter(Boolean);
  process.stdout.write(read('surface.md') + (pick.length ? '## Rules\n\n' + decisions.filter((d) => pick.includes(d.id)).map((d) => `- ${d.say}`).join('\n') + '\n\n' : '') + read('interface.md'));
} else if (cmd === 'observe') {
  const builds = {};
  for (const dir of args) { const { createQueue } = await import(pathToFileURL(path.resolve(extract(dir)))); const o = builds[path.basename(dir)] = {}; for (const d of decisions) { try { o[d.id] = d.probe(world(createQueue)); } catch (e) { o[d.id] = 'threw: ' + e.message.slice(0, 60); } } }
  const names = Object.keys(builds), rows = decisions.map((d) => { const a = names.map((n) => builds[n][d.id]); return { id: d.id, matters: d.matters !== false, want: d.want, answers: a, agree: new Set(a).size === 1, right: a.filter((x) => x === d.want).length }; });
  const m = rows.filter((r) => r.matters);
  console.log(JSON.stringify({ node: process.version, builds: names.length, decisions: m.length, settledUnprompted: m.filter((r) => r.right === names.length).length, matches: m.reduce((s, r) => s + r.right, 0) + '/' + m.length * names.length, needsWords: m.filter((r) => r.right < names.length).map((r) => r.id), builderDisagreements: m.filter((r) => !r.agree).map((r) => r.id), rows }, null, 1));
}
