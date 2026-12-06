'use strict';

const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { pathToFileURL } = require('node:url');

const now = Date.parse('2026-02-12T12:00:00.000Z');
const statuses = ['queued', 'taken', 'done', 'failed', 'blocked', 'aborted', 'closed'];
const ages = [
  { seen: null, expected: 'never' },
  { seen: 'invalid', expected: null },
  ...[
    [-1, null], [0, null], [1199999, null], [1200000, null],
    [1200001, 'stale'], [7200000, 'stale'],
  ].map(([age, expected]) => ({ seen: new Date(now - age).toISOString(), expected })),
];

async function main() {
  const [referenceFile, candidateFile] = process.argv.slice(2);
  const reference = await import(pathToFileURL(resolve(referenceFile)));
  const implementations = {
    upstream: (status, seen, clock) => reference.buildQueuedPollWarning(status, seen, { now: new Date(clock) }),
  };
  if (candidateFile) implementations.rebuild = require(resolve(candidateFile)).warning;
  const output = {};
  for (const [name, warning] of Object.entries(implementations)) {
    const failures = [];
    for (const status of statuses) {
      for (const { seen, expected } of ages) {
        const wanted = status === 'queued' ? expected : null;
        const actual = warning(status, seen, now);
        try {
          if (wanted === null) assert.equal(actual, null);
          else {
            assert.equal(typeof actual, 'string');
            assert.match(actual, /runner|consumer/i);
            assert.match(actual, /queue|wait|unclaimed/i);
            if (wanted === 'never') assert.match(actual, /never|no .*ever|no .*has polled/i);
            else assert.ok(actual.includes(seen), 'warning should include the stale timestamp');
          }
        } catch (error) {
          failures.push({ status, seen, wanted, actual, detail: error.message });
        }
      }
    }
    const cases = statuses.length * ages.length;
    output[name] = { cases, passed: cases - failures.length, failures };
  }
  console.log(JSON.stringify(output, null, 2));
  if (Object.values(output).some(result => result.failures.length)) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
