```javascript
// work-queue.js
// In-memory queue of prompts for coding agents.
//
// Design choices where the spec was open:
// - Each item expires `ttlMs` after it is added, unless it has already
//   reached a terminal status. Expiry is applied lazily on every call.
// - Pausing stops `poll` and `take`. Reports and cancels still go through,
//   so workers can finish what they hold.
// - Only the worker that took an item may report on it.
// - A report may carry an optional `key`. A repeated key for the same item
//   is treated as a retry: it returns ok and is not recorded twice.
// - Returned items are snapshots, so callers cannot mutate queue state.

const DEFAULT_TTL_MS = 60 * 60 * 1000; // one hour
const OUTCOMES = new Set(["done", "failed"]);

export function createQueue({ now, ttlMs = DEFAULT_TTL_MS } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new TypeError("ttlMs must be a positive number");
  }

  const records = new Map(); // id -> internal record, in insertion (oldest-first) order
  let nextId = 1;
  let paused = false;

  // Mark any waiting or taken item whose deadline has passed as expired.
  function sweep() {
    const t = now();
    for (const r of records.values()) {
      if ((r.status === "waiting" || r.status === "taken") && t >= r.deadline) {
        r.status = "expired";
      }
    }
  }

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

  const isWorker = (w) => typeof w === "string" && w.length > 0;

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return { ok: false, reason: "invalid-task" };
      if (typeof prompt !== "string") return { ok: false, reason: "invalid-prompt" };

      const id = nextId++;
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        deadline: now() + ttlMs,
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...records.values()]
        .filter((r) => r.status === "waiting")
        .map(snapshot);
    },

    take(id, worker) {
      sweep();
      if (paused) return { ok: false, reason: "paused" };
      if (!isWorker(worker)) return { ok: false, reason: "invalid-worker" };

      const r = records.get(id);
      if (!r) return { ok: false, reason: "not-found" };
      if (r.status !== "waiting") {
        return { ok: false, reason: r.status === "taken" ? "taken" : r.status };
      }

      r.status = "taken";
      r.worker = worker;
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, options) {
      const { text = "", outcome, key } = options ?? {};

      if (typeof text !== "string") return { ok: false, reason: "invalid-text" };
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return { ok: false, reason: "invalid-outcome" };
      }
      if (key !== undefined && typeof key !== "string") {
        return { ok: false, reason: "invalid-key" };
      }

      sweep();
      const r = records.get(id);
      if (!r) return { ok: false, reason: "not-found" };
      if (!isWorker(worker) || r.worker !== worker) {
        return { ok: false, reason: "not-owner" };
      }

      // A retry of an already-recorded report succeeds without duplicating it.
      if (key !== undefined && r.keys.has(key)) return { ok: true };

      if (r.status !== "taken") return { ok: false, reason: r.status };

      r.messages.push({ text, at: now() });
      if (key !== undefined) r.keys.add(key);
      if (outcome !== undefined) r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const r = records.get(id);
      if (!r) return { ok: false, reason: "not-found" };
      if (r.status !== "waiting" && r.status !== "taken") {
        return { ok: false, reason: r.status };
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
      sweep();
      const r = records.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```