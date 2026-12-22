```javascript
// work-queue.js
//
// In-memory queue of prompts for coding agents, with a record of what each
// worker reported back.
//
// Lifecycle:
//   add -> waiting -> taken -> done | failed
//            |          |
//            |          +-- lease lapses --> expired
//            +-- ttl lapses --> expired
//   cancel (from waiting or taken) --> cancelled
//
// Choices where the spec was open:
//   - Time is read only through now(). Expiry is applied lazily at the start
//     of every method, so there are no timers to leak or forget.
//   - A waiting item expires if no worker takes it within ttlMs.
//   - A taken item holds a lease of leaseMs. Every report renews the lease.
//     If the lease lapses, the worker is presumed gone and the item becomes
//     "expired" rather than being silently re-queued, so an operator sees it.
//   - A report without an outcome is a progress message and the item stays
//     "taken". A report with an outcome finishes the item.
//   - A report may carry an idempotency key. A repeated key is accepted as a
//     no-op, so workers can retry safely after a lost response.
//   - pause() stops take() and poll() from handing out work. add(), report()
//     and cancel() keep working so in-flight work can finish.
//   - add() refuses when maxWaiting items are already waiting (backpressure).
//   - Finished items are pruned after retentionMs so memory stays bounded.
//     After pruning, get(id) returns null and take/report return "not found".
//   - Everything returned is a copy. Callers cannot mutate queue state.

const DEFAULTS = {
  ttlMs: 24 * 60 * 60 * 1000,         // waiting items expire after 24 hours
  leaseMs: 30 * 60 * 1000,            // taken items expire after 30 min of silence
  retentionMs: 7 * 24 * 60 * 60 * 1000, // finished items are kept for 7 days
  maxWaiting: 1000,
};

const OUTCOMES = new Set(["done", "failed"]);

const fail = (reason) => ({ ok: false, reason });
const isNonEmptyString = (v) => typeof v === "string" && v.length > 0;

export function createQueue(options = {}) {
  const {
    now = () => Date.now(),
    ttlMs = DEFAULTS.ttlMs,
    leaseMs = DEFAULTS.leaseMs,
    retentionMs = DEFAULTS.retentionMs,
    maxWaiting = DEFAULTS.maxWaiting,
  } = options;

  if (typeof now !== "function") throw new TypeError("now must be a function");

  // id -> internal record. Map insertion order gives FIFO order.
  const items = new Map();
  let nextId = 1;
  let paused = false;

  // Internal record:
  //   { id, task, prompt, status, worker, messages, keys, deadline, finishedAt }
  // deadline: when a waiting item expires, or when a taken item's lease lapses.
  // finishedAt: set once the item reaches a terminal status.

  function sweep(t) {
    for (const rec of items.values()) {
      if ((rec.status === "waiting" || rec.status === "taken") && t >= rec.deadline) {
        rec.status = "expired";
        rec.finishedAt = t;
      }
    }
    for (const [id, rec] of items) {
      if (rec.finishedAt !== null && t - rec.finishedAt >= retentionMs) {
        items.delete(id);
      }
    }
  }

  function waitingCount() {
    let n = 0;
    for (const rec of items.values()) if (rec.status === "waiting") n++;
    return n;
  }

  function view(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(args) {
    const t = now();
    sweep(t);
    const { task, prompt } = args ?? {};
    if (!isNonEmptyString(task)) return fail("task must be a non-empty string");
    if (!isNonEmptyString(prompt)) return fail("prompt must be a non-empty string");
    if (waitingCount() >= maxWaiting) return fail("queue full");

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Set(),
      deadline: t + ttlMs,
      finishedAt: null,
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    const out = [];
    for (const rec of items.values()) {
      if (rec.status === "waiting") out.push(view(rec));
    }
    return out;
  }

  function take(id, worker) {
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return fail("not found");
    if (!isNonEmptyString(worker)) return fail("worker must be a non-empty string");
    if (paused) return fail("paused");
    if (rec.status !== "waiting") return fail(`not waiting (${rec.status})`);

    rec.status = "taken";
    rec.worker = worker;
    rec.deadline = t + leaseMs;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return fail("not found");

    const { text, outcome, key } = body ?? {};
    if (typeof text !== "string") return fail("text must be a string");
    if (outcome != null && !OUTCOMES.has(outcome)) {
      return fail('outcome must be "done" or "failed"');
    }
    if (key !== undefined && typeof key !== "string") return fail("key must be a string");
    if (rec.worker !== worker) return fail("not the assigned worker");

    // A retried report with a key we already accepted is a success, even if
    // the item has since finished. The worker just never saw the first reply.
    if (key !== undefined && rec.keys.has(key)) return { ok: true };

    if (rec.status !== "taken") return fail(`not in progress (${rec.status})`);

    rec.messages.push({ text, at: t });
    if (key !== undefined) rec.keys.add(key);

    if (outcome != null) {
      rec.status = outcome;
      rec.finishedAt = t;
    } else {
      rec.deadline = t + leaseMs; // progress renews the lease
    }
    return { ok: true };
  }

  function cancel(id) {
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return fail("not found");
    if (rec.status !== "waiting" && rec.status !== "taken") {
      return fail(`already ${rec.status}`);
    }
    rec.status = "cancelled";
    rec.finishedAt = t;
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
    sweep(now());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return Object.freeze({ add, poll, take, report, cancel, pause, resume, get });
}
```