```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/**
 * An in-memory queue of prompts for coding agents.
 *
 * @param {{ now?: () => number }} [options] now() returns the time in milliseconds.
 */
export function createQueue({ now = Date.now } = {}) {
  // Insertion order is the order items were added, so poll() is oldest first.
  const records = new Map();
  // Task -> the latest record for it, the only one that can be waiting or taken.
  const latestByTask = new Map();
  let paused = false;

  // Expiry is applied when a record is looked at, so no timers are needed.
  function refresh(record) {
    if (
      record.status === "waiting" &&
      now() - record.addedAt >= WAITING_LIFETIME_MS
    ) {
      record.status = "expired";
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot change the queue's own state.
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
    /** Allowed while paused: pausing stops work going out, not coming in. */
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse("blank task");
      if (isBlank(prompt)) return refuse("blank prompt");

      const latest = latestByTask.get(task);
      if (latest) {
        const { status } = refresh(latest);
        if (status === "waiting" || status === "taken") {
          return refuse(`task already has an item ${status}`);
        }
      }

      const record = {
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
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    /** Items that can be taken now, oldest first. Empty while paused. */
    poll() {
      if (paused) return [];
      const items = [];
      for (const record of records.values()) {
        if (refresh(record).status === "waiting") items.push(toItem(record));
      }
      return items;
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("blank worker");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") {
        return refuse(`already ${record.status}`);
      }
      if (paused) return refuse("paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    /**
     * Record a message, an outcome, or both.
     *
     * A key makes a report safe to retry: repeating it with the same content
     * succeeds without recording it twice, and reusing it with different
     * content is refused. Keys are scoped to one worker on one item.
     */
    report(id, worker, { text, outcome, key } = {}) {
      if (isBlank(worker)) return refuse("blank worker");
      const record = find(id);
      if (!record) return refuse("not found");

      if (text != null && typeof text !== "string") {
        return refuse("invalid text");
      }
      if (outcome != null && !OUTCOMES.has(outcome)) {
        return refuse("invalid outcome");
      }
      if (key != null && isBlank(key)) return refuse("invalid key");

      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse("empty report");

      const scopedKey = key == null ? null : JSON.stringify([worker, key]);
      const content = JSON.stringify([hasText ? text : null, outcome ?? null]);

      // Checked before ownership: a retry of a report that was accepted still
      // succeeds if the worker has handed the item back in the meantime.
      if (scopedKey !== null && record.reportsByKey.has(scopedKey)) {
        return record.reportsByKey.get(scopedKey) === content
          ? { ok: true }
          : refuse("key already used with different content");
      }

      if (record.worker !== worker) return refuse("not held by this worker");

      if (hasText) record.messages.push({ text, at: now() });
      // Only a taken item can be given an outcome, so the first one stands.
      if (outcome != null && record.status === "taken") {
        record.status = outcome;
      }
      if (scopedKey !== null) record.reportsByKey.set(scopedKey, content);
      return { ok: true };
    },

    /**
     * Hand an item back. Its messages are kept. The 24 hours still count from
     * when it was added, so an item older than that expires on release.
     */
    release(id, worker) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "taken") {
        return refuse(`not taken: ${record.status}`);
      }
      if (record.worker !== worker) return refuse("not held by this worker");

      record.status = "waiting";
      record.worker = null;
      return { ok: true };
    },

    /** Only waiting items can be cancelled; an expired one stays expired. */
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") {
        return refuse(`already ${record.status}`);
      }

      record.status = "cancelled";
      return { ok: true };
    },

    /** Stop handing out work. Items already taken carry on as normal. */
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

I haven't run this.

**The three you left open**
- **Reports without text:** these are accepted if they carry an outcome, and no message is added. With neither text nor an outcome, the report is refused. Whitespace-only text counts as no text.
- **Reused key:** the same content returns `ok` and records nothing new, so retries are safe. Different content is refused. Keys are separate for each worker and item.
- **Cancelling an expired item:** this is refused with `"already expired"`, and the item stays expired in the record.

**Other choices**
- **Pausing:** `poll()` returns an empty array and `take` is refused. Adding, reporting, releasing and cancelling still work, and waiting items keep ageing.
- **Late outcomes:** a second outcome on a finished item returns `ok` and any text is kept, but the status doesn't change.
- **After a release:** the former worker can't send new reports unless it takes the item again. Existing messages stay on the item.
- **Blank names:** a blank `task` or `worker` is refused, as well as a blank prompt.

**Check this one:** I took "24 hours after it was added" literally, so an item handed back after that point expires immediately and must be added again. If you'd rather it got a fresh 24 hours, add `record.addedAt = now()` in `release`.