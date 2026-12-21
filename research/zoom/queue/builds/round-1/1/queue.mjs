import { randomUUID } from "node:crypto";

// A taken item expires after this long without a report from its worker.
// Any report restarts the clock. Waiting items never expire.
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  // Map order is insertion order, so iterating gives oldest first.
  const records = new Map();
  let paused = false;

  // Callers get copies, so they cannot alter the queue's state.
  function snapshot(record) {
    const { id, task, prompt, status, worker, messages } = record;
    return {
      id,
      task,
      prompt,
      status,
      worker,
      messages: messages.map((message) => ({ ...message })),
    };
  }

  // Expiry is applied on access, so no timer is needed.
  function find(id, at) {
    const record = records.get(id);
    if (!record) return null;
    if (record.status === "taken" && at - record.lastHeardAt >= SILENCE_LIMIT_MS) {
      record.status = "expired";
    }
    return record;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids mean a worker left over from before a restart cannot
      // accidentally report on an unrelated new item.
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        lastHeardAt: null,
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    // Lists what can be taken right now, oldest first. Claims nothing.
    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter((record) => record.status === "waiting")
        .map(snapshot);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const at = now();
      const record = find(id, at);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      record.lastHeardAt = at;
      return { ok: true, item: snapshot(record) };
    },

    // Works while paused, so running workers can finish and be recorded.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed" when given');
      }
      if (key !== undefined && !isFilled(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const at = now();
      const record = find(id, at);
      if (!record) return refuse("not found");
      if (record.status === "waiting") return refuse("item has not been taken");
      if (record.worker === null || record.worker !== worker) {
        // A cancelled item may never have had a worker.
        return refuse("item is not held by this worker");
      }

      // Checked before status, so retrying a final report whose response was
      // lost succeeds rather than being told the item is already done.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        if (earlier.text !== text || earlier.outcome !== outcome) {
          return refuse("key was already used for a different report");
        }
        if (record.status === "taken") record.lastHeardAt = at;
        return { ok: true };
      }

      // An expired item is never handed to anyone else, so its own worker can
      // still report late: the result is kept, or the item becomes taken again.
      if (record.status !== "taken" && record.status !== "expired") {
        return refuse(`item is ${record.status}`);
      }

      record.messages.push({ text, at });
      record.lastHeardAt = at;
      record.status = outcome ?? "taken";
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      return { ok: true };
    },

    // Cancelling twice is harmless. A worker holding the item finds out when
    // its next report is refused with "item is cancelled".
    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse("not found");
      if (OUTCOMES.has(record.status)) return refuse(`item is ${record.status}`);
      record.status = "cancelled";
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
      const record = find(id, now());
      return record ? snapshot(record) : null;
    },
  };
}
