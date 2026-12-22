```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back.
//
// Design choices beyond the spec:
// - Waiting items expire after `waitTtlMs` without being taken.
// - Taken items expire after `leaseMs` without a finishing report, so a
//   crashed worker does not hold work forever.
// - While paused, poll() returns [] and take() refuses. Reports for work
//   already in flight are still accepted, and add() still queues.
// - A report may carry an optional `key`. Repeating a key for the same item
//   is a no-op that returns ok, which makes retried reports safe.
// - Returned items are copies, so callers cannot mutate queue state.

const DEFAULT_WAIT_TTL_MS = 60 * 60 * 1000;  // 1 hour
const DEFAULT_LEASE_MS = 15 * 60 * 1000;     // 15 minutes

const TERMINAL = new Set(["done", "failed", "cancelled", "expired"]);

const isNonEmptyString = (value) =>
  typeof value === "string" && value.trim().length > 0;

const fail = (reason) => ({ ok: false, reason });

export function createQueue({
  now,
  waitTtlMs = DEFAULT_WAIT_TTL_MS,
  leaseMs = DEFAULT_LEASE_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue: `now` must be a function");
  }

  // Internal records, keyed by id. Map preserves insertion order (FIFO).
  const records = new Map();
  let nextId = 1;
  let paused = false;

  // Expire stale items. Called at the start of every method.
  function sweep(t) {
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.createdAt >= waitTtlMs) {
        r.status = "expired";
      } else if (r.status === "taken" && t - r.takenAt >= leaseMs) {
        r.status = "expired";
      }
    }
  }

  // Read the clock once per call, sweep, and return the time used.
  function tick() {
    const t = now();
    sweep(t);
    return t;
  }

  // Public copy of an internal record.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    tick();
    if (typeof task !== "string") return fail("task must be a string");
    if (!isNonEmptyString(prompt)) return fail("prompt must be a non-empty string");

    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      createdAt: now(),
      takenAt: null,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    tick();
    if (paused) return [];
    const waiting = [];
    for (const r of records.values()) {
      if (r.status === "waiting") waiting.push(view(r));
    }
    return waiting;
  }

  function take(id, worker) {
    const t = tick();
    const r = records.get(id);
    if (!r) return fail("not found");
    if (!isNonEmptyString(worker)) return fail("worker must be a non-empty string");
    if (paused) return fail("paused");
    if (r.status !== "waiting") return fail(`not waiting (status: ${r.status})`);

    r.status = "taken";
    r.worker = worker;
    r.takenAt = t;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    const t = tick();
    const r = records.get(id);
    if (!r) return fail("not found");
    if (key !== undefined && !isNonEmptyString(key)) {
      return fail("key must be a non-empty string");
    }

    // A repeated keyed report is an idempotent success for the same worker.
    if (key !== undefined && r.keys.has(key)) {
      return r.worker === worker ? { ok: true } : fail("not held by this worker");
    }

    if (typeof text !== "string") return fail("text must be a string");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return fail('outcome must be absent, "done" or "failed"');
    }
    if (r.status !== "taken") return fail(`not taken (status: ${r.status})`);
    if (r.worker !== worker) return fail("not held by this worker");

    r.messages.push({ text, at: t });
    if (key !== undefined) r.keys.add(key);
    if (outcome !== undefined) r.status = outcome;
    return { ok: true };
  }

  function cancel(id) {
    tick();
    const r = records.get(id);
    if (!r) return fail("not found");
    if (TERMINAL.has(r.status)) return fail(`already ${r.status}`);

    r.status = "cancelled";
    return { ok: true };
  }

  function pause() {
    tick();
    paused = true;
    return { ok: true };
  }

  function resume() {
    tick();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    tick();
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```