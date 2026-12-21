#!/usr/bin/env node
'use strict';
// Evaluator for generation 9: `pin` follows moved code and never accepts changed code.
// Usage: node check.cjs ENGINE_LAB_CJS [OUT_JSON]. Trusted fixtures only. Frozen before the build.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const ENGINE = path.resolve(process.argv[2]), OUT = process.argv[3];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-v9-'));
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const lines = (t, a, b) => t.split('\n').slice(a - 1, b).join('\n');
const results = [];
let n = 0;
function subject(src, links, extra = {}) {
  const d = path.join(tmp, `s${n++}`); fs.mkdirSync(d);
  fs.writeFileSync(path.join(d, 'a.cjs'), src);
  const ids = Object.keys(links);
  fs.writeFileSync(path.join(d, 'spec.json'), JSON.stringify({ title: 't', root: 'root', nodes: [{ id: 'root', rule: 'Root.', requires: ids }, ...ids.map((id) => ({ id, rule: `Rule ${id}.`, requires: [] }))] }));
  fs.writeFileSync(path.join(d, 'map.json'), JSON.stringify({ scope: ['a.cjs'], links, ...extra }));
  fs.writeFileSync(path.join(d, 'cases.cjs'), 'module.exports = [];');
  return d;
}
const run = (...args) => spawnSync(process.execPath, [ENGINE, ...args], { encoding: 'utf8', timeout: 20000 });
const pin = (d) => { const r = run('pin', d); return { status: r.status, text: fs.readFileSync(path.join(d, 'map.json'), 'utf8'), stderr: r.stderr }; };
const audit = (d) => JSON.parse(run('audit', d).stdout);
function t(name, fn) { try { fn(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, error: String(e.message).slice(0, 400) }); } }
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(`${m} got ${JSON.stringify(a)} want ${JSON.stringify(b)}`); };

const A = 'const one = 1;\nfunction two() {\n  return 2;\n}\nconst three = 3;\n';
const link = (src, a, b) => [{ file: 'a.cjs', lines: [a, b], sha256: sha(lines(src, a, b)) }];
const full = (src) => ({ one: link(src, 1, 1), two: link(src, 2, 4), three: link(src, 5, 5) });
const get = (text, id) => { const { lines: l, sha256 } = JSON.parse(text).links[id][0]; return { lines: l, sha256 }; };
// Move the source under a valid map, pin, and return the new map.
function moved(before, links, after, extra) { const d = subject(before, links, extra); fs.writeFileSync(path.join(d, 'a.cjs'), after); return { d, ...pin(d) }; }

t('valid map is unchanged in content', () => { const l = full(A); const r = moved(A, l, A); eq(r.status, 0); eq(JSON.parse(r.text).links, l); eq(r.text, JSON.stringify(JSON.parse(r.text), null, 2) + '\n', 'format'); });
for (const [k, v] of [['empty', { sha256: '' }], ['absent', {}]]) t(`${k} digest is computed at the recorded lines`, () => { const r = moved(A, { two: [{ file: 'a.cjs', lines: [2, 4], ...v }] }, A); eq(get(r.text, 'two'), { lines: [2, 4], sha256: sha(lines(A, 2, 4)) }); });
t('lines inserted above are followed and the audit is clean', () => { const B = '// a\n// b\n' + A; const r = moved(A, full(A), B); eq(get(r.text, 'one').lines, [3, 3]); eq(get(r.text, 'two'), { lines: [4, 6], sha256: sha(lines(A, 2, 4)) }); eq(get(r.text, 'three').lines, [7, 7]); eq(audit(r.d).errors, []); });
t('lines removed above are followed', () => { const S = '// x\n// y\n' + A, l = { one: link(S, 3, 3), two: link(S, 4, 6), three: link(S, 7, 7) }; const r = moved(S, l, A); eq(get(r.text, 'two').lines, [2, 4]); eq(get(r.text, 'three').lines, [5, 5]); eq(audit(r.d).errors, []); });
t('reordered code is followed', () => { const B = 'const three = 3;\nfunction two() {\n  return 2;\n}\nconst one = 1;\n'; const r = moved(A, full(A), B); eq(get(r.text, 'one').lines, [5, 5]); eq(get(r.text, 'three').lines, [1, 1]); eq(audit(r.d).errors, []); });
t('an overlapping shift of one line is followed', () => { const r = moved(A, full(A), '\n' + A); eq(get(r.text, 'two').lines, [3, 5]); });
t('changed code stays stale while its neighbours follow', () => { const B = '// new\n' + A.replace('return 2', 'return 20'); const l = full(A); const r = moved(A, l, B); eq(get(r.text, 'two'), { lines: l.two[0].lines, sha256: l.two[0].sha256 }); eq(get(r.text, 'one').lines, [2, 2]); eq(get(r.text, 'three').lines, [6, 6]); const a = audit(r.d); if (!a.errors.some((e) => e.includes('two'))) throw Error('audit does not name the changed rule'); eq(a.nodes.find((x) => x.id === 'two').anchors, []); });
t('clearing the digest after review accepts the edit', () => { const B = A.replace('return 2', 'return 20'); const l = full(A); l.two[0].sha256 = ''; const r = moved(A, l, B); eq(get(r.text, 'two').sha256, sha(lines(B, 2, 4))); eq(audit(r.d).errors, []); });
t('two equal candidates are left for review', () => { const S = 'const x = 1;\nlet y;\n', B = '// p\nconst x = 1;\n{\nconst x = 1;\n}\nlet y;\n', l = { x: link(S, 1, 1), y: link(S, 2, 2) }; const r = moved(S, l, B); eq(get(r.text, 'x').lines, [1, 1]); eq(get(r.text, 'x').sha256, l.x[0].sha256); eq(get(r.text, 'y').lines, [6, 6]); });
t('a match at the recorded lines wins over copies elsewhere', () => { const S = 'f();\nlet y;\n', l = { f: link(S, 1, 1) }; const r = moved(S, l, 'f();\nlet y;\nf();\n'); eq(get(r.text, 'f').lines, [1, 1]); });
t('a file now shorter than the recorded range is still searched', () => { const S = '//\n//\n//\n//\nconst z = 1;\n', l = { z: link(S, 5, 5) }; const r = moved(S, l, 'const z = 1;\n'); eq(r.status, 0); eq(get(r.text, 'z').lines, [1, 1]); });
t('CRLF text is compared exactly', () => { const S = 'const a = 1;\r\nconst b = 2;\r\n', l = { b: link(S, 2, 2) }; eq(get(moved(S, l, '//\r\n' + S).text, 'b').lines, [3, 3]); eq(get(moved(S, l, '//\n' + S.replace(/\r/g, '')).text, 'b').lines, [2, 2]); });
t('a digest that matches nothing is never replaced', () => { const r = moved(A, { one: [{ file: 'a.cjs', lines: [1, 1], sha256: 'stale' }] }, A); eq(get(r.text, 'one').sha256, 'stale'); });
t('several anchors of one rule are treated independently', () => { const l = { r: [...link(A, 1, 1), ...link(A, 5, 5)] }; const r = moved(A, l, '//\n' + A.replace('three = 3', 'three = 4')); const x = JSON.parse(r.text).links.r; eq(x.map((a) => a.lines), [[2, 2], [5, 5]]); });
t('unresolvable anchors and other fields survive', () => { const l = { gone: [{ file: 'gone.cjs', lines: [1, 1], sha256: '' }], bad: [{ file: 'a.cjs', lines: [9, 2], sha256: '' }] }; const r = moved(A, l, A, { sourceTypes: { 'a.cjs': 'script' }, note: { keep: true } }); const m = JSON.parse(r.text); eq(r.status, 0); eq(m.links, l); eq(m.sourceTypes, { 'a.cjs': 'script' }); eq(m.note, { keep: true }); });
t('pinning twice changes nothing more', () => { const r = moved(A, full(A), '// a\n' + A); eq(pin(r.d).text, r.text); });
t('programmatic pin returns the written map', () => { const d = subject(A, full(A)); fs.writeFileSync(path.join(d, 'a.cjs'), '//\n' + A); const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(require(process.argv[1]).pin(process.argv[2])))', ENGINE, d], { encoding: 'utf8' }); eq(JSON.parse(r.stdout), JSON.parse(fs.readFileSync(path.join(d, 'map.json'), 'utf8'))); });

const out = { node: process.version, checks: results.length, passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass) };
if (OUT) fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`${out.passed}/${out.checks}`); for (const f of out.failed) console.log('FAIL', f.name, '-', f.error);
fs.rmSync(tmp, { recursive: true, force: true }); process.exitCode = out.failed.length ? 1 : 0;
