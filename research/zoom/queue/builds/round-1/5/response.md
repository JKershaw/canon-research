```js
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * An in-memory queue of prompts for coding agents.
 *
 * Lifecycle:
 *   waiting -> taken -> done | failed
 *   waiting | taken -> cancelled
 *   waiting -> expired    (not taken within maxWaitMs, excluding paused time)
 *
 * Taken items never expire: silence can't distinguish a slow worker from a
 * dead one, and handing the prompt out again could run it twice. Use cancel()
 * to close an item whose worker is gone.
 */
export function createQueue({ now = Date.now, maxWaitMs = DAY_MS } = {}) {
  // Map preserves insertion order, so iteration is oldest first.
  const records = new Map();

  let pausedAt = null;
  let pausedTotal = 0;

  // A clock that stops while the queue is paused, so that a long pause
  // doesn't expire everything that was waiting.
  const activeTime = () => (pausedAt ?? now()) - pausedTotal;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (
      record.status === "waiting" &&
      activeTime() - record.addedAt >= maxWaitMs
    ) {
      record.status = "expired";
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they can't alter the queue's own state.
  const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add({ task, prompt } = {}) {
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids, so an id kept from before a restart can't match a new item.
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: activeTime(),
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    /** Items available to take, oldest first. Does not claim them. */
    poll() {
      if (pausedAt !== null) return [];
      return [...records.values()]
        .filter((record) => refresh(record).status === "waiting")
        .map(snapshot);
    },

    /** Claim an item. Success means this call, and no other, claimed it. */
    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (pausedAt !== null) return refuse("paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    /**
     * Record a message from the worker holding the item, and optionally finish
     * it. Repeating a report with the same key succeeds without recording it
     * twice, even if the first one finished the item.
     */
    report(id, worker, { text, outcome, key } = {}) {
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) {
        return refuse(
          record.status === "waiting" ? "not taken" : `already ${record.status}`,
        );
      }
      if (record.worker !== worker) return refuse("taken by another worker");

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      if (record.status !== "taken") return refuse(`already ${record.status}`);

      record.messages.push({ text, at: now() });
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      if (outcome !== undefined) record.status = outcome;
      return { ok: true };
    },

    /**
     * Cancel a waiting or taken item. The queue can't interrupt a worker; it
     * finds out when its next report is refused with "already cancelled".
     */
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "cancelled") return { ok: true };
      if (record.status !== "waiting" && record.status !== "taken") {
        return refuse(`already ${record.status}`);
      }
      record.status = "cancelled";
      return { ok: true };
    },

    /** Stop handing out items. Adding, reporting and cancelling still work. */
    pause() {
      if (pausedAt === null) pausedAt = now();
      return { ok: true };
    },

    resume() {
      if (pausedAt !== null) {
        pausedTotal += now() - pausedAt;
        pausedAt = null;
      }
      return { ok: true };
    },

    get(id) {
      const record = find(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** a waiting item expires after 24 hours, not counting paused time. You can change this with an extra `maxWaitMs` option, and `Infinity` turns it off. Taken items never expire, so an item whose worker crashed stays `"taken"` until you cancel it.
- **Pause:** `poll()` returns an empty array and `take()` is refused. Workers that already hold items can still report, and you can still add and cancel.
- **Taking:** only one `take` can succeed per item. A second attempt is refused even from the same worker, so two processes sharing a name can't both run the prompt.
- **Reporting:** only the worker holding the item can report on it. Once an item is finished or cancelled, new reports are refused and their text is not stored.
- **Report keys:** keys apply per item. Repeating an identical report with the same key returns `ok` without adding a duplicate. Reusing a key with different content is refused.
- **Cancelling:** cancelling twice is fine, but cancelling a done, failed or expired item is refused.
- **Same `task`:** `task` is treated as a label only, so two items with the same `task` can be taken at the same time. If it stands for something like a shared branch, you may want to allow only one at a time.

Finished items are kept for as long as the queue exists, so a long-running process will need some way to clear old ones.