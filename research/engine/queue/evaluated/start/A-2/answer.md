```js
import { randomUUID } from "node:crypto";

// A taken item whose worker has been silent this long reads as "expired".
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory queue of prompts for coding agents.
 *
 * - Waiting items are held, oldest first, until taken or cancelled. They do
 *   not expire.
 * - An expired item is never offered to another worker, because the first one
 *   may have left work half done. Add it again to retry it. If the original
 *   worker was only slow, its next report is accepted and revives the item.
 * - Pausing stops items being handed out. Adding, reporting and cancelling
 *   still work, so work already in progress can finish.
 * - Returned items are copies. Changing them does not affect the queue.
 */
export function createQueue({ now }) {
  // Insertion order is queue order.
  const records = new Map();
  let paused = false;

  // "expired" is derived rather than stored, so it needs no timer, and any
  // contact from the worker clears it by updating lastSeen.
  function statusOf(record, time) {
    const silent =
      record.status === "taken" && time - record.lastSeen >= SILENCE_LIMIT_MS;
    return silent ? "expired" : record.status;
  }

  function view(record, time) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: statusOf(record, time),
      worker: record.worker,
      messages: record.messages.map((message) => ({ ...message })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids, so a worker that outlives a restart of this process cannot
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

    // Lists what can be taken now. Polling does not claim anything.
    poll() {
      if (paused) return [];
      const time = now();
      return [...records.values()]
        .filter((record) => record.status === "waiting")
        .map((record) => view(record, time));
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = records.get(id);
      if (!record) return refuse("not found");

      // A repeated take by the holder succeeds, even while paused, so a worker
      // that lost the first response can recover the item.
      const alreadyHeld = record.status === "taken" && record.worker === worker;
      if (!alreadyHeld) {
        if (record.status !== "waiting") {
          return refuse(`already ${statusOf(record, now())}`);
        }
        if (paused) return refuse("queue is paused");
      }

      const time = now();
      record.status = "taken";
      record.worker = worker;
      record.lastSeen = time;
      return { ok: true, item: view(record, time) };
    },

    report(id, worker, input) {
      const { text, outcome: givenOutcome, key: givenKey } = input ?? {};
      const outcome = givenOutcome ?? null;
      const key = givenKey ?? null;

      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed" when given');
      }
      if (key !== null && !isFilled(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const record = records.get(id);
      if (!record) return refuse("not found");
      if (record.worker === null) {
        return refuse(
          record.status === "cancelled" ? "already cancelled" : "not taken",
        );
      }
      if (record.worker !== worker) return refuse("held by another worker");

      // Checked before status, so retrying a final report whose response was
      // lost still succeeds.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      // This is also how a worker learns that its item was cancelled.
      if (record.status !== "taken") return refuse(`already ${record.status}`);

      const time = now();
      record.messages.push({ text, at: time });
      record.lastSeen = time;
      if (outcome !== null) record.status = outcome;
      if (key !== null) record.reportsByKey.set(key, { text, outcome });
      return { ok: true };
    },

    // Works on anything unfinished, including taken and expired items.
    // Cancelling twice is harmless.
    cancel(id) {
      const record = records.get(id);
      if (!record) return refuse("not found");
      if (OUTCOMES.has(record.status)) return refuse(`already ${record.status}`);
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
      return record ? view(record, now()) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** A taken item becomes `"expired"` after an hour without contact from its worker. Waiting items never expire. Raise `SILENCE_LIMIT_MS` if your agents often work quietly for longer than that.
- **After expiry:** Nobody else can take the item, since the first worker may have left changes half made. If that worker was only slow, its late report still counts. To retry the work, add it again.
- **Pause:** `poll()` returns nothing and new takes are refused. Adding, reporting and cancelling carry on as normal.
- **Cancelling taken work:** This is allowed. The worker finds out when its next report is refused with `"already cancelled"`, and the text of that report is not saved.
- **Report keys:** Repeating a report with the same key succeeds without recording it twice, even after the item is finished. Reusing a key with different text or a different outcome is refused, so a real result isn't silently dropped.
- **Repeated takes:** If a worker takes an item it already holds, it gets the item again. This covers a lost response.

Finished items stay in memory for the life of the process, so a long-running service will eventually need a way to clear old ones.