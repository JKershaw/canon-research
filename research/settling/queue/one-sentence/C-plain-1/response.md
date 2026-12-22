```javascript
// work-queue.js
// In-memory queue of prompts for coding agents.
//
// Lifecycle: waiting -> taken -> done | failed
//                     \-> expired   (worker went silent past the lease)
// Any non-finished item can also become cancelled.
//
// Design choices:
// - FIFO: poll() and the take order follow insertion order.
// - A taken item holds a lease. Every progress report renews it, so the lease
//   is an inactivity timeout. An item whose lease lapses becomes "expired" and is
//   not re-queued, because the worker may still be running and could duplicate work.
// - Reports may carry an idempotency `key`. A retried report with the same key
//   from the same worker is acknowledged without being recorded twice.
// - Refusals return { ok: false, reason }. When a transition is invalid, the reason
//   is the item's current status, so callers can see why it was refused.
// - Items handed out are snapshots, so callers cannot mutate queue state.

const DEFAULT_LEASE_MS = 30 * 60 * 1000;

const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;

export function createQueue({ now = Date.now, leaseMs = DEFAULT_LEASE_MS } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
    throw new TypeError('leaseMs must be a positive number');
  }

  const items = new Map();  // id -> internal record; insertion order gives FIFO
  const leased = new Set(); // ids currently in the "taken" state
  let nextId = 1;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Expire leases whose worker has been silent for too long.
  function sweep() {
    const t = now();
    for (const id of leased) {
      const r = items.get(id);
      if (t - r.takenAt >= leaseMs) {
        r.status = 'expired';
        leased.delete(id);
      }
    }
  }

  function add(input) {
    if (input === null || typeof input !== 'object') return fail('invalid');
    const { task, prompt } = input;
    if (!isNonEmptyString(task) || !isNonEmptyString(prompt)) return fail('invalid');

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      takenAt: null,
      messages: [],
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const out = [];
    for (const r of items.values()) {
      if (r.status === 'waiting') out.push(snapshot(r));
    }
    return out;
  }

  function take(id, worker) {
    sweep();
    if (!isNonEmptyString(worker)) return fail('invalid');
    const r = items.get(id);
    if (!r) return fail('not_found');
    if (paused) return fail('paused');
    if (r.status !== 'waiting') return fail(r.status);

    r.status = 'taken';
    r.worker = worker;
    r.takenAt = now();
    leased.add(id);
    return { ok: true, item: snapshot(r) };
  }

  function report(id, worker, opts) {
    sweep();
    if (!isNonEmptyString(worker)) return fail('invalid');
    const r = items.get(id);
    if (!r) return fail('not_found');

    const { text, outcome, key } = opts ?? {};
    if (typeof text !== 'string') return fail('invalid');
    if (outcome != null && outcome !== 'done' && outcome !== 'failed') return fail('invalid');
    if (key !== undefined && typeof key !== 'string') return fail('invalid');

    // A retry of an already-recorded report is acknowledged, not duplicated.
    if (key !== undefined && r.keys.has(key) && r.worker === worker) {
      return { ok: true };
    }

    if (r.status !== 'taken') {
      return fail(r.status === 'waiting' ? 'not_taken' : r.status);
    }
    if (r.worker !== worker) return fail('wrong_worker');

    const at = now();
    r.messages.push({ text, at });
    if (key !== undefined) r.keys.add(key);

    if (outcome != null) {
      r.status = outcome;
      leased.delete(id);
    } else {
      r.takenAt = at; // progress renews the lease
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = items.get(id);
    if (!r) return fail('not_found');
    if (r.status === 'cancelled') return { ok: true };
    if (r.status === 'waiting' || r.status === 'taken') {
      r.status = 'cancelled';
      leased.delete(id);
      return { ok: true };
    }
    return fail(r.status);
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
    sweep();
    const r = items.get(id);
    return r ? snapshot(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```