```js
import { randomUUID } from "node:crypto";

// A waiting prompt nobody takes within this time expires: the code it was
// written against has probably moved on. Time spent paused does not count.
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in the order added
  const waiting = new Set(); // waiting records, oldest first
  let pausedAt = null; // time the current pause began, or null

  // Callers get copies, so they cannot alter the queue's own records.
  function toItem(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map((message) => ({ ...message })),
    };
  }

  // There is no timer: methods that depend on an item's status call this first.
  function expireStale() {
    if (pausedAt !== null) return;
    const time = now();
    for (const record of waiting) {
      if (time - record.waitingSince >= MAX_WAIT_MS) {
        record.status = "expired";
        waiting.delete(record);
      }
    }
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isFilled(task)) return refuse("task must be a non-empty string");
    if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

    // Random ids mean a worker left over from before a restart cannot
    // accidentally report on a different, newer item.
    const record = {
      id: randomUUID(),
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      waitingSince: now(),
      reportsByKey: new Map(),
    };
    items.set(record.id, record);
    waiting.add(record);
    return { ok: true, id: record.id };
  }

  // Lists what can be taken right now, oldest first. Claims nothing.
  function poll() {
    if (pausedAt !== null) return [];
    expireStale();
    return Array.from(waiting, toItem);
  }

  function take(id, worker) {
    if (!isFilled(worker)) return refuse("worker must be a non-empty string");
    expireStale();
    const record = items.get(id);
    if (!record) return refuse("not found");
    if (record.status !== "waiting") return refuse(`already ${record.status}`);
    if (pausedAt !== null) return refuse("queue is paused");

    record.status = "taken";
    record.worker = worker;
    waiting.delete(record);
    return { ok: true, item: toItem(record) };
  }

  // Works while paused, so running workers can still finish.
  function report(id, worker, input) {
    const { text, outcome, key } = input ?? {};
    if (typeof text !== "string") return refuse("text must be a string");
    if (outcome !== undefined && !OUTCOMES.has(outcome)) {
      return refuse('outcome must be absent, "done" or "failed"');
    }
    if (key !== undefined && !isFilled(key)) {
      return refuse("key must be a non-empty string when given");
    }

    expireStale();
    const record = items.get(id);
    if (!record) return refuse("not found");
    if (record.worker === null) {
      return refuse(
        record.status === "waiting" ? "not taken" : `already ${record.status}`,
      );
    }
    if (record.worker !== worker) return refuse("taken by another worker");

    // Checked before status: a retried final report arrives after the item has
    // already become done or failed, and should still succeed.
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
  }

  // Cancelling a taken item cannot stop its worker directly. The worker finds
  // out when its next report is refused with "already cancelled".
  function cancel(id) {
    expireStale();
    const record = items.get(id);
    if (!record) return refuse("not found");
    if (record.status === "cancelled") return { ok: true };
    if (record.status !== "waiting" && record.status !== "taken") {
      return refuse(`already ${record.status}`);
    }
    record.status = "cancelled";
    waiting.delete(record);
    return { ok: true };
  }

  function pause() {
    if (pausedAt === null) {
      expireStale();
      pausedAt = now();
    }
    return { ok: true };
  }

  function resume() {
    if (pausedAt !== null) {
      const time = now();
      // Discount the paused time each item sat through, which for items added
      // during the pause is only the part after they arrived.
      for (const record of waiting) {
        const pausedFor = time - Math.max(pausedAt, record.waitingSince);
        record.waitingSince += Math.max(0, pausedFor);
      }
      pausedAt = null;
    }
    return { ok: true };
  }

  function get(id) {
    expireStale();
    const record = items.get(id);
    return record ? toItem(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** a waiting item expires after 24 hours untaken, not counting paused time. The limit is `MAX_WAIT_MS`.
- **Silent workers:** taken items never expire, because a quiet agent may still be working. If a worker crashes, its item stays `"taken"` until you cancel it, and you would need to add the prompt again.
- **Pausing:** `poll()` returns an empty array and `take()` is refused. Adding, reporting and cancelling still work.
- **Polling:** `poll()` lists every waiting item, oldest first, and claims nothing. Only `take()` claims an item, and a second `take()` is refused even from the same worker.
- **Reports:** only the worker that took an item can report on it, and only until it is finished or cancelled.
- **Report keys:** repeating a report with the same `key` succeeds without recording it twice, even after the item is finished. Reusing a key with different text or outcome is refused.
- **Cancelling:** both waiting and taken items can be cancelled. A worker learns of it when its next report is refused with `"already cancelled"`, and that report's text is not kept.
- **Task:** `task` is only a label, so two prompts for the same task can run at the same time.
- **Retention:** finished items are kept for as long as the queue exists, so a long-running process will slowly use more memory.