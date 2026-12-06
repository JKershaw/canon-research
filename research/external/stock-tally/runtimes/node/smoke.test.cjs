const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');

test('the packaged command groups codes and preserves a zero count', () => {
  const directory = mkdtempSync(join(tmpdir(), 'stock-tally-smoke-'));
  try {
    const fixture = join(directory, 'stock.jsonl');
    const stdout = join(directory, 'stdout');
    const stderr = join(directory, 'stderr');
    writeFileSync(fixture, '["a","1"]\n["A","-1"]\n');
    const descriptors = [openSync(fixture, 'r'), openSync(stdout, 'w'), openSync(stderr, 'w')];
    try {
      const run = spawnSync(process.execPath, ['stock-tally.cjs'], {
        stdio: descriptors,
        timeout: 3000,
      });
      assert.ifError(run.error);
      assert.equal(run.status, 0);
    } finally {
      descriptors.forEach(closeSync);
    }
    assert.equal(readFileSync(stdout, 'utf8'), '[["A",0]]\n');
    assert.equal(readFileSync(stderr, 'utf8'), '');
  } finally {
    rmSync(directory, { recursive: true });
  }
});
