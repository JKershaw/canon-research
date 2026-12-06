'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { audit, pin } = require('../../../canon/engine/lab.cjs');

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'canon-audit-boundary-'));
const moduleSource = fs.readFileSync(process.argv[2], 'utf8');

function put(name, contents) {
  fs.writeFileSync(path.join(directory, name), contents);
}

function json(name, data) {
  put(name, JSON.stringify(data, null, 2));
}

function probe(filename, source, { assets = false, scopeAssets = false } = {}) {
  const previous = path.join(directory, filename === 'warning.mjs' ? 'warning.js' : 'warning.mjs');
  fs.rmSync(previous, { force: true });
  put(filename, source);
  const links = {
    'warning-clock': [{ file: filename, lines: [1, 13] }],
    'warning-policy': [{ file: filename, lines: [14, 17] }],
  };
  const scope = [filename];
  if (assets) {
    put('queue.html', '<main class="queue">Queue</main>\n');
    put('queue.css', '.queue { display: grid }\n');
  }
  if (scopeAssets) scope.push('queue.html', 'queue.css');
  json('map.json', { scope, links });
  pin(directory);
  const { stats, errors, scope: auditedScope } = audit(directory, { runTests: false });
  return { stats, errors, scope: auditedScope };
}

try {
  json('spec.json', {
    title: 'Poll warning syntax boundary',
    root: 'warning-policy',
    nodes: [
      { id: 'warning-policy', rule: 'Warn only for queued work.', requires: ['warning-clock'] },
      { id: 'warning-clock', rule: 'Report the live poll age when stale.', requires: [] },
    ],
  });
  const classic = moduleSource.replace(/^export /gm, '');
  const native = probe('warning.mjs', moduleSource);
  const script = probe('warning.js', classic);
  const implicitAssets = probe('warning.js', classic, { assets: true });
  const explicitAssets = probe('warning.js', classic, { assets: true, scopeAssets: true });
  assert.ok(native.errors.some(error => error.includes("sourceType: module")), native.errors.join(', '));
  assert.deepEqual(script.errors, []);
  assert.equal(script.stats.covered, script.stats.tokens);
  assert.deepEqual(implicitAssets, script);
  assert.ok(explicitAssets.errors.some(error => error.includes('syntax error in queue.html')));
  assert.ok(explicitAssets.errors.some(error => error.includes('syntax error in queue.css')));
  console.log(JSON.stringify({ native, script, implicitAssets, explicitAssets }, null, 2));
} finally {
  fs.rmSync(directory, { recursive: true });
}
