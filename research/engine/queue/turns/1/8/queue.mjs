import { randomUUID } from 'node:crypto';

const DEFAULT_LEASE_MS = 30 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const refuse = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === 'string' && value.trim().length > 0;

// Callers only ever get copies, so nothing outside can edit the queue's state.
const snapshot = (item) => ({
  id: item.id,
  task: item.task,
  prompt: item.prompt,
  status: item.status,
  worker: item.worker,
  messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
});

export function createQueue({ now, leaseMs = DEFAULT_LEASE_MS } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }
  if (typeof leaseMs !== 'number' || !(leaseMs > 0)) {
    throw new TypeError('createQueue: leaseMs must be a positive number');
  }

  const items = new Map(); // id -> internal record, in insertion order
  const waiting = new Set(); // ids still waiting, oldest first
  let paused = false;
  let lastTime = 0;

  // A broken clock reading falls back to the last good one rather than
  // poisoning timestamps and lease arithmetic with NaN.
  function clock() {
    const t = now();
    if (Number.isFinite(t)) lastTime = t;
    return lastTime;
  }

  // Every lookup goes through here, so a lapsed lease is noticed on first touch.
  function find(id, t) {
    const item = items.get(id);
    if (!item) return null;
    if (item.status === 'taken' && t - item.activeAt >= leaseMs) {
      item.status = 'expired';
    }
    return item;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isName(task)) return refuse('invalid task');
      if (!isName(prompt)) return refuse('invalid prompt');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        activeAt: 0, // time of take or of the latest accepted report
        keys: new Set(), // report keys already accepted
      });
      waiting.add(id);
      return { ok: true, id };
    },

    // What a worker could take right now: waiting items, oldest first.
    poll() {
      if (paused) return [];
      return Array.from(waiting, (id) => snapshot(items.get(id)));
    },

    take(id, worker) {
      if (!isName(worker)) return refuse('invalid worker');
      const t = clock();
      const item = find(id, t);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse(`already ${item.status}`);
      if (paused) return refuse('paused');

      item.status = 'taken';
      item.worker = worker;
      item.activeAt = t;
      waiting.delete(id);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, input) {
      const { text, outcome = null, key = null } = input ?? {};
      const t = clock();
      const item = find(id, t);
      if (!item) return refuse('not found');

      // Only the worker that took the item may add to its record.
      if (item.worker === null) {
        return refuse(item.status === 'waiting' ? 'not taken' : `already ${item.status}`);
      }
      if (item.worker !== worker) return refuse('wrong worker');

      if (typeof text !== 'string') return refuse('invalid text');
      if (outcome !== null && !OUTCOMES.has(outcome)) return refuse('invalid outcome');
      if (key !== null && typeof key !== 'string') return refuse('invalid key');

      // A retry of a report that was already accepted succeeds without being
      // recorded twice, even if the item has since been finished.
      if (key !== null && item.keys.has(key)) return { ok: true };

      if (item.status !== 'taken') return refuse(`already ${item.status}`);

      item.messages.push({ text, at: t });
      if (key !== null) item.keys.add(key);
      item.activeAt = t; // each report renews the lease
      if (outcome !== null) item.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      const item = find(id, clock());
      if (!item) return refuse('not found');
      if (item.status === 'cancelled') return { ok: true };
      if (item.status !== 'waiting' && item.status !== 'taken') {
        return refuse(`already ${item.status}`);
      }
      item.status = 'cancelled';
      waiting.delete(id);
      return { ok: true };
    },

    // Pausing stops work being handed out; adding, reporting and cancelling go on.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      const item = find(id, clock());
      return item ? snapshot(item) : null;
    },
  };
}
