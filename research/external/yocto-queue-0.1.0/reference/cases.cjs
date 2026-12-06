'use strict';

const assert = require('node:assert/strict');
const Queue = require('./index.js');

module.exports = [
  [['queue', 'size'], 'new queues have separate empty state', () => {
    const a = new Queue();
    const b = new Queue();
    assert.equal(a.size, 0);
    a.enqueue('left');
    assert.equal(b.size, 0);
    assert.equal(a.size, 1);
  }],
  [['enqueue', 'dequeue', 'size'], 'the oldest value leaves first and retains identity', () => {
    const queue = new Queue();
    const first = {};
    queue.enqueue(first);
    queue.enqueue('second');
    assert.equal(queue.dequeue(), first);
    assert.equal(queue.size, 1);
    assert.equal(queue.dequeue(), 'second');
    assert.equal(queue.size, 0);
    assert.equal(queue.dequeue(), undefined);
    assert.equal(queue.size, 0);
  }],
  [['enqueue', 'size'], 'undefined is a stored value', () => {
    const queue = new Queue();
    queue.enqueue(undefined);
    assert.equal(queue.size, 1);
    assert.equal(queue.dequeue(), undefined);
    assert.equal(queue.size, 0);
  }],
  [['clear'], 'clear discards earlier entries and allows reuse', () => {
    const queue = new Queue();
    queue.enqueue('old');
    queue.clear();
    assert.equal(queue.size, 0);
    assert.equal(queue.dequeue(), undefined);
    queue.enqueue('new');
    assert.equal(queue.dequeue(), 'new');
  }],
  [['iterate'], 'iteration is FIFO and leaves the queue intact', () => {
    const queue = new Queue();
    queue.enqueue('first');
    queue.enqueue('second');
    assert.deepEqual([...queue], ['first', 'second']);
    assert.deepEqual([...queue], ['first', 'second']);
    assert.equal(queue.size, 2);
  }],
];
