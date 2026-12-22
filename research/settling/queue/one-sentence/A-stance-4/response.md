```js
import { randomUUID } from "node:crypto";

// A prompt nobody has taken within this time is probably stale: the code it
// describes has moved on. Time spent paused counts.
const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;

// Limits to contain runaway loops, such as an agent that keeps adding or reporting.
const MAX_WAITING = 1_000;
const MAX_MESSAGES_PER_ITEM = 1_000;
const MAX_NAME_LENGTH = 1_000; // task, worker, key
const MAX_TEXT_LENGTH = 1_000_000; // prompt, message text

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });

/** Returns a reason the value is unusable, or null if it is fine. */
function problemWith(name, value, maxLength) {
  if (typeof value !== "string") return `${name} must be a string`;
  if (value.trim() === "") return `${name} must not be blank`;
  if (value.length > maxLength) return `${name} is too long`;
  return null;
}

/**
 * An in-memory queue of prompts for coding agents.
 *
 * - Each item is taken at most once and is never handed out again. A second
 *   run could repeat side effects, so retrying means adding a new item.
 * - Only waiting items expire. A silent worker may still be working, so a
 *   taken item stays taken until it is reported finished or cancelled.
 * - Pausing stops work being handed out. Adding, reporting and cancelling
 *   still work.
 * - Worker names are trusted as given. They catch mix-ups, not impostors.
 */
export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue needs a now() function");
  }

  // Random ids mean that a worker left over from before a restart cannot
  // accidentally report on an unrelated new item.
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
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  });

  function setStatus(record, status) {
    record.status = status;
    if (status !== "waiting") waiting.delete(record);
  }

  function expireStale() {
    const time = now();
    for (const record of waiting) {
      if (time - record.addedAt >= WAITING_LIFETIME_MS) {
        setStatus(record, "expired");
      }
    }
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    const problem =
      problemWith("task", task, MAX_NAME_LENGTH) ??
      problemWith("prompt", prompt, MAX_TEXT_LENGTH);
    if (problem) return refuse(problem);

    expireStale();
    if (waiting.size >= MAX_WAITING) return refuse("queue is full");

    const record = {
      id: randomUUID(),
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      reportsByKey: new Map(), // key -> { text, outcome }
    };
    records.set(record.id, record);
    waiting.add(record);
    return { ok: true, id: record.id };
  }

  /** Items available to take, oldest first. Empty while paused. */
  function poll() {
    expireStale();
    return paused ? [] : Array.from(waiting, toItem);
  }

  function take(id, worker) {
    const problem = problemWith("worker", worker, MAX_NAME_LENGTH);
    if (problem) return refuse(problem);

    expireStale();
    const record = records.get(id);
    if (!record) return refuse("no such item");
    // Refused even for the same worker: two processes may share a name.
    // A caller that lost the response can check the holder with get().
    if (record.status !== "waiting") return refuse(`already ${record.status}`);
    if (paused) return refuse("queue is paused");

    record.worker = worker;
    setStatus(record, "taken");
    return { ok: true, item: toItem(record) };
  }

  /**
   * Record a message from the worker holding the item, optionally finishing it.
   * Repeating a report with the same key succeeds without recording it twice.
   */
  function report(id, worker, input) {
    const { text, outcome: givenOutcome, key: givenKey } = input ?? {};
    // JSON callers often send null for "absent".
    const outcome = givenOutcome ?? undefined;
    const key = givenKey ?? undefined;

    // Validate everything first, so a bad report is never half applied.
    if (typeof text !== "string") return refuse("text must be a string");
    if (text.length > MAX_TEXT_LENGTH) return refuse("text is too long");
    if (outcome !== undefined && !OUTCOMES.has(outcome)) {
      return refuse('outcome must be "done", "failed" or absent');
    }
    if (outcome === undefined && text.trim() === "") {
      return refuse("text must not be blank without an outcome");
    }
    if (key !== undefined) {
      const problem = problemWith("key", key, MAX_NAME_LENGTH);
      if (problem) return refuse(problem);
    }

    expireStale();
    const record = records.get(id);
    if (!record) return refuse("no such item");
    if (record.worker === null) {
      return refuse(`item is ${record.status}, not taken`);
    }
    if (record.worker !== worker) return refuse("item belongs to another worker");

    // Checked before status, so retrying a final report still succeeds.
    const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
    if (earlier) {
      return earlier.text === text && earlier.outcome === outcome
        ? { ok: true }
        : refuse("key was already used for a different report");
    }

    // For a cancelled item, this refusal is how the worker learns to stop.
    if (record.status !== "taken") return refuse(`already ${record.status}`);

    // A final report is always let through, so a chatty worker can still finish.
    if (outcome === undefined && record.messages.length >= MAX_MESSAGES_PER_ITEM) {
      return refuse("too many messages; only a final report is accepted");
    }

    record.messages.push({ text, at: now() });
    if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
    if (outcome !== undefined) setStatus(record, outcome);
    return { ok: true };
  }

  /** Cancel a waiting or taken item. Cancelling twice is harmless. */
  function cancel(id) {
    expireStale();
    const record = records.get(id);
    if (!record) return refuse("no such item");
    if (record.status === "cancelled") return { ok: true };
    if (record.status !== "waiting" && record.status !== "taken") {
      return refuse(`already ${record.status}`);
    }
    setStatus(record, "cancelled");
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
    expireStale();
    const record = records.get(id);
    return record ? toItem(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** only waiting items expire, after 24 hours, including time spent paused. A taken item never expires or goes back in the queue, because a silent worker may still be working and a second run could repeat its side effects. If a worker dies, cancel the item and add it again.
- **Cancelling taken work:** the queue can't interrupt a worker. Its next new report is refused with `"already cancelled"`, and that report's text isn't saved. Workers should treat that refusal as a signal to stop, so they should report progress regularly.
- **Pause:** `poll()` returns an empty array and `take()` is refused. Running workers can still report, and you can still add and cancel.
- **Retries:** repeating a report with the same `key` and content returns `ok` without a duplicate message, even after the item is finished. Reusing a key with different content is refused.
- **Trust:** a worker name is only a claim, and `get()` shows who holds an item. If untrusted callers can reach this, authenticate them in front of it and set `worker` yourself.
- **Memory:** there are limits on waiting items, messages and text sizes, set by the constants at the top. Finished items are kept forever as the record, so a long-lived process will grow, and a restart loses everything.