```js
import { randomUUID } from 'node:crypto';

const DEFAULT_LEASE_MS = 10 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isAbsent = (v) => v === undefined || v === null;

/**
 * In-memory work queue for coding-agent prompts.
 *
 * Behaviour where the definition left room:
 *
 * - Waiting items are held indefinitely. A *taken* item whose worker has not
 *   reported within `leaseMs` (default 10 minutes) becomes "expired". Every
 *   accepted report renews the lease, so a report with no outcome doubles as
 *   a heartbeat. Expired is terminal: the item is never handed to a second
 *   worker, since the first may have half-applied the prompt. Re-add it if
 *   it should run again.
 * - While paused, poll() returns [] and take() refuses with "paused".
 *   add, report, cancel and get keep working so in-flight work can finish.
 * - Only the worker that took an item may report on it.
 * - `key` makes a report idempotent: a repeated key from the same worker on
 *   the same item is acknowledged with { ok: true } and changes nothing,
 *   even if the item has since finished.
 * - take() by the worker already holding the item succeeds again (safe retry).
 * - cancel() works on waiting and taken items, and is idempotent on already
 *   cancelled ones. The holding worker finds out when its next report is
 *   refused with "cancelled".
 * - Returned items are copies; mutating them does not affect the queue.
 */
export function createQueue({ now, leaseMs = DEFAULT_LEASE_MS } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }
  if (typeof leaseMs !== 'number' || !(leaseMs > 0)) {
    throw new TypeError('createQueue: leaseMs must be a positive number');
  }

  /** id -> internal record, in insertion order */
  const items = new Map();
  /** ids of waiting items, in insertion order (FIFO) */
  const waiting = new Set();
  let paused = false;

  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Look up a record, lazily applying lease expiry.
  const lookup = (id) => {
    if (typeof id !== 'string') return undefined;
    const rec = items.get(id);
    if (rec && rec.status === 'taken' && now() >= rec.leaseUntil) {
      rec.status = 'expired';
    }
    return rec;
  };

  function add(input) {
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('invalid task');
    if (typeof prompt !== 'string') return refuse('invalid prompt');
    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      leaseUntil: 0,
      keys: new Set(),
    });
    waiting.add(id);
    return { ok: true, id };
  }

  function poll() {
    if (paused) return [];
    const out = [];
    for (const id of waiting) out.push(view(items.get(id)));
    return out;
  }

  function take(id, worker) {
    if (typeof worker !== 'string' || worker === '') {
      return refuse('invalid worker');
    }
    const rec = lookup(id);
    if (!rec) return refuse('not found');

    // Retry by the current holder: acknowledge and renew the lease.
    if (rec.status === 'taken' && rec.worker === worker) {
      rec.leaseUntil = now() + leaseMs;
      return { ok: true, item: view(rec) };
    }
    if (rec.status !== 'waiting') return refuse(rec.status);
    if (paused) return refuse('paused');

    rec.status = 'taken';
    rec.worker = worker;
    rec.leaseUntil = now() + leaseMs;
    waiting.delete(id);
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    const { text, outcome, key } = body ?? {};
    if (typeof worker !== 'string' || worker === '') {
      return refuse('invalid worker');
    }
    if (!isAbsent(text) && typeof text !== 'string') {
      return refuse('invalid text');
    }
    if (!isAbsent(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (!isAbsent(key) && typeof key !== 'string') {
      return refuse('invalid key');
    }

    const rec = lookup(id);
    if (!rec) return refuse('not found');
    if (rec.worker === null) return refuse('not taken');
    if (rec.worker !== worker) return refuse('wrong worker');

    // A retried report that was already accepted: acknowledge, change nothing.
    if (!isAbsent(key) && rec.keys.has(key)) return { ok: true };

    if (rec.status !== 'taken') return refuse(rec.status);

    const at = now();
    if (!isAbsent(key)) rec.keys.add(key);
    if (!isAbsent(text)) rec.messages.push({ text, at });
    if (isAbsent(outcome)) {
      rec.leaseUntil = at + leaseMs;
    } else {
      rec.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    const rec = lookup(id);
    if (!rec) return refuse('not found');
    if (rec.status === 'cancelled') return { ok: true };
    if (rec.status !== 'waiting' && rec.status !== 'taken') {
      return refuse(rec.status);
    }
    rec.status = 'cancelled';
    waiting.delete(rec.id);
    return { ok: true };
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    const rec = lookup(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is above; I have not run it, since this environment has no way to execute code. The choices I made where the definition was open:

- **Expiry:** a waiting item never expires. A taken item expires when its worker goes 10 minutes without reporting, and each accepted report resets that clock. The window is an optional `leaseMs` argument to `createQueue`.
- **Expired is final:** an expired item is not offered to another worker, because the first one may have half-applied the prompt. A late report on it is refused with `"expired"`.
- **Pause:** `poll()` returns an empty array and `take` refuses with `"paused"`. Everything else keeps working, so workers already holding items can finish.
- **Reporting:** only the worker that took an item can report on it. A report with no `outcome` is a progress note; `text` is optional, so an empty report serves as a heartbeat.
- **`key`:** a repeated key from the same worker on the same item returns `{ ok: true }` and records nothing, so a worker can safely resend a report.
- **Repeat take:** `take` by the worker already holding the item succeeds again.
- **Cancel:** works on waiting and taken items, and succeeds again on one already cancelled. The worker finds out when its next report is refused with `"cancelled"`.
- **Refusal reasons:** `"not found"`, `"paused"`, `"wrong worker"`, `"not taken"`, the `"invalid …"` family, or the item's current status (for example `"done"`) when the status is what blocks the call.

Finished items are kept for the life of the queue, as the record of what each worker reported; nothing is evicted.