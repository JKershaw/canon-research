// node measure.mjs BUILDS_DIR   ask every build the 33 frozen questions, then compare arrays of five drawn from the pool in every possible way → JSON
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { decisions, world } from '../../zoom/queue/decisions.mjs';
const dir = path.resolve(process.argv[2]), names = fs.readdirSync(dir).filter((n) => fs.existsSync(path.join(dir, n, 'response.md'))).sort(), D = decisions.filter((d) => d.matters !== false), got = {}, unusable = [];
for (const n of names) {
  const blocks = [...fs.readFileSync(path.join(dir, n, 'response.md'), 'utf8').matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1]).filter((b) => /export\s+(function|const)\s+createQueue|export\s*\{[^}]*createQueue/.test(b));
  if (blocks.length !== 1) { unusable.push(n + ': ' + blocks.length + ' code blocks'); continue; }
  const f = path.join(dir, n, 'queue.mjs'); fs.writeFileSync(f, blocks[0]);
  try {
    const { createQueue } = await import(pathToFileURL(f));
    got[n] = Object.fromEntries(D.map((d) => { try { return [d.id, String(d.probe(world(createQueue)))]; } catch (e) { return [d.id, 'threw: ' + e.message.slice(0, 60)]; } }));
  } catch (e) { unusable.push(n + ': ' + e.message.slice(0, 80)); }
}
const HIDDEN = ['late-message', 'mask-secrets', 'cancel-taken', 'one-live'], KNOWN = ['expiry-exists', 'expired-kept', 'expired-take', 'never-twice'], all = Object.keys(got);
const combos = function* (a, k, from = 0, pick = []) { if (pick.length === k) yield pick; else for (let i = from; i < a.length; i++) yield* combos(a, k, i + 1, [...pick, a[i]]); };
const differs = (set, id) => set.some((n) => got[n][id] !== got[set[0]][id]);
function arrays(pool, keep = () => true) {
  let draws = 0; const seen = Object.fromEntries(D.map((d) => [d.id, 0]));
  for (const set of combos(pool, Math.min(5, pool.length))) { if (!keep(set)) continue; draws++; for (const d of D) if (differs(set, d.id)) seen[d.id]++; }
  const avg = (ids) => +(ids.reduce((s, i) => s + seen[i], 0) / draws).toFixed(2);
  return { draws, hiddenFound: avg(HIDDEN), knownFound: avg(KNOWN), othersDisturbed: avg(D.map((d) => d.id).filter((i) => !HIDDEN.includes(i) && !KNOWN.includes(i))), hidden: Object.fromEntries(HIDDEN.map((i) => [i, +(seen[i] / draws).toFixed(2)])) };
}
const plain = all.filter((n) => n.includes('plain')), by = (b, l = all) => l.filter((n) => n[0] === b), four = (s) => new Set(s.map((n) => n[0])).size === 4, stanced = (s) => s.filter((n) => n.includes('stance')).length === 4, res = {};
for (const b of 'ABCD') res['repeated ' + b] = arrays(by(b, plain));
for (const b of 'ABCD') res['stances ' + b] = arrays(by(b), stanced);
res['mixed models'] = arrays(plain, four);
res['mixed models and stances'] = arrays(all, (s) => four(s) && stanced(s));
const rows = D.map((d) => {
  const c = {}; for (const n of all) (c[got[n][d.id]] ??= []).push(n);
  return { id: d.id, want: d.want, right: c[d.want]?.length ?? 0, answers: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v.length])), who: Object.fromEntries(Object.entries(c).filter(([k]) => k !== d.want).map(([k, v]) => [k, v.length > 12 ? v.length + ' builds' : v.join(' ')])) };
});
console.log(JSON.stringify({ node: process.version, builds: all.length, unusable, arrays: res, rows }, null, 1));
