import { randomUUID } from "node:crypto";

// A taken item reads as "expired" once its worker has been silent this long.
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory queue of prompts for coding agents.
 *
 * - Waiting items are held indefinitely, and polled oldest first.
 * - An item is handed out once. If its worker goes silent it expires rather
 *   than returning to the queue, since a second agent could repeat work that is
 *   half done. Add the prompt again to retry it.
 * - Expiry is not final: a late report from the same worker is still accepted.
 * - Pausing stops items being handed out. Adding, reporting and cancelling
 *   carry on as normal.
 * - Returned items are copies, so changing one does not affect the queue.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  let paused = false;

  // Expiry is derived when read, so no timer is needed.
  function statusOf(record) {
    const silent =
      record.status === "taken" && now() - record.lastSeen >= SILENCE_LIMIT_MS;
    return silent ? "expired" : record.status;
  }

  function toItem(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: statusOf(record),
      worker: record.worker,
      messages: record.messages.map((message) => ({ ...message })),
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
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        lastSeen: null,
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    /** Items available to take now. Does not claim them. */
    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter((record) => record.status === "waiting")
        .map(toItem);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = records.get(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${statusOf(record)}`);
      }
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      record.lastSeen = now();
      return { ok: true, item: toItem(record) };
    },

    /**
     * Record a message, and finish the item if an outcome is given.
     * Resending a report with the same key succeeds without recording it twice,
     * even if the item has since finished.
     */
    report(id, worker, details) {
      const { text, outcome: givenOutcome, key: givenKey } = details ?? {};
      const outcome = givenOutcome ?? null;
      const key = givenKey ?? null;

      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed" when given');
      }
      if (key !== null && !isFilled(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const record = records.get(id);
      if (!record) return refuse("not found");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) return refuse("item belongs to another worker");

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key was already used for a different report");
      }

      // An expired item is still stored as "taken", so late reports get through.
      if (record.status !== "taken") return refuse(`item is ${record.status}`);

      const at = now();
      record.messages.push({ text, at });
      record.lastSeen = at;
      if (key !== null) record.reportsByKey.set(key, { text, outcome });
      if (outcome !== null) record.status = outcome;
      return { ok: true };
    },

    /**
     * Cancel an unfinished item. If a worker holds it, that worker finds out
     * when its next report is refused.
     */
    cancel(id) {
      const record = records.get(id);
      if (!record) return refuse("not found");
      if (record.status === "done" || record.status === "failed") {
        return refuse(`item is ${record.status}`);
      }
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
      const record = records.get(id);
      return record ? toItem(record) : null;
    },
  };
}
