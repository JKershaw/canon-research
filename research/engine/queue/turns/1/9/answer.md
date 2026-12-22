```javascript
import { randomUUID } from "node:crypto";

const OUTCOMES = new Set(["done", "failed"]);
const DEFAULT_LEASE_MS = 10 * 60 * 1000; // a taken item must be reported on within this window
const DEFAULT_MAX_WAIT_MS = 24 * 60 * 60 * 1000; // a waiting item expires after this long

const refuse = (reason) => ({ ok: false, reason });
const isNonEmptyString = (v) => typeof v === "string" && v.length > 0;

export function createQueue({
  now,
  leaseMs = DEFAULT_LEASE_MS,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue: `now` must be a function");
  }

  // id -> internal record. Map preserves insertion order, which poll() relies on.
  const records = new Map();
  let paused = false;

  // Returns a detached copy so callers cannot mutate queue state.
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

  // Expires stale items. Runs at the start of every method so time-based
  // state is always current without needing timers.
  function tick() {
    const t = now();
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.createdAt >= maxWaitMs) {
        r.status = "expired";
      } else if (r.status === "taken" && t - r.touchedAt >= leaseMs) {
        r.status = "expired";
      }
    }
    return t;
  }

  return {
    add({ task, prompt } = {}) {
      tick();
      if (typeof task !== "string" || typeof prompt !== "string") {
        return refuse("task and prompt must be strings");
      }
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        createdAt: now(),
        touchedAt: null,
      });
      return { ok: true, id };
    },

    poll() {
      tick();
      if (paused) return [];
      const out = [];
      for (const r of records.values()) {
        if (r.status === "waiting") out.push(snapshot(r));
      }
      return out;
    },

    take(id, worker) {
      const t = tick();
      if (paused) return refuse("paused");
      if (!isNonEmptyString(worker)) return refuse("worker must be a non-empty string");
      const r = records.get(id);
      if (!r) return refuse("not found");
      if (r.status !== "waiting") return refuse(`not waiting (status: ${r.status})`);
      r.status = "taken";
      r.worker = worker;
      r.touchedAt = t;
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const t = tick();
      if (!isNonEmptyString(worker)) return refuse("worker must be a non-empty string");
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be absent, "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string");
      }
      const r = records.get(id);
      if (!r) return refuse("not found");
      if (r.status !== "taken") return refuse(`not taken (status: ${r.status})`);
      if (r.worker !== worker) return refuse("item is held by another worker");

      // A repeated key is a retry of an earlier report: acknowledge it without
      // recording a duplicate message.
      if (key !== undefined) {
        if (r.keys.has(key)) return { ok: true };
        r.keys.add(key);
      }

      r.messages.push({ text, at: t });
      r.touchedAt = t;
      if (outcome !== undefined) r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      tick();
      const r = records.get(id);
      if (!r) return refuse("not found");
      if (r.status !== "waiting" && r.status !== "taken") {
        return refuse(`already finished (status: ${r.status})`);
      }
      r.status = "cancelled";
      return { ok: true };
    },

    pause() {
      tick();
      paused = true;
      return { ok: true };
    },

    resume() {
      tick();
      paused = false;
      return { ok: true };
    },

    get(id) {
      tick();
      const r = records.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```