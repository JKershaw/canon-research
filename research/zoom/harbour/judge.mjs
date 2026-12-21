// Put each rebuilt module into Harbour and run the module's own behavioural tests.
// Usage: HARBOUR=dir WORK=dir NODE24=node node judge.mjs ARM   → ARM.json
import fs from 'node:fs'; import path from 'node:path'; import { copy, run, pool, here, LICENCE } from './lib.mjs'; import { slug, split, defOf } from './make.mjs';
const arm = process.argv[2], { modules } = JSON.parse(fs.readFileSync(path.join(here, 'sample.json'))), words = (s) => s.split(/\s+/).filter(Boolean).length;
export const codeOf = (md) => { const b = [...md.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((x) => x[1]).sort((a, c) => c.length - a.length)[0]; if (!b) throw Error('no code'); return (b.includes('SPDX-License-Identifier') ? '' : LICENCE) + b; };
if (process.argv[1].endsWith('judge.mjs')) {
  const rows = await pool(modules.filter((m) => fs.existsSync(path.join(here, 'builds', arm, slug(m.file)))), 2, async (m) => { const id = slug(m.file), dir = path.join(here, 'builds', arm, id), [s, r] = split(defOf(arm, id)), code = codeOf(fs.readFileSync(path.join(dir, 'response.md'), 'utf8')); fs.writeFileSync(path.join(dir, 'module.js'), code);
    const want = new Set(m.behaviour), res = (await run(copy(`judge-${arm}-${id}`, { [m.file]: code }), m.tests, 2)).filter((t) => want.has(t.key)), ok = res.filter((t) => t.ok).length;
    return { file: m.file, band: m.band, tokens: m.tokens, words: words(s) + (arm === 'surface' ? 0 : words(r)), passed: ok, of: want.size, failed: [...want].filter((k) => !res.some((t) => t.ok && t.key === k)).map((k) => ({ test: k, error: res.find((t) => t.key === k)?.error ?? 'did not run' })) }; });
  const sum = (f) => rows.reduce((a, r) => a + f(r), 0), o = { arm, modules: rows.length, perfect: rows.filter((r) => r.passed === r.of).length, passed: sum((r) => r.passed), of: sum((r) => r.of), words: sum((r) => r.words), tokens: sum((r) => r.tokens), rows };
  fs.writeFileSync(path.join(here, arm + '.json'), JSON.stringify(o, null, 1) + '\n'); console.log(arm, `${o.perfect}/${o.modules} modules perfect, ${o.passed}/${o.of} tests, ${o.words} words for ${o.tokens} tokens`); for (const r of rows) console.log(' ', r.file.padEnd(46), String(r.tokens).padStart(5), 'tokens', String(r.words).padStart(5), 'words', `${r.passed}/${r.of}`);
}
