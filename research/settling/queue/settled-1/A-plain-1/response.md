```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/**
 * An in-memory queue of prompts for coding agents.
 *
 * Choices made where the definition is open:
 * - Pausing stops work being handed out: poll() is empty and take() refuses.
 *   Adding, reporting and cancelling still work, and waiting items still age.
 * - A report needs text or an outcome. An outcome alone adds no message.
 * - Repeating a key with the same content succeeds without recording it twice.
 *   Reusing it with different content is refused. Keys are scoped to an item.
 * - Cancelling an expired item is refused, so the record still says it expired.
 */
export function createQueue({ now }) {
  const items = new Map(); // id -> record, kept for good
  const active = new Map(); // task -> its waiting or taken record, oldest first
  let paused = false;

  function close(record, status) {
    record.status = status;
    active.delete(record.task);
  }

  // Expiry is applied when a record is looked at, so no timers are needed.
  // Once applied it is permanent, even if the clock later moves backwards.
  function expireIfDue(record, time) {
    if (
      record.status === "waiting" &&
      time - record.addedAt >= WAITING_LIFETIME_MS
    ) {
      close(record, "expired");
    }
  }

  function find(id) {
    const record = items.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  // Callers get copies, so they cannot alter the queue's own records.
  function snapshot({ id, task, prompt, status, worker, messages }) {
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
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse("task is blank");
      if (isBlank(prompt)) return refuse("prompt is blank");

      const time = now();
      const current = active.get(task);
      if (current) expireIfDue(current, time);
      if (active.has(task)) {
        return refuse(`task already has a ${current.status} item`);
      }

      // Random ids mean a worker left over from before a restart cannot
      // report on an unrelated new item.
      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        reportsByKey: new Map(),
      };
      items.set(record.id, record);
      active.set(task, record);
      return { ok: true, id: record.id };
    },

    /** Items that can be taken right now, oldest first. */
    poll() {
      if (paused) return [];
      const time = now();
      const available = [];
      for (const record of active.values()) {
        expireIfDue(record, time);
        if (record.status === "waiting") available.push(snapshot(record));
      }
      return available;
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker is blank");
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is already ${record.status}`);
      }
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, report) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.worker === null) return refuse("item was never taken");
      if (record.worker !== worker) {
        return refuse("item belongs to another worker");
      }

      const { text, outcome, key } = report ?? {};
      const hasOutcome = outcome != null;
      const hasKey = key != null;
      if (text != null && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (hasKey && isBlank(key)) {
        return refuse("key must be a non-blank string");
      }
      const hasText = !isBlank(text);
      if (!hasText && !hasOutcome) {
        return refuse("report has no text or outcome");
      }

      if (hasKey) {
        const content = {
          text: hasText ? text : null,
          outcome: hasOutcome ? outcome : null,
        };
        const earlier = record.reportsByKey.get(key);
        if (earlier) {
          const same =
            earlier.text === content.text &&
            earlier.outcome === content.outcome;
          return same
            ? { ok: true }
            : refuse("key was already used with different content");
        }
        record.reportsByKey.set(key, content);
      }

      if (hasText) record.messages.push({ text, at: now() });
      // Only a taken item can be finished, so the first outcome stands.
      if (hasOutcome && record.status === "taken") close(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is already ${record.status}`);
      }
      close(record, "cancelled");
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
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this code.

**The three points you left open**
- **Reports without text:** these are accepted if they carry an outcome, and no empty message is added. A report with neither text nor an outcome is refused.
- **A key used again with different content:** this is refused, so a client bug doesn't silently lose a report. The same key with the same content returns `{ ok: true }` and records nothing new, which makes retries safe. Keys apply per item.
- **Cancelling an expired item:** this is refused, and the item stays `"expired"`.

**Other choices**
- **Pausing:** `poll()` returns nothing and `take()` is refused, so a worker that polled before the pause can't start afterwards. Adding, reporting and cancelling still work. The 24-hour clock keeps running, so a long pause can expire waiting items.
- **Later outcomes:** a second, different outcome returns `{ ok: true }` and any text is kept, but the status doesn't change. Workers can call `get(id)` to see which outcome stood.
- **Expiry:** an item expires at exactly 24 hours, which frees its task for a new item.
- **Blank names:** a blank `task` or `worker` is refused, as well as a blank prompt.

**Things to know before using it**
- **Stuck tasks:** because taken items never expire or get cancelled, a worker that disappears blocks its task until someone reports an outcome under that worker's name.
- **Memory:** finished items are kept so they can still be read, so memory use grows for as long as the process runs.