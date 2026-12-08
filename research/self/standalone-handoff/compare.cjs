#!/usr/bin/env node
'use strict';
// Outer evaluator for the standalone-handoff trial. Trusted fixtures only.
// Usage: node compare.cjs REF_LAB_CJS CAND_LAB_CJS CHECKOUT_ROOT [OUT_JSON]
// Each engine runs through its CLI (`node lab.cjs ...`) and, where noted, the
// CommonJS {audit, pin} exports, on its own disposable staged copy.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [REF, CAND, ROOT, OUT] = process.argv.slice(2).map((p) => p && path.resolve(p));
if (!REF || !CAND || !ROOT) { console.error('usage: compare.cjs REF CAND ROOT [OUT]'); process.exit(2); }
const ENGINES = { ref: REF, cand: CAND };
const LP = path.join(ROOT, 'research/external/limited-promises');
const LP_FILE = 'reference/p-limit/index.js';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-handoff-'));

function cli(engine, args, cwd) {
  const r = spawnSync(process.execPath, [ENGINES[engine], ...args], { cwd: cwd || tmp, encoding: 'utf8', timeout: 30000 });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch {}
  return { status: r.status, json, stdout: r.stdout, stderr: r.stderr.trim(), terminalLF: r.stdout.endsWith('\n'), twoSpace: !!json && r.stdout === JSON.stringify(json, null, 2) + '\n' };
}
function prog(engine, dir, opts) {
  // Fresh process per call so require caches never leak between engines.
  const code = `const m=require(process.argv[1]);const r=m.audit(process.argv[2]${opts ? ',' + JSON.stringify(opts) : ''});for(const f of r.files||[])delete f.source;process.stdout.write(JSON.stringify(r))`;
  const r = spawnSync(process.execPath, ['-e', code, ENGINES[engine], dir], { encoding: 'utf8', timeout: 30000 });
  try { return JSON.parse(r.stdout); } catch { return { crash: r.stderr.trim().split('\n').slice(0, 3).join(' | ') }; }
}
function stage(name, engine, build) {
  const d = path.join(tmp, `${name}-${engine}`);
  fs.mkdirSync(d, { recursive: true });
  build(d, engine);
  return d;
}
function write(d, rel, text) { fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true }); fs.writeFileSync(path.join(d, rel), text); }

const SAMPLE = {
  'spec.json': JSON.stringify({ title: 'Initial stock', root: 'stock', nodes: [
    { id: 'stock', rule: 'Provide an initial stock count.', requires: ['initial-stock'] },
    { id: 'initial-stock', rule: 'The initial count is four.', requires: [] }] }, null, 2) + '\n',
  'map.json': JSON.stringify({ scope: ['stock.cjs'], links: { 'initial-stock': [{ file: 'stock.cjs', lines: [1, 1], sha256: '' }] } }, null, 2) + '\n',
  'stock.cjs': 'module.exports = 4;\n',
  'cases.cjs': "const assert = require('node:assert/strict');\nmodule.exports = [[['initial-stock'], 'starts at four', () => {\n  assert.equal(require('./stock.cjs'), 4);\n}]];\n",
};
function buildSample(d) { for (const [k, v] of Object.entries(SAMPLE)) write(d, k, v); }
function buildLP(d) {
  fs.copyFileSync(path.join(LP, 'definition/spec.json'), path.join(d, 'spec.json'));
  fs.copyFileSync(path.join(LP, 'reference/map.json'), path.join(d, 'map.json'));
  write(d, LP_FILE, fs.readFileSync(path.join(LP, LP_FILE)));
  write(d, 'cases.cjs', 'module.exports = [];\n');
}

// Semantic projection of a report: everything except diagnostic wording.
function project(r) {
  if (!r || !Array.isArray(r.nodes)) return { invalid: true };
  return {
    title: r.title, root: r.root, scope: r.scope, stats: r.stats,
    nodes: r.nodes.map((n) => ({ id: n.id, closure: [...(n.closure || [])].sort(),
      anchors: (n.anchors || []).map((a) => `${a.file}:${a.lines.join('-')}:${a.sha256}`) })),
    files: (r.files || []).map(({ name, tokens, covered, shared, missing }) => ({ name, tokens, covered, shared, missing })),
    evidence: (r.evidence || []).map((e) => ({ ids: e.ids, name: e.name, pass: e.pass, hasError: typeof e.error === 'string' })),
    errorCount: (r.errors || []).length, warningCount: (r.warnings || []).length,
  };
}
// Diagnostics are compared by the identifiers they mention, not wording.
const mentions = (list, terms) => terms.filter((t) => (list || []).some((s) => s.includes(t)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function firstDiff(a, b, p = '') {
  if (same(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${p}/${k}`); if (d) return d; }
  }
  return { path: p || '/', ref: a, cand: b };
}

const checks = [];
function check(name, ref, cand, extra) {
  const d = firstDiff(ref, cand);
  checks.push({ name, pass: !d, ...(d ? { firstDiff: d } : {}), ...(extra || {}) });
}
function expect(name, cond, detail) { checks.push({ name, pass: !!cond, ...(cond ? {} : { detail }) }); }

// ---- 1. Worked example --------------------------------------------------
{
  const out = {};
  for (const e of Object.keys(ENGINES)) {
    const d = stage('sample', e, buildSample);
    const pin = cli(e, ['pin', 'sample-' + e]);
    const map = fs.readFileSync(path.join(d, 'map.json'), 'utf8');
    const audit = cli(e, ['audit', 'sample-' + e]);
    out[e] = { pin, map, audit, where: cli(e, ['where', 'sample-' + e, 'stock']), why: cli(e, ['why', 'sample-' + e, 'stock.cjs', '1']),
      progDefault: prog(e, d), progOff: prog(e, d, { runTests: false }) };
    write(d, 'stock.cjs', 'module.exports = 5;\n');
    out[e].stale = cli(e, ['audit', 'sample-' + e]);
    cli(e, ['pin', 'sample-' + e]);
    out[e].repinned = cli(e, ['audit', 'sample-' + e]);
  }
  const { ref, cand } = out;
  check('sample: pin status/stdout', [ref.pin.status, ref.pin.stdout], [cand.pin.status, cand.pin.stdout]);
  check('sample: pinned map.json bytes', ref.map, cand.map);
  check('sample: audit semantic report', project(ref.audit.json), project(cand.audit.json));
  check('sample: audit status + JSON format', [ref.audit.status, ref.audit.twoSpace], [cand.audit.status, cand.audit.twoSpace]);
  expect('sample: documented figures (2 nodes, 1 anchor, 6/6 tokens, 0 shared, 1/1 tests, no diagnostics)',
    same(cand.audit.json && cand.audit.json.stats, { nodes: 2, anchors: 1, tokens: 6, covered: 6, shared: 0, tests: 1, passed: 1 }) && cand.audit.json.errors.length === 0 && cand.audit.json.warnings.length === 0, cand.audit.json && cand.audit.json.stats);
  expect('sample: CLI audit omits file source', cand.audit.json && cand.audit.json.files.every((f) => !('source' in f)));
  check('sample: where stock', [ref.where.status, ref.where.json], [cand.where.status, cand.where.json]);
  check('sample: why stock.cjs 1', [ref.why.status, ref.why.json], [cand.why.status, cand.why.json]);
  check('sample: CommonJS audit(dir) default runs evidence', project(ref.progDefault), project(cand.progDefault));
  check('sample: CommonJS audit(dir,{runTests:false}) skips evidence', project(ref.progOff), project(cand.progOff));
  check('sample edit to 5: stale-anchor semantic report', project(ref.stale.json), project(cand.stale.json));
  expect('sample edit to 5: candidate reports stale anchor for initial-stock, exit 1',
    cand.stale.status === 1 && mentions(cand.stale.json && cand.stale.json.errors, ['initial-stock']).length === 1, cand.stale.json && cand.stale.json.errors);
  check('sample edit to 5 + repin: evidence fails, structure passes', project(ref.repinned.json), project(cand.repinned.json));
  globalThis.sampleOut = { ref: { errors: ref.stale.json.errors, repinned: ref.repinned.json.errors }, cand: { errors: cand.stale.json && cand.stale.json.errors, repinned: cand.repinned.json && cand.repinned.json.errors } };
}

// ---- 2. Real mapped subject: limited-promises ----------------------------
const lpLines = fs.readFileSync(path.join(LP, LP_FILE), 'utf8').split('\n').length;
const lpIds = JSON.parse(fs.readFileSync(path.join(LP, 'definition/spec.json'), 'utf8')).nodes.map((n) => n.id);
const lpDiag = {};
{
  const out = {};
  for (const e of Object.keys(ENGINES)) {
    const d = stage('lp', e, buildLP);
    const name = 'lp-' + e;
    out[e] = { audit: cli(e, ['audit', name]), auditOff: prog(e, d, { runTests: false }), where: {}, why: {} };
    for (const id of [...lpIds, 'no-such-id']) out[e].where[id] = cli(e, ['where', name, id]);
    for (let line = 0; line <= lpLines + 1; line++) out[e].why[line] = cli(e, ['why', name, LP_FILE, String(line)]);
    out[e].whyAbs = cli(e, ['why', name, path.join(d, LP_FILE), '20']);
    out[e].whyRel = out[e].why[20];
    out[e].whyCwd = cli(e, ['why', LP_FILE, '20'], d); // omitted DIR = cwd
  }
  const { ref, cand } = out;
  lpDiag.ref = { errors: ref.audit.json.errors, warnings: ref.audit.json.warnings };
  lpDiag.cand = { errors: cand.audit.json && cand.audit.json.errors, warnings: cand.audit.json && cand.audit.json.warnings };
  const pr = project(ref.audit.json), pc = project(cand.audit.json);
  check('lp: audit status', ref.audit.status, cand.audit.status);
  check('lp: scope', pr.scope, pc.scope);
  check('lp: node IDs', pr.nodes.map((n) => n.id), pc.nodes && pc.nodes.map((n) => n.id));
  check('lp: closure membership', pr.nodes.map((n) => n.closure), pc.nodes && pc.nodes.map((n) => n.closure));
  check('lp: accepted anchors (fingerprints + ownership)', pr.nodes.map((n) => n.anchors), pc.nodes && pc.nodes.map((n) => n.anchors));
  check('lp: stats', pr.stats, pc.stats);
  check('lp: per-file coverage', pr.files, pc.files);
  check('lp: errors count', pr.errorCount, pc.errorCount);
  check('lp: leaf warnings mention same IDs (evidence on, empty cases)', mentions(lpDiag.ref.warnings, lpIds), mentions(lpDiag.cand.warnings, lpIds));
  check('lp: CommonJS runTests:false semantic report', project(ref.auditOff), project(cand.auditOff));
  check('lp: runTests:false gives no warnings', ref.auditOff.warnings, cand.auditOff.warnings);
  for (const id of lpIds) check(`lp: where ${id}`, [ref.where[id].status, ref.where[id].json], [cand.where[id].status, cand.where[id].json]);
  check('lp: where unknown ID -> status 1, stderr, no stdout', [ref.where['no-such-id'].status, !!ref.where['no-such-id'].stderr, ref.where['no-such-id'].stdout],
    [cand.where['no-such-id'].status, !!cand.where['no-such-id'].stderr, cand.where['no-such-id'].stdout]);
  let whyMismatch = null;
  for (let line = 1; line <= lpLines; line++) {
    const a = [ref.why[line].status, ref.why[line].json], b = [cand.why[line].status, cand.why[line].json];
    if (!same(a, b) && !whyMismatch) whyMismatch = { line, ref: a, cand: b };
  }
  checks.push({ name: `lp: why on every line 1..${lpLines}`, pass: !whyMismatch, ...(whyMismatch ? { firstDiff: whyMismatch } : {}) });
  for (const line of [0, lpLines + 1]) {
    const q = (o) => [o.why[line].status, o.why[line].json && o.why[line].json.direct, o.why[line].json && o.why[line].json.dependent, o.why[line].json && o.why[line].json.errors.length];
    check(`lp: why line ${line} (out of bounds)`, q(ref), q(cand));
  }
  check('lp: why absolute == relative (line 20)', cand.whyAbs.json, cand.whyRel.json, { ref: same(ref.whyAbs.json, ref.whyRel.json) });
  check('lp: why absolute path agrees with reference', [ref.whyAbs.status, ref.whyAbs.json], [cand.whyAbs.status, cand.whyAbs.json]);
  check('lp: why with omitted DIR (cwd)', [ref.whyCwd.status, ref.whyCwd.json], [cand.whyCwd.status, cand.whyCwd.json]);
}

// ---- 3. Negative controls on disposable copies ---------------------------
const neg = {};
function negative(name, mutate, args) {
  const out = {};
  for (const e of Object.keys(ENGINES)) {
    const d = stage(name, e, buildLP);
    mutate(d);
    out[e] = { audit: cli(e, ['audit', `${name}-${e}`]) };
    if (args) out[e].q = cli(e, [args[0], `${name}-${e}`, ...args.slice(1)]);
  }
  neg[name] = { ref: out.ref.audit.json.errors, cand: out.cand.audit.json && out.cand.audit.json.errors };
  return out;
}
{ // stale anchor: edit a token inside the `queue` anchor's range without repinning
  const map = JSON.parse(fs.readFileSync(path.join(LP, 'reference/map.json'), 'utf8'));
  const [id, [anchor]] = Object.entries(map.links).find(([, v]) => v.length);
  const o = negative('stale', (d) => {
    const f = path.join(d, LP_FILE); const lines = fs.readFileSync(f, 'utf8').split('\n');
    const i = anchor.lines[0] - 1; lines[i] = lines[i] + ' '; // whitespace edit: same tokens, new digest
    fs.writeFileSync(f, lines.join('\n'));
  });
  const p = (r) => { const x = project(r); return { stats: x.stats, anchors: x.nodes.map((n) => n.anchors.length), files: x.files }; };
  check('neg stale: semantic report', p(o.ref.audit.json), p(o.cand.audit.json));
  expect(`neg stale: candidate exit 1 and an error names ${id} / line ${anchor.lines.join('-')}`,
    o.cand.audit.status === 1 && o.cand.audit.json.errors.some((s) => s.includes(LP_FILE)), o.cand.audit.json && o.cand.audit.json.errors);
  check('neg stale: error count', o.ref.audit.json.errors.length, o.cand.audit.json && o.cand.audit.json.errors.length);
}
{ // undeclared rename: move the scoped file without updating the map
  const o = negative('rename', (d) => fs.renameSync(path.join(d, LP_FILE), path.join(d, 'reference/p-limit/limit.js')));
  const terms = ['reference/p-limit/limit.js', LP_FILE];
  check('neg rename: status', o.ref.audit.status, o.cand.audit.status);
  check('neg rename: diagnostics mention old (unreadable) and new (undeclared) paths', mentions(o.ref.audit.json.errors, terms), mentions(o.cand.audit.json && o.cand.audit.json.errors, terms));
  const p = (r) => { const x = project(r); return { scope: x.scope, stats: x.stats, files: x.files, anchors: x.nodes.map((n) => n.anchors.length) }; };
  check('neg rename: semantic report', p(o.ref.audit.json), p(o.cand.audit.json));
}
{ // why past EOF
  const o = negative('eof', () => {}, ['why', LP_FILE, String(lpLines + 1)]);
  const q = (x) => [x.q.status, x.q.json && x.q.json.direct, x.q.json && x.q.json.dependent, x.q.json && x.q.json.errors.length];
  check('neg why past EOF: status, empty matches, one query error', q(o.ref), q(o.cand));
  neg.eof.queryErrors = { ref: o.ref.q.json.errors, cand: o.cand.q.json && o.cand.q.json.errors };
}
{ // module mode is load-bearing: drop sourceTypes -> script parse of an ES module
  const o = negative('script-mode', (d) => {
    const m = JSON.parse(fs.readFileSync(path.join(d, 'map.json'), 'utf8')); delete m.sourceTypes;
    fs.writeFileSync(path.join(d, 'map.json'), JSON.stringify(m, null, 2) + '\n');
  });
  check('neg sourceTypes removed: status + error count', [o.ref.audit.status, o.ref.audit.json.errors.length], [o.cand.audit.status, o.cand.audit.json && o.cand.audit.json.errors.length]);
}

// ---- 4. Evidence that imports the engine during its own audit -------------
{
  const out = {};
  for (const e of Object.keys(ENGINES)) {
    const d = stage('selfimport', e, buildSample);
    write(d, 'cases.cjs', SAMPLE['cases.cjs'].replace('module.exports = [', `module.exports = [[['stock', 'initial-stock'], 'engine exports are importable', () => {\n  const m = require(${JSON.stringify(ENGINES[e])});\n  assert.equal(typeof m.audit, 'function');\n  assert.equal(typeof m.pin, 'function');\n}], `));
    cli(e, ['pin', `selfimport-${e}`]);
    out[e] = cli(e, ['audit', `selfimport-${e}`]);
  }
  check('evidence importing the engine mid-audit', project(out.ref.json), project(out.cand.json));
}

// ---- 5. Cross-audit: the reference engine's own mapped subject -----------
// Needs the reference revision's checkout (canon/ + lab/) around REF.
{
  const refRoot = path.resolve(path.dirname(REF), '../..');
  const strip = (r) => r && r.nodes ? { ...project(r), errors: r.errors, warnings: r.warnings } : r;
  const a = cli('ref', ['audit', 'canon/engine'], refRoot), b = cli('cand', ['audit', 'canon/engine'], refRoot);
  check('cross-audit of reference engine subject (with its 9 evidence cases)', [a.status, strip(a.json)], [b.status, strip(b.json)]);
  globalThis.crossStats = { ref: a.json && a.json.stats, cand: b.json && b.json.stats };
}

// ---- 6. Invocation errors ------------------------------------------------
{
  const q = (e, args) => { const r = cli(e, args); return [r.status, !!r.stderr]; };
  for (const args of [[], ['bogus'], ['why', 'sample-ref']]) check(`invalid invocation ${JSON.stringify(args)}`, q('ref', args), q('cand', args));
}

const passed = checks.filter((c) => c.pass).length;
const result = { node: process.version, checks: checks.length, passed, failed: checks.filter((c) => !c.pass).map((c) => c.name),
  firstCounterexample: checks.find((c) => !c.pass) || null, crossAuditStats: globalThis.crossStats, diagnostics: { sample: globalThis.sampleOut, limitedPromises: lpDiag, negatives: neg }, results: checks };
const text = (JSON.stringify(result, null, 2) + '\n').split(fs.realpathSync(tmp)).join('$TMP').split(tmp).join('$TMP').split(path.dirname(REF)).join('$REF_ENGINE').split(path.dirname(CAND)).join('$CAND');
if (OUT) fs.writeFileSync(OUT, text);
console.log(`${passed}/${checks.length} checks passed`);
for (const c of checks) if (!c.pass) console.log('FAIL', c.name, JSON.stringify(c.firstDiff || c.detail).slice(0, 400));
fs.rmSync(tmp, { recursive: true, force: true });
process.exitCode = passed === checks.length ? 0 : 1;
