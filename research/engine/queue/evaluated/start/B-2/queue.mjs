import { randomUUID } from 'node:crypto';

const HOUR = 60 * 60 * 1000;

const OK = Object.freeze({ ok: true });
const refuse = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * An in-memory queue of prompts for coding agents.
 *
 * @param {object}       options
 * @param {() => number} options.now      Current time in milliseconds.
 * @param {number}      [options.waitMs]  How long an item may wait to be taken.
 *                                        Time spent paused does not count.
 * @param {number}      [options.leaseMs] How long a taken item may go without a report.
 */
export function createQueue({ now, waitMs = 24 * HOUR, leaseMs = HOUR }) {
  const records = new Map(); // Insertion order is queue order.
  let pausedAt = null;

  // Expiry is applied when a record is looked at, so no timers are needed.
  function refresh(record, time) {
    const { status } = record.item;
    const ticking = status === 'taken' || (status === 'waiting' && pausedAt === null);
    if (ticking && time >= record.expiresAt) record.item.status = 'expired';
    return record;
  }

  function find(id, time) {
    const record = records.get(id);
    return record && refresh(record, time);
  }

  // Callers get copies, so they cannot change the queue's state or history.
  function copy({ item }) {
    return { ...item, messages: item.messages.map((message) => ({ ...message })) };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isName(task)) return refuse('task must be a non-empty string');
      if (!isName(prompt)) return refuse('prompt must be a non-empty string');

      const time = now();
      const id = randomUUID(); // Stale ids from an earlier process will not match.
      records.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: time,
        expiresAt: time + waitMs,
        reports: new Map(), // key -> the report first made with it, and its result
      });
      return { ok: true, id };
    },

    poll() {
      if (pausedAt !== null) return [];
      const time = now();
      return [...records.values()]
        .filter((record) => refresh(record, time).item.status === 'waiting')
        .map(copy);
    },

    take(id, worker) {
      if (!isName(worker)) return refuse('worker must be a non-empty string');
      const time = now();
      const record = find(id, time);
      if (!record) return refuse('unknown id');
      const { item } = record;

      // Taking an item you already hold succeeds, so a lost reply can be retried.
      const alreadyHeld = item.status === 'taken' && item.worker === worker;
      if (!alreadyHeld) {
        if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
        if (pausedAt !== null) return refuse('queue is paused');
        item.status = 'taken';
        item.worker = worker;
      }
      record.expiresAt = time + leaseMs;
      return { ok: true, item: copy(record) };
    },

    report(id, worker, details) {
      const { text, outcome, key } = details ?? {};
      if (!isName(worker)) return refuse('worker must be a non-empty string');
      if (typeof text !== 'string') return refuse('text must be a string');
      if (![undefined, 'done', 'failed'].includes(outcome)) return refuse('invalid outcome');
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');

      const time = now();
      const record = find(id, time);
      if (!record) return refuse('unknown id');
      const { item, reports } = record;
      if (item.worker !== worker) return refuse('item is not held by this worker');

      // A repeated key gets the original answer and records nothing new.
      // This is checked first, so that retrying a final report still succeeds.
      const earlier = reports.get(key);
      if (earlier) {
        const same = earlier.text === text && earlier.outcome === outcome;
        return same ? { ...earlier.result } : refuse('key already used for a different report');
      }

      if (item.status === 'done' || item.status === 'failed') {
        return refuse(`item is ${item.status}`);
      }

      item.messages.push({ text, at: time });

      let result = OK;
      if (item.status === 'cancelled') {
        // Keep what the worker said, but tell it to stop.
        result = refuse('item is cancelled');
      } else {
        // This also revives an expired item: its worker turned out to be alive,
        // and nobody else can have taken it in the meantime.
        item.status = outcome ?? 'taken';
        record.expiresAt = time + leaseMs;
      }

      if (key !== undefined) reports.set(key, { text, outcome, result });
      return { ...result };
    },

    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse('unknown id');
      const { item } = record;
      if (item.status === 'done' || item.status === 'failed') {
        return refuse(`item is ${item.status}`);
      }
      item.status = 'cancelled';
      return { ...OK };
    },

    pause() {
      if (pausedAt === null) {
        const time = now();
        // Expire anything already overdue before the waiting clocks stop.
        for (const record of records.values()) refresh(record, time);
        pausedAt = time;
      }
      return { ...OK };
    },

    resume() {
      if (pausedAt !== null) {
        const time = now();
        for (const record of records.values()) {
          if (record.item.status === 'waiting') {
            record.expiresAt += time - Math.max(pausedAt, record.addedAt);
          }
        }
        pausedAt = null;
      }
      return { ...OK };
    },

    get(id) {
      const record = find(id, now());
      return record ? copy(record) : null;
    },
  };
}
