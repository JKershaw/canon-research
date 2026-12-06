'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { audit, pin } = require('./lab.cjs');

const clamp = path.join(__dirname, '../../lab/examples/01-clamp');

function fixture(check) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-self-evidence-'));
  try {
    fs.cpSync(clamp, directory, { recursive: true });
    check(directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function edit(directory, name, update) {
  const file = path.join(directory, name + '.json');
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  update(value);
  fs.writeFileSync(file, JSON.stringify(value));
}

function query(directory, ...args) {
  const output = path.join(directory, 'query-output.json');
  const errors = path.join(directory, 'query-stderr.txt');
  const stdout = fs.openSync(output, 'w');
  const stderr = fs.openSync(errors, 'w');
  let result;
  try {
    result = spawnSync(process.execPath, [path.join(__dirname, 'lab.cjs'), ...args], {
      stdio: ['ignore', stdout, stderr],
      timeout: 10000,
    });
  } finally {
    fs.closeSync(stdout);
    fs.closeSync(stderr);
  }
  if (result.error) throw result.error;
  assert.equal(result.signal, null);
  const text = fs.readFileSync(output, 'utf8');
  return { status: result.status, report: text ? JSON.parse(text) : null };
}

module.exports = [
  [['engine', 'audit', 'coverage', 'report'], 'valid audit reports full coverage and source', () => {
    const report = audit(clamp);
    assert.deepEqual(report.errors, []);
    assert.equal(report.stats.tokens, 66);
    assert.equal(report.stats.covered, 66);
    assert.equal(report.stats.passed, 6);
    assert.equal(report.files[0].source, fs.readFileSync(path.join(clamp, 'index.cjs'), 'utf8'));
  }],
  [['definitions'], 'rejects duplicate normalized rules', () => fixture(directory => {
    edit(directory, 'spec', spec => {
      spec.nodes.push({ id: 'copy', rule: spec.nodes[1].rule.toUpperCase(), requires: [] });
    });
    assert(audit(directory, { runTests: false }).errors.some(error => /duplicat.*rule/i.test(error)));
  })],
  [['closure'], 'retains complete known closure while rejecting a cycle', () => fixture(directory => {
    edit(directory, 'spec', spec => {
      spec.nodes.find(node => node.id === 'interface').requires.push('clamp');
    });
    const report = audit(directory, { runTests: false });
    const closure = report.nodes.find(node => node.id === 'interface').closure;
    assert.deepEqual([...closure].sort(), report.nodes.map(node => node.id).sort());
    assert(report.errors.some(error => /cycle/i.test(error)));
  })],
  [['scope'], 'reports unlisted JavaScript inside a hidden directory', () => fixture(directory => {
    const hidden = path.join(directory, '.nested');
    fs.mkdirSync(hidden);
    fs.writeFileSync(path.join(hidden, 'extra.cjs'), 'const extra = 1;\n');
    const report = audit(directory, { runTests: false });
    assert(report.errors.some(error => error.includes('.nested/extra.cjs')));
  })],
  [['scope'], 'audits only explicitly declared modules in module mode', () => fixture(directory => {
    const name = 'value.js';
    fs.writeFileSync(path.join(directory, name), 'export const value = 1;\n');
    edit(directory, 'map', map => {
      map.scope.push(name);
      map.links.lower.push({ file: name, lines: [1, 1] });
    });
    pin(directory);
    assert(audit(directory, { runTests: false }).errors.some(error => error.includes(name)));
    edit(directory, 'map', map => { map.sourceTypes = { [name]: 'module' }; });
    const report = audit(directory, { runTests: false });
    assert.deepEqual(report.errors, []);
    assert.equal(report.stats.covered, report.stats.tokens);
  })],
  [['anchors', 'fingerprint', 'pin'], 'rejects a stale fingerprint and can repin it', () => fixture(directory => {
    edit(directory, 'map', map => { map.links.lower[0].sha256 = 'stale'; });
    assert(audit(directory, { runTests: false }).errors.length > 0);
    pin(directory);
    assert.deepEqual(audit(directory, { runTests: false }).errors, []);
    assert(fs.readFileSync(path.join(directory, 'map.json'), 'utf8').endsWith('\n'));
  })],
  [['anchors', 'coverage'], 'comment-only anchor cannot implement a definition', () => fixture(directory => {
    const file = path.join(directory, 'index.cjs');
    const marker = '// Documentation only.';
    fs.appendFileSync(file, '\n' + marker + '\n');
    const line = fs.readFileSync(file, 'utf8').split('\n').indexOf(marker) + 1;
    edit(directory, 'spec', spec => {
      spec.nodes.push({ id: 'comment', rule: 'Implement an extra definition.', requires: [] });
      spec.nodes.find(node => node.id === spec.root).requires.push('comment');
    });
    edit(directory, 'map', map => {
      map.links.comment = [{ file: 'index.cjs', lines: [line, line], sha256: '' }];
    });
    pin(directory);
    const report = audit(directory, { runTests: false });
    assert.equal(report.stats.covered, report.stats.tokens);
    assert.deepEqual(report.nodes.find(node => node.id === 'comment').anchors, []);
    assert(report.errors.length > 0);
  })],
  [['evidence'], 'records failed tests as audit errors', () => fixture(directory => {
    fs.writeFileSync(path.join(directory, 'cases.cjs'),
      "module.exports = [[['lower'], 'controlled failure', () => { throw Error('fixture failed'); }]];\n");
    const report = audit(directory);
    assert.equal(report.stats.passed, 0);
    assert.deepEqual(report.evidence[0], {
      ids: ['lower'], name: 'controlled failure', pass: false, error: 'fixture failed',
    });
    assert(report.errors.length > 0);
    assert(report.warnings.some(warning => warning.includes('lower')));
  })],
  [['cli', 'why', 'where'], 'queries skip evidence and reject nonexistent lines', () => fixture(directory => {
    fs.writeFileSync(path.join(directory, 'cases.cjs'), "throw Error('query ran evidence');\n");
    const why = query(directory, 'why', directory, 'index.cjs', '3');
    assert.equal(why.status, 0);
    assert(why.report.direct.some(([id]) => id === 'lower'));
    assert.deepEqual(query(directory, 'why', directory, path.join(directory, 'index.cjs'), '3'), why);
    const outside = query(directory, 'why', directory, 'index.cjs', '999');
    assert.notEqual(outside.status, 0);
    assert.deepEqual(outside.report.direct, []);
    assert(outside.report.errors.length > 0);
    const where = query(directory, 'where', directory, 'clamp');
    assert.equal(where.status, 0);
    assert.equal(where.report.length, 6);
    assert.notEqual(query(directory, 'where', directory, 'missing').status, 0);
  })],
];
