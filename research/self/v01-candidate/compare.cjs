'use strict';

// Review evidence for the staged candidate and the pinned evaluator import.
const assert = require('node:assert/strict');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const repo = path.resolve(__dirname, '../../..');
const previousRoot = process.argv[2];
if (!previousRoot) throw new Error('Usage: node compare.cjs EVALUATOR_IMPORT_DIR');

const previous = path.resolve(previousRoot, 'research/self/generational-pilot/experiment');
const candidateDirectory = path.join(repo, 'canon/engine');
const candidate = require(path.join(candidateDirectory, 'lab.cjs'));
const archived = require(path.join(previous, 'implementations/generation-002/lab.cjs'));
process.env.CANON_LAB = path.join(repo, 'lab');

const engines = [
  { name: 'archived v2 B', audit: archived.audit, samplesMs: [] },
  { name: 'v5 candidate', audit: candidate.audit, samplesMs: [] },
];
const subjects = [
  { name: 'archived v2 B', directory: path.join(previous, 'subjects/B'), groups: 7 },
  { name: 'v5 candidate', directory: candidateDirectory, groups: 8 },
];

const reciprocal = [];
for (const subject of subjects) {
  for (const engine of engines) {
    const report = engine.audit(subject.directory);
    assert.deepEqual(report.errors, [], engine.name + ' auditing ' + subject.name);
    assert.deepEqual(report.warnings, [], engine.name + ' auditing ' + subject.name);
    assert.equal(report.stats.covered, report.stats.tokens);
    assert.equal(report.stats.tests, subject.groups);
    assert.equal(report.stats.passed, subject.groups);
    reciprocal.push({ subject: subject.name, auditor: engine.name, stats: report.stats });
  }
}

const semver = path.join(repo, 'lab/examples/06-semver');
const warmups = 3;
for (let index = 0; index < warmups + 9; index++) {
  const order = index % 2 === 0 ? engines : engines.slice().reverse();
  for (const engine of order) {
    const start = performance.now();
    const report = engine.audit(semver, { runTests: false });
    const elapsed = performance.now() - start;
    assert.deepEqual(report.errors, []);
    assert.equal(report.stats.tokens, 11590);
    if (index >= warmups) engine.samplesMs.push(elapsed);
  }
}
const timings = engines.map(({ name, samplesMs }) => ({
  name, samplesMs, medianMs: samplesMs.slice().sort((a, b) => a - b)[4],
}));

console.log(JSON.stringify({
  node: process.version, platform: process.platform, arch: process.arch, reciprocal,
  performance: { subject: '06-semver', syntaxTokens: 11590, runTests: false, warmups, timings },
}, null, 2));
