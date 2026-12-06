'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = require(path.resolve(process.argv[2]));
const reference = process.argv[3];
const normalizedScope = process.argv.includes('--normalized-scope');
const moduleName = 'lib/worker.js';
const scriptName = 'legacy.mjs';
const moduleCode = 'export const status = await Promise.resolve("ready");\n';
const scriptCode = 'with ({}) {}\n';

function fixture(declarations, check, moduleSource = moduleCode) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-source-type-'));
  const mapFile = path.join(directory, 'map.json');
  try {
    fs.mkdirSync(path.join(directory, 'lib'));
    fs.writeFileSync(path.join(directory, moduleName), moduleSource);
    fs.writeFileSync(path.join(directory, scriptName), scriptCode);
    fs.writeFileSync(path.join(directory, 'package.json'), '{"type":"module"}\n');
    fs.writeFileSync(path.join(directory, 'spec.json'), JSON.stringify({
      title: 'Mixed JavaScript scope', root: 'root',
      nodes: [{ id: 'root', rule: 'Describe both scoped files.', requires: [] }],
    }));
    const map = {
      scope: [normalizedScope ? moduleName : './' + moduleName, scriptName],
      links: { root: [
        { file: moduleName, lines: [1, moduleSource.trimEnd().split('\n').length] },
        { file: scriptName, lines: [1, 1] },
      ] },
    };
    if (declarations !== undefined) map.sourceTypes = declarations;
    fs.writeFileSync(mapFile, JSON.stringify(map));
    engine.pin(directory);
    assert.deepEqual(JSON.parse(fs.readFileSync(mapFile, 'utf8')).sourceTypes, declarations);
    check(engine.audit(directory, { runTests: false }));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const check = (report, errors) => {
  assert.equal(report.errors.length, errors, report.errors.join('\n'));
  assert.deepEqual(report.scope, [moduleName, scriptName]);
  assert.equal(report.stats.covered, report.stats.tokens);
};

const tests = [
  ['absent declarations retain script defaults even with module extensions and package metadata',
    () => fixture(undefined, report => {
      check(report, 1);
      assert(report.errors[0].includes(moduleName));
    })],
  ['module and script declarations can coexist with either extension',
    () => fixture({ [moduleName]: 'module', [scriptName]: 'script' }, report => check(report, 0))],
  ['module parsing still rejects strict-mode syntax in a declared module',
    () => fixture({ [moduleName]: 'module', [scriptName]: 'module' }, report => {
      check(report, 1);
      assert(report.errors[0].includes(scriptName));
    })],
  ['an unrecognized value reports an error and falls back to script',
    () => fixture({ [moduleName]: 'module', [scriptName]: 'jsx' }, report => check(report, 1))],
  ['aliases and out-of-scope keys are errors while valid entries still apply',
    () => fixture({ [moduleName]: 'module', './legacy.mjs': 'script', 'other.js': 'module' },
      report => check(report, 2))],
  ['a malformed sourceTypes object is reported and script defaults remain',
    () => {
      for (const declarations of [null, [], 'module']) {
        fixture(declarations, report => check(report, 1), scriptCode);
      }
    }],
];

if (reference) {
  const source = fs.readFileSync(reference, 'utf8');
  tests.push(['pinned Harbour warning code audits as native ECMAScript',
    () => fixture({ [moduleName]: 'module' }, report => {
      check(report, 0);
      assert.equal(report.files[0].tokens, 129);
      assert.equal(report.files[0].source, source);
    }, source)]);
}

const outcomes = tests.map(([name, run]) => {
  try { run(); return { name, passed: true }; }
  catch (error) { return { name, passed: false, reason: error.message }; }
});
const passed = outcomes.filter(outcome => outcome.passed).length;
console.log(JSON.stringify({ checks: outcomes.length, passed, outcomes }, null, 2));
if (outcomes.length !== passed) process.exitCode = 1;
