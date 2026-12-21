```js
import { randomUUID } from "node:crypto";

/** A prompt nobody has taken after this long is considered stale. */
const WAITING_TTL_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory queue of prompts for coding agents.
 *
 * waiting -> taken -> done | failed
 * waiting -> expired
 * waiting | taken -> cancelled
 *
 * Each prompt is handed out at most once. A taken item is never requeued
 * automatically, because its worker may already have changed things.
 */
export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  const records = new Map(); // id -> record
  const waiting = new Set(); // waiting records, oldest first
  let paused = false;

  // Callers get copies, so they cannot alter the queue's own state.
  const toItem = (record) => ({
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map((message) => ({ ...message })),
  });

  function setStatus(record, status) {
    record.status = status;
    if (status !== "waiting") waiting.delete(record);
  }

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  function expireIfStale(record) {
    if (
      record.status === "waiting" &&
      now() - record.addedAt >= WAITING_TTL_MS
    ) {
      setStatus(record, "expired");
    }
  }

  function find(id) {
    const record = records.get(id);
    if (!record) return null;
    expireIfStale(record);
    return record;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      const record = {
        // Random ids stay unique across restarts, so a late report meant for
        // an earlier process cannot land on an unrelated item.
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reportsByKey: new Map(),
      };
      records.set(record.id, record);
      waiting.add(record);
      return { ok: true, id: record.id };
    },

    /** Items available to take, oldest first. Does not claim them. */
    poll() {
      if (paused) return [];
      for (const record of waiting) expireIfStale(record);
      return Array.from(waiting, toItem);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (paused) return refuse("paused");

      record.worker = worker;
      setStatus(record, "taken");
      return { ok: true, item: toItem(record) };
    },

    /**
     * Record a message from the worker holding the item, optionally finishing
     * it. Repeating a report with the same key succeeds without recording it
     * twice, even if the original report finished the item.
     */
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (outcome === undefined && !isFilled(text)) {
        return refuse("text is empty");
      }
      if (key !== undefined && !isFilled(key)) {
        return refuse("key must be a non-empty string");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) {
        return refuse(
          record.status === "waiting" ? "not taken" : `already ${record.status}`,
        );
      }
      if (record.worker !== worker) return refuse("held by another worker");

      // Checked before status, so a retried final report still succeeds.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      if (record.status !== "taken") return refuse(`already ${record.status}`);

      record.messages.push({ text, at: now() });
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      if (outcome !== undefined) setStatus(record, outcome);
      return { ok: true };
    },

    /**
     * Cancel a waiting or taken item. A worker already running it finds out
     * when its next report is refused with "already cancelled".
     */
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting" && record.status !== "taken") {
        return refuse(`already ${record.status}`);
      }
      setStatus(record, "cancelled");
      return { ok: true };
    },

    /** Stop handing out work. Adding, reporting and cancelling still work. */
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
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** a prompt that nobody takes within 24 hours becomes `"expired"`, and time spent paused counts. The limit is the `WAITING_TTL_MS` constant.
- **Silent workers:** a taken item stays `"taken"` until its worker reports an outcome or you cancel it. Requeuing it automatically could run the same prompt twice against a half-changed codebase. The downside is that a crashed worker's item needs someone to cancel it and add it again.
- **Pause:** `poll()` returns an empty array and `take()` is refused. Workers already running can still report.
- **Report keys:** `key` makes retries safe. Repeating the same report succeeds without adding a second message, while reusing a key for different content is refused. Keys are scoped to one item.
- **Cancelling taken work:** this is allowed. The worker's later reports are refused with `"already cancelled"`, and their text is not saved.
- **Same task:** `task` is only a label, so two items with the same task can be taken at the same time.
- **Memory:** finished items are kept for the life of the process so the record stays complete. A very long-running process would need some form of pruning.