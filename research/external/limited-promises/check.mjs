import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const errorMessage = 'Expected `concurrency` to be a number from 1 and up';

function snapshot(limit, events) {
  return [limit.concurrency === Infinity ? 'Infinity' : limit.concurrency,
    limit.activeCount, limit.pendingCount, [...events]];
}

function tasks(limit, count) {
  const events = [];
  const gates = Array.from({ length: count }, () => Promise.withResolvers());
  const promises = gates.map((gate, index) => limit(() => {
    events.push(index);
    return gate.promise;
  }));
  return { events, gates, promises };
}

function validate(makeLimit) {
  const invalid = [0, -1, 0.5, NaN, -Infinity, '2', 2n, null, undefined];
  const limit = makeLimit(2);
  for (const value of invalid) {
    assert.throws(() => makeLimit(value), { name: 'TypeError', message: errorMessage });
    assert.throws(() => { limit.concurrency = value; }, { name: 'TypeError', message: errorMessage });
    assert.equal(limit.concurrency, 2);
  }
  assert.equal(makeLimit(Infinity).concurrency, Infinity);
  assert.equal(makeLimit(1).concurrency, 1);
  return invalid.length;
}

const scenarios = [
  ['capacity validation', async ({ default: makeLimit }) => validate(makeLimit)],
  ['submission and two microtask checkpoints', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const { events, gates, promises } = tasks(limit, 1);
    const seen = [snapshot(limit, events)];
    await Promise.resolve();
    seen.push(snapshot(limit, events));
    await Promise.resolve();
    seen.push(snapshot(limit, events));
    gates[0].resolve('ok');
    seen.push(await promises[0], snapshot(limit, events));
    return seen;
  }],
  ['FIFO with out-of-order completions', async ({ default: makeLimit }) => {
    const limit = makeLimit(2);
    const { events, gates, promises } = tasks(limit, 4);
    await nextTurn();
    const seen = [snapshot(limit, events)];
    for (const index of [1, 0, 3, 2]) {
      gates[index].resolve(index);
      await nextTurn();
      seen.push(snapshot(limit, events));
    }
    return { seen, values: await Promise.all(promises) };
  }],
  ['raises a live limit', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const { events, gates, promises } = tasks(limit, 4);
    await nextTurn();
    const seen = [snapshot(limit, events)];
    limit.concurrency = 3;
    seen.push(snapshot(limit, events));
    await nextTurn();
    seen.push(snapshot(limit, events));
    for (const gate of gates) gate.resolve();
    await Promise.all(promises);
    return [...seen, snapshot(limit, events)];
  }],
  ['lowering preserves admitted work', async ({ default: makeLimit }) => {
    const limit = makeLimit(3);
    const { events, gates, promises } = tasks(limit, 4);
    await nextTurn();
    limit.concurrency = 1;
    const seen = [snapshot(limit, events)];
    for (const gate of gates) {
      gate.resolve();
      await nextTurn();
      seen.push(snapshot(limit, events));
    }
    await Promise.all(promises);
    return seen;
  }],
  ['clear before the first admission', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const { events, promises } = tasks(limit, 2);
    const settled = [];
    promises.forEach((promise, index) => promise.then(() => settled.push(index), () => settled.push(index)));
    const cleared = limit.clearQueue();
    await nextTurn();
    const later = await limit(() => 'later');
    return { cleared: cleared === undefined, settled, later, snapshot: snapshot(limit, events) };
  }],
  ['clear preserves an asynchronous reservation', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const { events, gates, promises } = tasks(limit, 2);
    let discardedSettled = false;
    promises[1].then(() => { discardedSettled = true; }, () => { discardedSettled = true; });
    await Promise.resolve();
    const before = snapshot(limit, events);
    limit.clearQueue();
    const after = snapshot(limit, events);
    gates[0].resolve('first');
    return { before, after, first: await promises[0], discardedSettled, events };
  }],
  ['passes arguments and adopts values and thenables', async ({ default: makeLimit }) => {
    const limit = makeLimit(Infinity);
    const object = {};
    const identity = await limit(value => value, object) === object;
    return [identity, ...await Promise.all([
      limit((a, b) => `${a}:${b}`, 'x', 'y'),
      limit(() => ({ then: resolve => resolve('thenable') })),
      limit(async () => 'resolved'),
    ])];
  }],
  ['sync throw and async rejection release the same slot', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const reason = new Error('original');
    const events = [];
    const first = limit(() => { events.push(0); throw reason; }).catch(error => error === reason);
    const second = limit(async () => { events.push(1); throw reason; }).catch(error => error === reason);
    const next = limit(() => { events.push(2); return 'later'; });
    return [await Promise.all([first, second, next]), snapshot(limit, events)];
  }],
  ['keeps per-submission context for delayed calls', async ({ default: makeLimit }) => {
    const limit = makeLimit(1);
    const context = new AsyncLocalStorage();
    const gate = Promise.withResolvers();
    const first = context.run('first caller', () => limit(async () => {
      await gate.promise;
      return context.getStore();
    }));
    const second = context.run('second caller', () => limit(() => context.getStore()));
    await nextTurn();
    context.run('releaser', () => gate.resolve());
    return Promise.all([first, second]);
  }],
  ['wrapper instances limit their own calls', async ({ limitFunction }) => {
    const events = [];
    const gates = [Promise.withResolvers(), Promise.withResolvers()];
    const callback = (index, label) => { events.push(label); return gates[index].promise.then(() => label); };
    const a = limitFunction(callback, { concurrency: 1 });
    const b = limitFunction(callback, { concurrency: 1 });
    const values = [a(0, 'A1'), a(1, 'A2'), b(1, 'B1')];
    await nextTurn();
    const before = [...events];
    gates[1].resolve();
    await nextTurn();
    const after = [...events];
    gates[0].resolve();
    return [before, after, await Promise.all(values), events];
  }],
];

async function evaluate(api) {
  const rows = [];
  for (const [name, scenario] of scenarios) {
    let timer;
    const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('scenario timeout')), 1500); });
    try {
      rows.push({ name, observations: await Promise.race([scenario(api), deadline]) });
    } catch (error) {
      rows.push({ name, error: `${error.name}: ${error.message}` });
    } finally {
      clearTimeout(timer);
    }
  }
  return rows;
}

const temp = mkdtempSync(join(tmpdir(), 'canon-limiter-'));
try {
  const reference = join(temp, 'ref');
  cpSync(join(root, 'reference/p-limit'), reference, { recursive: true });
  cpSync(join(root, 'reference/yocto-queue'), join(reference, 'node_modules/yocto-queue'), { recursive: true });
  const observed = await evaluate(await import(pathToFileURL(join(reference, 'index.js'))));
  assert.ok(observed.every(row => !row.error), JSON.stringify(observed.filter(row => row.error)));
  const report = { runtime: process.version, reference: observed };
  if (!process.argv.includes('--reference-only')) {
    const candidate = await evaluate(await import(new URL('./candidate/limit.mjs', import.meta.url)));
    report.mismatches = candidate.filter((entry, i) => JSON.stringify(entry) !== JSON.stringify(observed[i]));
    report.candidate = candidate;
    report.passed = candidate.length - report.mismatches.length;
    process.exitCode = Number(report.mismatches.length > 0);
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(temp, { force: true, recursive: true });
}
