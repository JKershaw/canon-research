// Classifies each candidate divergence by checking whether the one-line diagnostic copy
// (autop.empty as a test only) agrees with PHP on it. Writes evidence/classification.json.
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;
const res = JSON.parse(readFileSync(here + 'results.json', 'utf8'));
const diag = (await import(here + 'diagnostic/autop.test-only-empty.mjs')).default;
const cases = JSON.parse(readFileSync(here + '../corpus/expected.json', 'utf8')).cases;
const edge = t => /^[ \t\n\r]|[ \t\n\r]$/.test(t);
const nonNlEdge = t => /^[\n]*[ \t\r]|[ \t\r][\n]*$/.test(t);
const byClass = {}, items = [];
for (const d of res.divergences) {
  const cls = diag(d.text, d.br) === d.expected ? 'specification-ambiguity:autop.empty' : 'unresolved';
  byClass[cls] = (byClass[cls] ?? 0) + 1;
  items.push({ id: d.id, class: cls, nonNewlineEdgeWhitespace: nonNlEdge(d.text) });
}
const withEdge = cases.filter(c => edge(c.text)).length;
const withNonNlEdge = cases.filter(c => nonNlEdge(c.text)).length;
const out = { total: res.total, divergent: res.divergences.length, byClass,
  casesWithEdgeWhitespace: withEdge, casesWithNonNewlineEdgeWhitespace: withNonNlEdge,
  divergentWithNonNewlineEdgeWhitespace: items.filter(i => i.nonNewlineEdgeWhitespace).length,
  candidateDivergence: 0, oracleOrSetupIssue: 0, items };
writeFileSync(here + 'classification.json', JSON.stringify(out, null, 1) + '\n');
const { items: _, ...summary } = out; console.log(summary);
