```javascript
// work-queue.js
// In-memory queue of prompts for coding agents, with a record of what each worker reported.
//
// Lifecycle:
//   waiting --take--> taken --report(outcome)--> done | failed
//   waiting | taken --cancel--> cancelled
//   waiting longer than WAIT_TTL_MS, or taken with no activity for LEASE_MS --> expired
//
// Design choices:
// - Time-based rules are checked lazily on every call, so there are no timers to leak or unref.
// - Any report from the owning worker, including progress messages, renews its lease.
// - A report with a `key` is idempotent per item: a retry with the same key is acknowledged
//   and recorded only once, so a worker can safely retry after a lost response.
// - Pausing stops hand-out (take and poll). It does not stop add, report or cancel,
//   so work already in flight can still finish.
// - Finished items are kept for RETAIN_MS so reports can be audited, then dropped to bound memory.
// - Sizes are capped so a single bad caller cannot exhaust memory.

const WAIT_TTL_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 30 * 60 * 1000;
const RETAIN_MS = 7 * 24 * 60 * 60 * 1000;

const MAX_TASK = 200;
const MAX_PROMPT = 200_000;
const MAX_TEXT = 100_000;
const MAX_KEY = 200;
const MAX_WORKER = 100;
const MAX_MESSAGES = 500;

const TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);

const fail = (reason) => ({ ok: false, reason });

const isNonEmptyString = (value, max) =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map(); // id -> internal record, kept in add order
  let seq = 0;
  let paused = false;

  function finish(item, status, t) {
    item.status = status;
    item.endedAt = t;
  }

  function sweep(t) {
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.createdAt >= WAIT_TTL_MS) {
        finish(item, 'expired', t);
      } else if (item.status === 'taken' && t - item.lastSeen >= LEASE_MS) {
        finish(item, 'expired', t);
      } else if (TERMINAL.has(item.status) && t - item.endedAt >= RETAIN_MS) {
        items.delete(item.id);
      }
    }
  }

  // Snapshot returned to callers, so they cannot mutate internal state.
  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (!isNonEmptyString(task, MAX_TASK)) return fail('invalid task');
    if (!isNonEmptyString(prompt, MAX_PROMPT)) return fail('invalid prompt');

    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      createdAt: t,
      lastSeen: t,
      endedAt: null,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    const out = [];
    for (const item of items.values()) {
      if (item.status === 'waiting') out.push(view(item));
    }
    return out;
  }

  function take(id, worker) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (!isNonEmptyString(worker, MAX_WORKER)) return fail('invalid worker');
    if (paused) return fail('paused');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);

    item.status = 'taken';
    item.worker = worker;
    item.lastSeen = t;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, opts) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (!isNonEmptyString(worker, MAX_WORKER)) return fail('invalid worker');

    const { text = '', outcome, key } = opts ?? {};
    if (typeof text !== 'string' || text.length > MAX_TEXT) return fail('invalid text');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return fail('invalid outcome');
    }
    if (key !== undefined && !isNonEmptyString(key, MAX_KEY)) return fail('invalid key');

    if (item.worker === null) return fail(`item is ${item.status}`);
    if (item.worker !== worker) return fail('not your item');

    // A retry of a report that was already recorded succeeds without duplicating it.
    // This check runs before the status check so retries after completion still succeed.
    if (key !== undefined && item.keys.has(key)) return { ok: true };

    if (item.status !== 'taken') return fail(`item is ${item.status}`);
    if (item.messages.length >= MAX_MESSAGES) return fail('too many messages');

    if (key !== undefined) item.keys.add(key);
    item.messages.push({ text, at: t });
    item.lastSeen = t;
    if (outcome !== undefined) finish(item, outcome, t);
    return { ok: true };
  }

  function cancel(id) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (item.status !== 'waiting' && item.status !== 'taken') {
      return fail(`item is ${item.status}`);
    }
    finish(item, 'cancelled', t);
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return {
    add,
    poll,
    take,
    report,
    cancel,
    get,
    pause() {
      paused = true;
      return { ok: true };
    },
    resume() {
      paused = false;
      return { ok: true };
    },
  };
}
```