const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

test('the packaged command groups codes and preserves a zero count', () => {
  const run = spawnSync(process.execPath, ['stock-tally.cjs'], {
    input: '["a","1"]\n["A","-1"]\n',
    encoding: 'utf8',
  });
  assert.equal(run.status, 0);
  assert.equal(run.stdout, '[["A",0]]\n');
  assert.equal(run.stderr, '');
});
