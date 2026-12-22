import { randomUUID } from "node:crypto";

/** How long a taken item may go without a report before it counts as expired. */
export const DEFAULT_SILENCE_MS = 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory queue of prompts for coding agents.
 *
 * - Waiting items never expire: they are held until taken or cancelled.
 * - A taken item expires when its worker is silent for `silenceMs`. It is not
 *   handed to anyone else, because the first worker may have left partial
 *   changes behind or may still be running. Add it again to retry it.
 * - Expiry is only a presumption, so a late report from the same worker is
 *   accepted and moves the item back to "taken", or on to "done" or "failed".
 * - Pausing stops new work being handed out. Adding, reporting and cancelling
 *   still work.
 * - Returned items are copies; changing them does not affect the queue.
 */
export function createQueue({ now = Date.now, silenceMs = DEFAULT_SILENCE_MS } = {}) {
  const records = new Map(); // id -> record, for every item ever added
  const waiting = new Map(); // id -> record, waiting items only, oldest first
  let paused = false;

  // Expiry is applied whenever a record is looked up, so no timer is needed.
  function find(id) {
    const record = records.get(id);
    if (
      record !== undefined &&
      record.status === "taken" &&
      now() - record.lastSeen >= silenceMs
    ) {
      record.status = "expired";
    }
    return record;
  }

  function toItem({ id, task, prompt, status, worker, messages }) {
    return {
      id,
      task,
      prompt,
      status,
      worker,
      messages: messages.map((message) => ({ ...message })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids mean a worker left over from before a restart cannot
      // report against an unrelated new item.
      const id = randomUUID();
      const record = {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        lastSeen: null,
        reportsByKey: new Map(),
      };
      records.set(id, record);
      waiting.set(id, record);
      return { ok: true, id };
    },

    /** Items available to take, oldest first. Empty while paused. */
    poll() {
      return paused ? [] : Array.from(waiting.values(), toItem);
    },

    /** Taking an item you already hold succeeds, so a lost reply can be retried. */
    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (record === undefined) return refuse("not found");

      if (record.status === "taken" && record.worker === worker) {
        record.lastSeen = now();
        return { ok: true, item: toItem(record) };
      }
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (paused) return refuse("paused");

      record.status = "taken";
      record.worker = worker;
      record.lastSeen = now();
      waiting.delete(id);
      return { ok: true, item: toItem(record) };
    },

    /**
     * Record progress or a result. `text` may be omitted if there is an outcome.
     * Repeating a report with the same key succeeds without recording it twice.
     * A report on a cancelled item is refused, which tells the worker to stop.
     */
    report(id, worker, input) {
      const { text: rawText, outcome: rawOutcome, key: rawKey } = input ?? {};
      const text = rawText ?? "";
      const outcome = rawOutcome ?? null;
      const key = rawKey ?? null;

      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== null && !isFilled(key)) {
        return refuse("key must be a non-empty string");
      }
      if (outcome === null && !isFilled(text)) {
        return refuse("report needs text or an outcome");
      }

      const record = find(id);
      if (record === undefined) return refuse("not found");
      if (record.status === "waiting") return refuse("not taken");
      if (record.worker !== null && record.worker !== worker) {
        return refuse("taken by another worker");
      }

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier !== undefined) {
        if (earlier.text !== text || earlier.outcome !== outcome) {
          return refuse("key already used for a different report");
        }
        if (record.status === "taken") record.lastSeen = now();
        return { ok: true };
      }

      if (record.status !== "taken" && record.status !== "expired") {
        return refuse(`already ${record.status}`);
      }

      const at = now();
      if (isFilled(text)) record.messages.push({ text, at });
      if (key !== null) record.reportsByKey.set(key, { text, outcome });
      record.lastSeen = at;
      record.status = outcome ?? "taken";
      return { ok: true };
    },

    /** Cancel unfinished work. Cancelling twice is fine. */
    cancel(id) {
      const record = find(id);
      if (record === undefined) return refuse("not found");
      if (OUTCOMES.has(record.status)) return refuse(`already ${record.status}`);

      record.status = "cancelled";
      waiting.delete(id);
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
      const record = find(id);
      return record === undefined ? null : toItem(record);
    },
  };
}
