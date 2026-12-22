```javascript
// Work queue: holds prompts for coding agents in memory until a worker takes
// them, and records what each worker reported back.
//
// Behaviour choices (the spec left these open):
// - Ids are integers assigned in insertion order. poll() and take() are FIFO.
// - A waiting prompt that no worker takes within waitTtlMs becomes "expired".
// - A taken prompt whose worker stays silent for leaseMs goes back to
//   "waiting" with its worker cleared, so another worker can pick it up.
// - Any report without an outcome is a heartbeat: it appends a message and
//   renews the lease. A worker that lost its lease cannot report anymore.
// - report() accepts an optional key for idempotency. Replaying an accepted
//   report with the same key from the same worker returns ok without adding
//   a duplicate message.
// - pause() stops poll() from returning anything and stops take() from
//   succeeding. add(), report() and cancel() keep working while paused.
// - cancel() works on waiting and taken prompts.
// - Methods return copies of items, so callers cannot mutate queue state.

const DEFAULT_WAIT_TTL_MS = 24 * 60 * 60 * 1000; // 1 day
const DEFAULT_LEASE_MS = 10 * 60 * 1000; // 10 minutes

const isNonEmptyString = (v) => typeof v === "string" && v.length > 0;

export function createQueue({
  now,
  waitTtlMs = DEFAULT_WAIT_TTL_MS,
  leaseMs = DEFAULT_LEASE_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // id -> internal record. Map keeps insertion order, which gives FIFO.
  const records = new Map();
  let nextId = 1;
  let paused = false;

  // Applies time-based transitions. Runs at the start of every method.
  function sweep(t) {
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.queuedAt >= waitTtlMs) {
        r.status = "expired";
      } else if (r.status === "taken" && t - r.leasedAt >= leaseMs) {
        // The worker went quiet. Hand the prompt back to the queue.
        r.status = "waiting";
        r.worker = null;
        r.leasedAt = null;
        r.queuedAt = t;
      }
    }
  }

  // Public copy of a record. Internal bookkeeping fields are not exposed.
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

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") {
        return { ok: false, reason: "task must be a string" };
      }
      if (!isNonEmptyString(prompt)) {
        return { ok: false, reason: "prompt must be a non-empty string" };
      }
      const id = nextId++;
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        queuedAt: t,
        leasedAt: null,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      const waiting = [];
      for (const r of records.values()) {
        if (r.status === "waiting") waiting.push(view(r));
      }
      return waiting;
    },

    take(id, worker) {
      const t = now();
      sweep(t);
      const r = records.get(id);
      if (!r) return { ok: false, reason: "not found" };
      if (!isNonEmptyString(worker)) {
        return { ok: false, reason: "worker must be a non-empty string" };
      }
      if (paused) return { ok: false, reason: "paused" };
      if (r.status !== "waiting") return { ok: false, reason: "not waiting" };

      r.status = "taken";
      r.worker = worker;
      r.leasedAt = t;
      return { ok: true, item: view(r) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);
      const r = records.get(id);
      if (!r) return { ok: false, reason: "not found" };
      if (!isNonEmptyString(worker)) {
        return { ok: false, reason: "worker must be a non-empty string" };
      }

      const { text, outcome, key } = opts ?? {};
      if (typeof text !== "string") {
        return { ok: false, reason: "text must be a string" };
      }
      const finalOutcome = outcome ?? null;
      if (finalOutcome !== null && finalOutcome !== "done" && finalOutcome !== "failed") {
        return { ok: false, reason: "outcome must be done or failed" };
      }
      if (key !== undefined && typeof key !== "string") {
        return { ok: false, reason: "key must be a string" };
      }

      // Replay of a report already accepted from this worker: succeed quietly.
      if (key !== undefined && r.keys.has(key) && r.worker === worker) {
        return { ok: true };
      }
      if (r.status !== "taken") return { ok: false, reason: "not taken" };
      if (r.worker !== worker) return { ok: false, reason: "wrong worker" };

      r.messages.push({ text, at: t });
      if (key !== undefined) r.keys.add(key);

      if (finalOutcome !== null) {
        r.status = finalOutcome;
      } else {
        r.leasedAt = t; // heartbeat: progress renews the lease
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const r = records.get(id);
      if (!r) return { ok: false, reason: "not found" };
      if (r.status !== "waiting" && r.status !== "taken") {
        return { ok: false, reason: "not active" };
      }
      r.status = "cancelled";
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep(now());
      const r = records.get(id);
      return r ? view(r) : null;
    },
  };
}
```