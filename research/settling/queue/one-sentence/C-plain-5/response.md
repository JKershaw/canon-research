```javascript
// work-queue.js
// In-memory queue of prompts for coding agents. All methods are synchronous.
// Methods that can refuse return { ok: false, reason } instead of throwing.

const DEFAULT_LEASE_MS = 30 * 60 * 1000;          // a taken item must be reported on within this window
const DEFAULT_MAX_WAIT_MS = 24 * 60 * 60 * 1000;  // an unclaimed item expires after this long
const FINAL_STATUSES = new Set(["done", "failed", "cancelled", "expired"]);

const isNonEmptyString = (v) => typeof v === "string" && v.trim().length > 0;
const fail = (reason) => ({ ok: false, reason });

export function createQueue({
  now,
  leaseMs = DEFAULT_LEASE_MS,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // Internal records. Map iteration order is creation order, which gives FIFO polling.
  // Terminal records are kept so workers can still get() them. A long-running
  // deployment would need a retention policy to bound memory.
  const items = new Map();
  let seq = 0;
  let paused = false;

  // Read the clock once per call and expire anything whose time has run out.
  function tick() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.createdAt > maxWaitMs) {
        rec.status = "expired";
      } else if (rec.status === "taken" && t - rec.takenAt > leaseMs) {
        rec.status = "expired";
      }
    }
    return t;
  }

  // Copies the record so callers cannot mutate queue state.
  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add({ task, prompt } = {}) {
      if (!isNonEmptyString(task) || !isNonEmptyString(prompt)) {
        return fail("bad_input");
      }
      const t = tick();
      const id = String(++seq);
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        createdAt: t,
        takenAt: null,
      });
      return { ok: true, id };
    },

    poll() {
      tick();
      if (paused) return [];
      const waiting = [];
      for (const rec of items.values()) {
        if (rec.status === "waiting") waiting.push(snapshot(rec));
      }
      return waiting;
    },

    take(id, worker) {
      const t = tick();
      if (!isNonEmptyString(worker)) return fail("bad_input");
      const rec = items.get(id);
      if (!rec) return fail("not_found");
      if (paused) return fail("paused");
      if (rec.status !== "waiting") {
        return fail(rec.status === "taken" ? "already_taken" : "not_waiting");
      }
      rec.status = "taken";
      rec.worker = worker;
      rec.takenAt = t;
      return { ok: true, item: snapshot(rec) };
    },

    // Progress reports (no outcome) keep the lease alive and leave the item taken.
    // A report with an outcome finishes the item.
    // A repeated key from the same worker is acknowledged once and not recorded again.
    report(id, worker, { text, outcome, key } = {}) {
      const t = tick();
      if (!isNonEmptyString(worker) || typeof text !== "string") {
        return fail("bad_input");
      }
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return fail("bad_outcome");
      }
      if (key !== undefined && typeof key !== "string") {
        return fail("bad_input");
      }
      const rec = items.get(id);
      if (!rec) return fail("not_found");
      if (rec.worker !== worker) return fail("not_assigned");

      // Checked before the status test so that a retried final report succeeds.
      if (key !== undefined && rec.keys.has(key)) return { ok: true };

      if (rec.status !== "taken") return fail("not_active");

      rec.messages.push({ text, at: t });
      if (key !== undefined) rec.keys.add(key);
      if (outcome !== undefined) {
        rec.status = outcome;
      } else {
        rec.takenAt = t;
      }
      return { ok: true };
    },

    cancel(id) {
      tick();
      const rec = items.get(id);
      if (!rec) return fail("not_found");
      if (FINAL_STATUSES.has(rec.status)) return fail("already_final");
      rec.status = "cancelled";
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
      tick();
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```