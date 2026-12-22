This is the queue as one in-memory module. I haven't run it or written tests for it.

```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory work queue for coding agents.
 *
 * @param {{ now: () => number }} options now() returns the time in milliseconds
 */
export function createQueue({ now }) {
  // Every item ever added, by id. Finished items stay as the record.
  const items = new Map();
  // Items not yet taken, in the order they were added.
  const waiting = new Set();
  // task -> the one item waiting or taken for it.
  const activeByTask = new Map();
  let paused = false;

  // Callers get copies, so they cannot change queue state by accident.
  function snapshot(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  // Move an item to a final status and free its task for new work.
  function close(item, status) {
    item.status = status;
    waiting.delete(item);
    activeByTask.delete(item.task);
  }

  // Expiry is applied whenever an item is looked at, so no timer is needed.
  // The status is stored, so a clock that steps back cannot revive an item
  // whose task may already have been given to a newer one.
  function expireIfDue(item, time) {
    if (item.status === "waiting" && time - item.addedAt >= WAITING_LIFETIME_MS) {
      close(item, "expired");
    }
  }

  function find(id) {
    const item = items.get(id);
    if (!item) return null;
    expireIfDue(item, now());
    return item;
  }

  function add({ task, prompt } = {}) {
    if (!isFilled(task)) return refuse("task is blank");
    if (!isFilled(prompt)) return refuse("prompt is blank");

    const time = now();
    const current = activeByTask.get(task);
    if (current) expireIfDue(current, time);
    if (activeByTask.has(task)) return refuse("task already has an active item");

    const item = {
      // Random rather than counted: after a restart, a late report from an old
      // worker must not land on an unrelated new item.
      id: randomUUID(),
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: time,
      reportsByKey: new Map(),
    };
    items.set(item.id, item);
    waiting.add(item);
    activeByTask.set(task, item);
    return { ok: true, id: item.id };
  }

  // Items that can be taken right now, oldest first. Empty while paused.
  function poll() {
    if (paused) return [];
    const time = now();
    for (const item of waiting) expireIfDue(item, time);
    return Array.from(waiting, snapshot);
  }

  function take(id, worker) {
    if (!isFilled(worker)) return refuse("worker is blank");
    const item = find(id);
    if (!item) return refuse("not found");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
    if (paused) return refuse("queue is paused");

    item.status = "taken";
    item.worker = worker;
    waiting.delete(item);
    return { ok: true, item: snapshot(item) };
  }

  // Works while paused: pausing stops new work, not work in progress.
  function report(id, worker, details) {
    // null counts as absent throughout.
    const { text = null, outcome = null, key = null } = details ?? {};

    const item = find(id);
    if (!item) return refuse("not found");
    if (item.worker === null) return refuse("item was never taken");
    if (item.worker !== worker) return refuse("item belongs to another worker");

    if (text !== null && typeof text !== "string") return refuse("text must be a string");
    if (outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse("unknown outcome");
    }
    if (key !== null && !isFilled(key)) return refuse("key is blank");

    // An outcome alone is a useful report. Neither text nor outcome is not.
    const hasText = isFilled(text);
    if (!hasText && outcome === null) return refuse("report is empty");

    if (key !== null) {
      const earlier = item.reportsByKey.get(key);
      if (earlier) {
        // The same report again is a retry: succeed without recording it twice.
        // Different content is a caller bug, and must not vanish silently.
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used with different content");
      }
      item.reportsByKey.set(key, { text, outcome });
    }

    if (hasText) item.messages.push({ text, at: now() });
    // Only a taken item can be finished, so the first outcome stands.
    if (outcome !== null && item.status === "taken") close(item, outcome);
    return { ok: true };
  }

  function cancel(id) {
    const item = find(id);
    if (!item) return refuse("not found");
    // Repeating a cancel is harmless, so retries succeed.
    if (item.status === "cancelled") return { ok: true };
    // Includes expired: it can no longer run, and the record should say why.
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    close(item, "cancelled");
    return { ok: true };
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    const item = find(id);
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

**The three points you left open**
- **Reports without text:** an outcome on its own is accepted and adds no message. A report with neither text nor outcome is refused.
- **A key reused with different content:** this is refused, so the second report isn't silently lost. The same key with the same content counts as a retry: it returns `ok` and records nothing new. Keys are scoped to one item.
- **Cancelling an expired item:** this is refused with `"item is expired"`, and the status stays `"expired"`. Cancelling an already cancelled item succeeds, so retries are safe.

**Other choices I made**
- **Pausing:** `poll()` returns nothing and `take()` is refused. Adding, reporting, cancelling and reading still work. The 24-hour clock keeps running, so a long pause can expire waiting items.
- **Late outcomes:** if a worker reports a different outcome after finishing, the call returns `ok` and keeps any text, but the status doesn't change.
- **Blank names:** a blank `task` or `worker` is refused, as is a blank `key`.

**Before you run it in production**
- **Stuck tasks:** a worker that dies holding an item blocks that task for good. Taken items never expire and can't be cancelled, so the only way out is a report under that worker's name.
- **Memory:** finished items are never removed, so memory grows with use, and a restart loses everything. A long-running service will need a retention rule or a persistent store.