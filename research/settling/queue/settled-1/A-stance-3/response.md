I haven't run or tested this module.

```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isText = (value) => typeof value === "string" && value.trim() !== "";

/** Copies an item, so callers cannot change the queue's own record. */
const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map(({ text, at }) => ({ text, at })),
});

/**
 * An in-memory queue of prompts for coding agents.
 *
 * @param {{ now?: () => number }} [options] now() gives the time in milliseconds.
 */
export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> item, kept forever as the record
  const active = new Map(); // task -> its waiting or taken item, oldest first
  let paused = false;

  // Expiry is applied when an item is looked at, so no timers are needed.
  function refresh(item) {
    if (item.status === "waiting" && now() - item.addedAt >= EXPIRY_MS) {
      item.status = "expired";
      active.delete(item.task);
    }
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item ? refresh(item) : null;
  }

  return {
    /** Adds a prompt. Allowed while paused. */
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isText(task)) return refuse("task must be a non-blank string");
      if (!isText(prompt)) return refuse("prompt must be a non-blank string");

      const current = active.get(task);
      if (current && refresh(current).status !== "expired") {
        return refuse(`task already has a ${current.status} item: ${current.id}`);
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reports: new Map(), // key -> { text, outcome } of the accepted report
      };
      items.set(item.id, item);
      active.set(task, item);
      return { ok: true, id: item.id };
    },

    /** Lists the items that can be taken now, oldest first. Empty while paused. */
    poll() {
      if (paused) return [];
      return [...active.values()]
        .filter((item) => refresh(item).status === "waiting")
        .map(snapshot);
    },

    /** Gives a waiting item to a worker. Refused while paused. */
    take(id, worker) {
      if (!isText(worker)) return refuse("worker must be a non-blank string");
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.status === "taken") {
        return refuse(
          item.worker === worker ? "already taken by you" : "already taken by another worker",
        );
      }
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
      if (paused) return refuse("queue is paused");

      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    /**
     * Records a message, an outcome, or both, from the worker who took the item.
     * Allowed while paused, so work in progress can finish.
     *
     * Repeating a key with the same content succeeds without recording it again.
     * Repeating a key with different content is refused.
     */
    report(id, worker, input) {
      const { text: rawText, outcome: rawOutcome, key: rawKey } = input ?? {};
      const text = rawText ?? "";
      const outcome = rawOutcome ?? null;
      const key = rawKey ?? null;

      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== null && !isText(key)) return refuse("key must be a non-blank string");

      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.worker === null) return refuse(`item is ${item.status}, not taken`);
      if (item.worker !== worker) return refuse("item belongs to another worker");

      const hasText = isText(text);
      if (!hasText && outcome === null) return refuse("report needs text or an outcome");

      const earlier = key === null ? undefined : item.reports.get(key);
      if (earlier) {
        const same = earlier.text === text && earlier.outcome === outcome;
        return same ? { ok: true } : refuse("key already used with different content");
      }

      // With no message to keep, success would hide that the outcome was ignored.
      const finished = item.status !== "taken";
      if (finished && !hasText && outcome !== item.status) {
        return refuse(`item is already ${item.status}`);
      }

      if (hasText) item.messages.push({ text, at: now() });
      if (outcome !== null && !finished) {
        item.status = outcome;
        active.delete(item.task);
      }
      if (key !== null) item.reports.set(key, { text, outcome });
      return { ok: true };
    },

    /** Cancels a waiting item. Anything else, including an expired item, is refused. */
    cancel(id) {
      const item = find(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);

      item.status = "cancelled";
      active.delete(item.task);
      return { ok: true };
    },

    /** Stops items being handed out. Waiting items still expire on schedule. */
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    /** Reads any item, whatever its status. */
    get(id) {
      const item = find(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

**The three points you left open**
- **Reports without text:** an outcome alone is accepted and adds no empty message. A report with neither text nor an outcome is refused.
- **Reused keys:** the same key with the same content succeeds and records nothing new, so retries are safe. The same key with different content is refused, so a new message isn't silently lost. Keys are scoped to one item.
- **Cancelling an expired item:** this is refused, and the item stays `"expired"`. It already can't be taken, and the record keeps showing what happened.

**Other choices I made**
- **Pausing:** `poll()` returns an empty array and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour clock keeps running.
- **Late outcomes:** if a finished item gets a different outcome with text, the message is kept and the outcome is ignored. Without text, the report is refused, because nothing would be recorded.
- **Lost `take` replies:** a worker that retries is told "already taken by you", and can call `get(id)` to recover the prompt.
- **Expiry and tasks:** an item expires at exactly 24 hours, which frees its task for a new item.

**Limits to know about**
- **Worker names are not verified:** any caller can use another worker's name. Since you don't control some of the workers, authenticate them in whatever layer exposes this queue.
- **Memory grows over time:** finished items are never removed, because the queue is also the record. A long-running process will eventually need an archiving step.