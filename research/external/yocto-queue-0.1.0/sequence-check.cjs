'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const operations = [
  view => view.enqueue('A'),
  view => view.enqueue('B'),
  view => view.enqueue(undefined),
  view => view.dequeue(),
  view => view.clear(),
];
const depth = 6;
const sequences = operations.length ** depth;

function check(Queue) {
  for (let pattern = 0; pattern < sequences; pattern++) {
    const queue = new Queue();
    const model = [];
    let index = pattern;
    for (let step = 0; step < depth; step++) {
      const operation = operations[index % operations.length];
      index = Math.floor(index / operations.length);
      const wanted = operation({
        enqueue: value => { model.push(value); },
        dequeue: () => model.shift(),
        clear: () => { model.length = 0; },
      });
      const actual = operation({
        enqueue: value => { queue.enqueue(value); },
        dequeue: () => queue.dequeue(),
        clear: () => { queue.clear(); },
      });
      assert.equal(actual, wanted, `returned value at sequence ${pattern}, step ${step}`);
      assert.equal(queue.size, model.length, `size at sequence ${pattern}, step ${step}`);
      assert.deepEqual([...queue], model, `iteration at sequence ${pattern}, step ${step}`);
    }
  }
}

const results = [];
for (const filename of process.argv.slice(2)) {
  const Queue = require(path.resolve(filename));
  check(Queue);
  results.push({ implementation: filename, sequences, operationSteps: sequences * depth, passed: true });
}
console.log(JSON.stringify(results, null, 2));
