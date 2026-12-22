```javascript
// work-queue.js
// In-memory work queue for coding-agent prompts.
//
// Design choices (where the spec left room):
// - Taken items hold a lease. If a worker goes silent past the lease, the item
//   goes back to "waiting" so another worker can take it. Any later report from
//   the old worker is rejected with "not_owner".
// - Progress reports (no outcome) are messages that renew the lease, so a
//   long-running worker can keep its claim by reporting.
// - Waiting items older than maxAgeMs become "expired". Expiry is terminal.
// - A report may carry an optional `key`. Repeating a key on the same item is a
//   no-op that returns ok, so workers can safely retry reports.
// - Pause stops handing out work (poll returns [], take is refused). It does not
//   stop add, report, or cancel, so in-flight work can still finish.
// - Methods return copies of items, so callers cannot mutate queue state.

const DEFAULT_LEASE_MS = 10 * 60 * 1000;      // 10 minutes
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

const OUTCOMES = new Set(["done", "failed"]);
const FINISHED = new Set(["done", "failed", "cancelled", "expired"]);

const isText = (v) => typeof v === "string" && v.trim() !== "";
const fail = (reason) => ({ ok: false, reason });

export function createQueue({
  now = Date.now,
  leaseMs = DEFAULT_LEASE_MS,
  maxAgeMs = DEFAULT_MAX_AGE_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue: `now` must be a function");
  }

  const items = new Map(); // id -> internal record (insertion order = FIFO)
  let seq = 0;
  let paused = false;

  // Apply time-based transitions. Called at the start of every method.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "taken" && t >= item.leaseUntil) {
        // Worker went silent: release the work back to the shelf.
        item.status = "waiting";
        item.worker = null;
        item.leaseUntil = null;
      }
      if (item.status === "waiting" && t - item.createdAt >= maxAgeMs) {
        item.status = "expired";
      }
    }
  }

  // Public snapshot. Hides internal fields and copies messages.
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
    sweep();
    const { task, prompt } = input ?? {};
    if (!isText(task)) return fail("invalid_task");
    if (!isText(prompt)) return fail("invalid_prompt");

    const id = `w${++seq}`;
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      createdAt: now(),
      leaseUntil: null,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === "waiting") waiting.push(view(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return fail("invalid_worker");
    const item = items.get(id);
    if (!item) return fail("not_found");
    if (paused) return fail("paused");
    if (item.status !== "waiting") return fail("not_waiting");

    item.status = "taken";
    item.worker = worker;
    item.leaseUntil = now() + leaseMs;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not_found");
    if (!isText(worker)) return fail("invalid_worker");
    if (typeof text !== "string") return fail("invalid_text");
    if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("invalid_outcome");
    if (key !== undefined && typeof key !== "string") return fail("invalid_key");

    // Waiting items have worker === null, so this also rejects unclaimed items.
    if (item.worker !== worker) return fail("not_owner");

    // Idempotent retry: this key was already recorded on this item.
    if (key !== undefined && item.keys.has(key)) return { ok: true };

    if (item.status !== "taken") return fail("not_taken");

    const t = now();
    if (key !== undefined) item.keys.add(key);
    item.messages.push({ text, at: t });

    if (outcome !== undefined) {
      item.status = outcome;
      item.leaseUntil = null;
    } else {
      // Progress report: renew the lease.
      item.leaseUntil = t + leaseMs;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not_found");
    if (FINISHED.has(item.status)) return fail("finished");

    item.status = "cancelled";
    item.leaseUntil = null;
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
    sweep();
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```