// Exact-string differential comparison of a candidate against the recorded PHP oracle outputs.
// Usage: node evaluate.mjs <candidate.mjs> [out.json]     exits 0 only on full agreement
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const [cand, outFile] = process.argv.slice(2);
const here = new URL('.', import.meta.url).pathname;
const { cases, phpVersion } = JSON.parse(readFileSync(here + 'corpus/expected.json', 'utf8'));
const autop = (await import(pathToFileURL(resolve(cand)).href)).default;
const groups = {}, divergences = [];
for (const c of cases) {
  const g = (groups[c.group] ??= { total: 0, agree: 0, br: [0, 0], nobr: [0, 0] });
  let got, err = null;
  try { got = c.br ? autop(c.text) : autop(c.text, false); } catch (e) { err = String(e); }
  const ok = err === null && got === c.expected;
  g.total++; g[c.br ? 'br' : 'nobr'][1]++;
  if (ok) { g.agree++; g[c.br ? 'br' : 'nobr'][0]++; }
  else divergences.push({ id: c.id, text: c.text, br: c.br, expected: c.expected, got: err ? undefined : got, error: err ?? undefined });
}
// br=true cases call autop(text) to exercise the default argument.
const total = cases.length, agree = total - divergences.length;
const result = { candidate: cand, node: process.version, oraclePhp: phpVersion, total, agree, groups, divergences };
for (const [k, g] of Object.entries(groups)) console.log(`${k.padEnd(16)} ${g.agree}/${g.total}  (br ${g.br[0]}/${g.br[1]}, nobr ${g.nobr[0]}/${g.nobr[1]})`);
console.log(`all              ${agree}/${total}`);
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 1) + '\n');
process.exitCode = agree === total ? 0 : 1;
