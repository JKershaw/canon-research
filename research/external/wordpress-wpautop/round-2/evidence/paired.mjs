// Paired per-case comparison of round 1 and round 2 on the same frozen corpus.
// Usage (from the trial directory): node round-2/evidence/paired.mjs > round-2/evidence/paired.json
import { readFileSync } from 'node:fs';
const ids = f => new Set(JSON.parse(readFileSync(f, 'utf8')).divergences.map(d => `${d.id}|${d.br}`));
const r1 = ids('evidence/results.json'), r2 = ids('round-2/evidence/results.json');
const { cases } = JSON.parse(readFileSync('corpus/expected.json', 'utf8'));
const t = { bothAgree: 0, gained: [], regressed: [], bothMiss: [] };
for (const c of cases) {
  const k = `${c.id}|${c.br}`, a = !r1.has(k), b = !r2.has(k);
  if (a && b) t.bothAgree++; else if (!a && b) t.gained.push(k); else if (a && !b) t.regressed.push(k); else t.bothMiss.push(k);
}
console.log(JSON.stringify({ total: cases.length, round1Agree: cases.length - r1.size, round2Agree: cases.length - r2.size,
  bothAgree: t.bothAgree, gained: t.gained.length, regressed: t.regressed.length, bothMiss: t.bothMiss.length,
  gainedCases: t.gained, regressedCases: t.regressed, bothMissCases: t.bothMiss }, null, 1));
