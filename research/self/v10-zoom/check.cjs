#!/usr/bin/env node
'use strict';
// Evaluator for generation 10: rules that open into definitions, and one-page zoom.
// Usage: node check.cjs ENGINE_LAB_CJS [OUT_JSON] | node check.cjs --render DIR   Frozen before the build at 806489c.
// Two checks were corrected afterwards, see README.md.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

// The evaluator's own small renderer, written from the definition and independent of any engine.
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
function tree(file) { const d = load(file), root = d.nodes.find((n) => n.id === d.root); return { d, root, surface: root.opens ? tree(path.join(path.dirname(file), root.opens)).surface : root.rule, kids: d.nodes.filter((n) => n !== root).map((n) => ({ n, sub: n.opens && tree(path.join(path.dirname(file), n.opens)) })) }; }
const count = (t) => t.kids.reduce((s, k) => s + 1 + (k.sub ? count(k.sub) : 0), 0);
function page(dir, id = '', all = false) {
  let t = tree(path.join(dir, 'spec.json')), opener = null; const chain = [];
  for (const part of id ? id.split('/') : []) { chain.push(t); opener = t.kids.find((k) => k.n.id === part); t = opener.sub; }
  const out = [`# ${t.d.title}`, t.surface], tick = (l) => l.map((x) => '`' + x + '`').join(', ');
  if (chain.length) { out.push('## Part of'); for (const c of chain) out.push(`### ${c.d.title}`, c.surface); }
  const rules = (t, pre) => { for (const { n, sub } of t.kids) {
    out.push('### `' + pre + n.id + '`', sub ? sub.surface : n.rule); const tail = [], name = (r) => (r === t.d.root ? pre.slice(0, -1) || r : pre + r);
    if (n.requires.length) tail.push(`Requires ${tick(n.requires.map(name))}.`); if (sub && !all) tail.push(`Opens into ${count(sub)} rule${count(sub) === 1 ? '' : 's'}.`);
    if (tail.length) out.push(tail.join(' ')); if (sub && all) rules(sub, pre + n.id + '/'); } };
  if (t.kids.length) { out.push('## Rules'); rules(t, ''); }
  if (opener?.n.requires.length) { const p = chain.at(-1); out.push('## Relies on'); for (const r of opener.n.requires) { const k = p.kids.find((x) => x.n.id === r); out.push('### `' + r + '`', k.sub ? k.sub.surface : k.n.rule); } }
  return out.join('\n\n') + '\n';
}
if (process.argv[2] === '--render') { process.stdout.write(page(process.argv[3], '', true)); process.exit(); }

const ENGINE = path.resolve(process.argv[2]), OUT = process.argv[3], CANON = path.join(__dirname, '../../../canon/definition');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-v10-')), results = []; let n = 0;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const N = (id, rule, ...requires) => ({ id, rule, requires }), O = (id, opens, ...requires) => ({ id, opens, requires }), D = (title, root, ...nodes) => ({ title, root, nodes });
const SRC = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n';
const at = (l) => [{ file: 'a.cjs', lines: [l, l], sha256: sha(SRC.split('\n')[l - 1]) }];
function subject(files, links = {}, cases = 'module.exports = [];') { const d = path.join(tmp, `s${n++}`, 'app'); fs.mkdirSync(d, { recursive: true });
  for (const [f, v] of Object.entries(files)) { const p = path.join(d, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === 'string' ? v : JSON.stringify(v)); }
  fs.writeFileSync(path.join(d, 'a.cjs'), SRC); fs.writeFileSync(path.join(d, 'map.json'), JSON.stringify({ scope: ['a.cjs'], links })); fs.writeFileSync(path.join(d, 'cases.cjs'), cases); return d; }
const run = (...a) => spawnSync(process.execPath, [ENGINE, ...a], { encoding: 'utf8', timeout: 20000 });
const audit = (d) => JSON.parse(run('audit', d).stdout), node = (r, id) => r.nodes.find((x) => x.id === id);
function t(name, fn) { try { fn(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, error: String(e.message).slice(0, 500) }); } }
const eq = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(`${m} got ${JSON.stringify(a)} want ${JSON.stringify(b)}`); }, ok = (x, m) => { if (!x) throw Error(m); };
const same = (a, b) => { if (a !== b) { const x = a.split('\n'), y = b.split('\n'), i = y.findIndex((l, j) => l !== x[j]); throw Error(`line ${i + 1}: got ${JSON.stringify(x[i])} want ${JSON.stringify(y[i])} (lengths ${a.length}, ${b.length})`); } };

// shop: top opens stock (which opens count) and till; till relies on stock.
const files = { 'spec.json': D('Shop', 'shop', N('shop', 'Sell things.', 'stock', 'till', 'hours'), N('hours', 'Open nine to five.'), O('stock', 'parts/stock.json', 'hours'), O('till', 'parts/till.json', 'stock', 'hours')),
  'parts/stock.json': D('Stock', 'top', N('top', 'Know what is left.', 'level', 'count'), O('count', 'deep/count.json'), N('level', 'Never go below zero.', 'count')),
  'parts/deep/count.json': D('Counting', 'c', N('c', 'Count by hand.', 'twice'), N('twice', 'Count twice.')),
  'parts/till.json': D('Till', 'till', N('till', 'Take money.', 'sum'), N('sum', 'Add it up.')) };
const good = { hours: at(1), 'stock/level': at(2), 'stock/count/twice': at(3), 'till/sum': at(4) };
const broken = (change) => { const f = structuredClone(files); change(f); return f; };

t('joined IDs, order, rules and requires', () => { const r = audit(subject(files, good)); eq(r.errors, []); eq(r.warnings.filter((w) => !/test/i.test(w)), []); eq(r.nodes.map((x) => x.id), ['shop', 'hours', 'stock', 'stock/count', 'stock/count/twice', 'stock/level', 'till', 'till/sum']); eq(node(r, 'stock').rule, 'Know what is left.'); eq(node(r, 'stock/count').rule, 'Count by hand.'); eq(node(r, 'stock').requires, ['stock/level', 'stock/count', 'hours']); eq(node(r, 'stock/level').requires, ['stock/count']); eq(node(r, 'till').requires, ['till/sum', 'stock', 'hours']); });
t('closure crosses openings', () => eq([...node(audit(subject(files, good)), 'till').closure].sort(), ['hours', 'stock', 'stock/count', 'stock/count/twice', 'stock/level', 'till', 'till/sum']));
t('evidence may name joined IDs', () => { const r = audit(subject(files, good, "module.exports=[[['stock/count/twice'],'x',()=>{}]];")); eq(r.errors, []); eq(r.evidence.length, 1); });
t('evidence naming an unjoined ID is an error', () => ok(audit(subject(files, good, "module.exports=[[['twice'],'x',()=>{}]];")).errors.length, 'no error'));
t('where and why use joined IDs', () => { const d = subject(files, good); eq(JSON.parse(run('where', d, 'stock').stdout).map((x) => x.id), ['hours', 'stock', 'stock/count', 'stock/count/twice', 'stock/level']); const w = JSON.parse(run('why', d, 'a.cjs', '3').stdout); eq(w.direct, [['stock/count/twice', 'Count twice.']]); eq(w.dependent.map((x) => x[0]), ['shop', 'stock', 'stock/count', 'stock/count/twice', 'stock/level', 'till']); });
t('pin fills digests for joined IDs', () => { const l = structuredClone(good); l['stock/level'][0].sha256 = ''; const d = subject(files, l); eq(run('pin', d).status, 0); eq(load(path.join(d, 'map.json')).links, good); eq(audit(d).errors, []); });
t('an outsider cannot require an inside rule', () => { const r = audit(subject(broken((f) => f['spec.json'].nodes[3].requires.push('stock/level')), good)); ok(r.errors.length, 'no error'); ok(!node(r, 'till').closure.includes('stock/level') || node(r, 'till').requires.includes('stock'), 'x'); });
t('an inside rule cannot require an outside one', () => ok(audit(subject(broken((f) => f['parts/till.json'].nodes[1].requires.push('hours')), good)).errors.some((e) => /till\/sum|hours/.test(e)), 'no error'));
t('a definition from outside the subject can be opened', () => { const f = broken((f) => { f['spec.json'].nodes[3].opens = '../shared/till.json'; f['../shared/till.json'] = f['parts/till.json']; }); eq(audit(subject(f, good)).errors, []); });
t('one definition opened twice is reuse', () => { const f = broken((f) => { f['spec.json'].nodes.push(O('till2', 'parts/till.json')); f['spec.json'].nodes[0].requires.push('till2'); }); const r = audit(subject(f, { ...good, 'till2/sum': at(4) })); eq(r.errors, []); ok(node(r, 'till2/sum'), 'missing'); });
t('the same words in two files are still a duplicate', () => ok(audit(subject(broken((f) => { f['parts/till.json'].nodes[1].rule = 'count  TWICE.'; }), good)).errors.length, 'no error'));
for (const [name, ch] of [['both rule and opens', (f) => { f['spec.json'].nodes[3].rule = 'Both.'; }], ['an empty path', (f) => { f['spec.json'].nodes[3].opens = ''; }], ['an absolute path', (f) => { f['spec.json'].nodes[3].opens = '/nope/x.json'; }], ['a missing file', (f) => { f['spec.json'].nodes[3].opens = 'gone.json'; }], ['a malformed file', (f) => { f['parts/till.json'] = '{'; }], ['a file that opens itself', (f) => { f['parts/till.json'].nodes[1] = O('sum', 'till.json'); }], ['a loop through two files', (f) => { f['parts/till.json'].nodes[1] = O('sum', '../spec.json'); }]])
  t(`${name} is an error and the audit continues`, () => { const p = run('audit', subject(broken(ch), good)); eq(p.status, 1, p.stderr); const r = JSON.parse(p.stdout); ok(r.errors.length, 'no error'); ok(node(r, 'till'), 'opener lost'); eq(node(r, 'stock/level').anchors.length, 1); });
t('an unanchored inside rule warns when an enclosing rule is anchored', () => { const { 'stock/count/twice': x, 'stock/level': y, ...l } = good; const r = audit(subject(files, { ...l, stock: [...at(2), ...at(3)] })); eq(r.errors, []); const w = r.warnings.filter((m) => m.includes('stock/level')); ok(w.length === 1 && /stock(?![/\w])/.test(w[0].replace('stock/level', '')), JSON.stringify(r.warnings)); });
t('the nearest enclosing rule is the one named', () => { const { 'stock/count/twice': x, ...l } = good; const r = audit(subject(files, { ...l, stock: at(2), 'stock/count': at(3) })); eq(r.errors, []); ok(r.warnings.some((m) => m.includes('stock/count/twice') && m.replace('stock/count/twice', '').includes('stock/count')), JSON.stringify(r.warnings)); });
t('an unanchored inside rule is an error when nothing encloses it with an anchor', () => { const { 'stock/level': y, 'stock/count/twice': x, ...l } = good; ok(audit(subject(files, { ...l, hours: [...at(1), ...at(2), ...at(3)] })).errors.some((m) => m.includes('stock/level')), 'no error'); });
const d = subject(files); for (const f of ['map.json', 'cases.cjs', 'a.cjs']) fs.rmSync(path.join(d, f)); // zoom needs only words
for (const [id, all] of [['', false], ['', true], ['stock', false], ['stock', true], ['stock/count', false], ['till', false], ['till', true]])
  t(`zoom ${id || '(top)'}${all ? ' --all' : ''}`, () => { const r = run('zoom', d, ...(id ? [id] : []), ...(all ? ['--all'] : [])); eq(r.status, 0, r.stderr); same(r.stdout, page(d, id, all)); });
for (const id of ['nope', 'hours', 'stock/level']) t(`zoom ${id} fails cleanly`, () => { const r = run('zoom', d, id); eq(r.status, 1); eq(r.stdout, ''); ok(r.stderr.trim(), 'no diagnostic'); });
t('zoom on an unreadable definition fails cleanly', () => { const r = run('zoom', subject(broken((f) => { delete f['parts/till.json']; }))); eq(r.status, 1); eq(r.stdout, ''); });
for (const [id, all] of [['', false], ['', true], ['words', false], ['map', false], ['queries', true]]) t(`Canon's own definition: zoom ${id || '(top)'}${all ? ' --all' : ''}`, () => same(run('zoom', CANON, ...(id ? [id] : []), ...(all ? ['--all'] : [])).stdout, page(CANON, id, all)));

const out = { node: process.version, checks: results.length, passed: results.filter((r) => r.pass).length, failed: results.filter((r) => !r.pass) };
if (OUT) fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(`${out.passed}/${out.checks}`); for (const f of out.failed) console.log('FAIL', f.name, '-', f.error);
fs.rmSync(tmp, { recursive: true, force: true }); process.exitCode = out.failed.length ? 1 : 0;
