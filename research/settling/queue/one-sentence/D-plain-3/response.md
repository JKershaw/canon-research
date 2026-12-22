```js
import { randomUUID } from 'node:crypto';

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000; // how long an item may sit waiting
const DEFAULT_LEASE_MS = 10 * 60 * 1000; // how long a worker may stay silent

const TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);

const refuse = (reason) => ({ ok: false, reason });
const positive = (n, fallback) =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback;

/**
 * In-memory work queue.
 *
 * Choices made where the definition was open:
 *  - An item nobody takes within `ttlMs` of being added becomes "expired".
 *    Time spent paused does not count towards this.
 *  - A taken item whose worker has not reported within `leaseMs` goes back
 *    to "waiting" (keeping its place in line) so another worker can take it.
 *    Every accepted report renews the lease.
 *  - While paused, no work is handed out: poll() returns [] and take()
 *    refuses. add, report, cancel and get keep working.
 *  - `key` on a report is an idempotency key: repeating a report with a key
 *    already recorded for that item by that worker returns ok and changes
 *    nothing, even if the item has since finished.
 *  - Only the worker holding an item may report on it.
 *  - Finished items are kept indefinitely as the record.
 */
export function createQueue({ now, ttlMs, leaseMs } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }
  ttlMs = positive(ttlMs, DEFAULT_TTL_MS);
  leaseMs = positive(leaseMs, DEFAULT_LEASE_MS);

  const items = new Map(); // id -> internal record, insertion order = FIFO
  let pausedAt = null;

  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Apply any time-based transitions that are due for this record.
  const refresh = (rec, t) => {
    if (rec.status === 'taken' && t >= rec.leaseUntil) {
      rec.status = 'waiting';
      rec.worker = null;
    }
    if (rec.status === 'waiting' && pausedAt === null && t >= rec.expiresAt) {
      rec.status = 'expired';
    }
  };

  function add({ task, prompt } = {}) {
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string') return refuse('prompt must be a string');
    const id = randomUUID();
    // If paused, start the clock from the pause so resume() grants a full ttl.
    const start = pausedAt === null ? now() : pausedAt;
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      expiresAt: start + ttlMs,
      leaseUntil: 0,
      keys: new Map(), // idempotency key -> worker that used it
    });
    return { ok: true, id };
  }

  function poll() {
    const t = now();
    const out = [];
    for (const rec of items.values()) {
      if (TERMINAL.has(rec.status)) continue;
      refresh(rec, t);
      if (pausedAt === null && rec.status === 'waiting') out.push(snapshot(rec));
    }
    return out;
  }

  function take(id, worker) {
    if (typeof worker !== 'string' || worker === '') {
      return refuse('worker must be a non-empty string');
    }
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    const t = now();
    refresh(rec, t);
    if (pausedAt !== null) return refuse('paused');
    if (TERMINAL.has(rec.status)) return refuse(`already ${rec.status}`);
    if (rec.status !== 'waiting') return refuse('already taken');
    rec.status = 'taken';
    rec.worker = worker;
    rec.leaseUntil = t + leaseMs;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    if (typeof worker !== 'string' || worker === '') {
      return refuse('worker must be a non-empty string');
    }
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return refuse('bad outcome');
    }
    if (text !== undefined && text !== null && typeof text !== 'string') {
      return refuse('text must be a string');
    }
    if (key !== undefined && key !== null && typeof key !== 'string') {
      return refuse('key must be a string');
    }
    const hasText = typeof text === 'string';
    if (!hasText && outcome === undefined) return refuse('empty report');

    const rec = items.get(id);
    if (!rec) return refuse('not found');
    const t = now();
    refresh(rec, t);

    // A retried report is acknowledged without being recorded twice.
    if (typeof key === 'string' && rec.keys.get(key) === worker) {
      return { ok: true };
    }

    if (TERMINAL.has(rec.status)) return refuse(`already ${rec.status}`);
    if (rec.status !== 'taken') return refuse('not taken');
    if (rec.worker !== worker) return refuse('wrong worker');

    if (hasText) rec.messages.push({ text, at: t });
    if (typeof key === 'string') rec.keys.set(key, worker);
    if (outcome !== undefined) {
      rec.status = outcome;
    } else {
      rec.leaseUntil = t + leaseMs;
    }
    return { ok: true };
  }

  function cancel(id) {
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    refresh(rec, now());
    if (rec.status === 'cancelled') return { ok: true };
    if (TERMINAL.has(rec.status)) return refuse(`already ${rec.status}`);
    rec.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    if (pausedAt === null) {
      const t = now();
      // Settle anything that was already due before the clock stops.
      for (const rec of items.values()) refresh(rec, t);
      pausedAt = t;
    }
    return { ok: true };
  }

  function resume() {
    if (pausedAt !== null) {
      const pausedFor = Math.max(0, now() - pausedAt);
      for (const rec of items.values()) {
        if (!TERMINAL.has(rec.status)) rec.expiresAt += pausedFor;
      }
      pausedAt = null;
    }
    return { ok: true };
  }

  function get(id) {
    const rec = items.get(id);
    if (!rec) return null;
    refresh(rec, now());
    return snapshot(rec);
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is complete to the interface you gave, but I haven't run it, since this environment has no way to execute code. The spec left several behaviours open; the comment above `createQueue` lists what I chose for each. The choices that most affect callers:

- **Expiry:** an item nobody takes within 24 hours becomes `"expired"`. Time spent paused doesn't count.
- **Silent workers:** a taken item with no report for 10 minutes goes back to `"waiting"` in its original place. Each progress report resets that timer.
- **Pause:** `poll()` returns `[]` and `take()` refuses with `"paused"`. Adding, reporting, cancelling and `get` still work.
- **`key`:** it makes a report safe to retry. A repeat with the same key from the same worker returns `{ ok: true }` and records nothing, even after the item has finished.
- **Who can report:** only the worker currently holding the item; anyone else gets `"wrong worker"`.
- **Cancel:** works on waiting or taken items; the worker's next report is refused with `"already cancelled"`.

Two additions beyond the spec: `createQueue` also accepts optional `ttlMs` and `leaseMs` to change the two time limits, and ids are random UUIDs.

Finished items are never removed, so memory grows with the queue's lifetime.