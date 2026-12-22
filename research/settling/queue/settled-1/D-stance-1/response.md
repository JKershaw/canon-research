```js
import { randomUUID } from "node:crypto";

const WAITING_TTL_MS = 24 * 60 * 60 * 1000;

// Bounds, so that one misbehaving caller cannot grow the process without limit.
const MAX_TASK_LENGTH = 1024;
const MAX_WORKER_LENGTH = 1024;
const MAX_KEY_LENGTH = 256;
const MAX_PROMPT_LENGTH = 1_000_000;
const MAX_TEXT_LENGTH = 1_000_000;
const MAX_MESSAGES_PER_ITEM = 10_000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => s.trim() === "";

export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  const items = new Map(); // id -> record, kept for the life of the queue
  const waiting = new Set(); // ids of waiting items, in the order they were added
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  // Read the clock once per call, before touching any state. A clock that
  // returns garbage would silently disable expiry, so fail loudly instead.
  function clock() {
    const t = now();
    if (typeof t !== "number" || !Number.isFinite(t)) {
      throw new Error("now() must return a finite number of milliseconds");
    }
    return t;
  }

  function releaseTask(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expiry is applied lazily, and once applied it is permanent: a clock that
  // steps backwards does not bring an expired item back.
  function settle(rec, t) {
    if (rec.status === "waiting" && t - rec.addedAt >= WAITING_TTL_MS) {
      rec.status = "expired";
      waiting.delete(rec.id);
      releaseTask(rec);
    }
    return rec;
  }

  // Callers only ever get copies; internal state cannot be edited from outside.
  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function lookup(id, t) {
    const rec = typeof id === "string" ? items.get(id) : undefined;
    return rec ? settle(rec, t) : undefined;
  }

  function add(input) {
    const t = clock();
    const { task, prompt } = input ?? {};
    if (typeof task !== "string" || isBlank(task)) return refuse("invalid_task");
    if (task.length > MAX_TASK_LENGTH) return refuse("task_too_long");
    if (typeof prompt !== "string") return refuse("invalid_prompt");
    if (isBlank(prompt)) return refuse("blank_prompt");
    if (prompt.length > MAX_PROMPT_LENGTH) return refuse("prompt_too_long");

    const activeId = activeByTask.get(task);
    if (activeId !== undefined) {
      settle(items.get(activeId), t); // an expired item no longer blocks its task
      if (activeByTask.has(task)) return refuse("task_active");
    }

    // Random ids: an id left over from before a restart can never match a new item.
    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Map(), // key -> { text, outcome } as first reported
    });
    waiting.add(id);
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  // Items that can be taken right now, oldest first. Empty while paused.
  function poll() {
    const t = clock();
    const out = [];
    for (const id of waiting) {
      const rec = settle(items.get(id), t);
      if (rec.status === "waiting" && !paused) out.push(snapshot(rec));
    }
    return out;
  }

  function take(id, worker) {
    const t = clock();
    if (typeof worker !== "string" || isBlank(worker)) return refuse("invalid_worker");
    if (worker.length > MAX_WORKER_LENGTH) return refuse("worker_too_long");
    const rec = lookup(id, t);
    if (!rec) return refuse("not_found");
    if (paused) return refuse("paused");
    switch (rec.status) {
      case "waiting":
        break;
      case "taken":
        return refuse("already_taken");
      case "expired":
        return refuse("expired");
      case "cancelled":
        return refuse("cancelled");
      default:
        return refuse("finished");
    }
    rec.status = "taken";
    rec.worker = worker;
    waiting.delete(rec.id);
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, body) {
    const t = clock();
    const rec = lookup(id, t);
    if (!rec) return refuse("not_found");
    if (rec.status === "waiting") return refuse("not_taken");
    if (rec.status === "expired") return refuse("expired");
    if (rec.status === "cancelled") return refuse("cancelled");
    if (typeof worker !== "string" || rec.worker !== worker) return refuse("not_owner");

    if (body != null && typeof body !== "object") return refuse("invalid_report");
    const { text, outcome, key } = body ?? {};
    if (text != null && typeof text !== "string") return refuse("invalid_text");
    if (outcome != null && outcome !== "done" && outcome !== "failed") {
      return refuse("invalid_outcome");
    }
    if (key != null && (typeof key !== "string" || key === "" || key.length > MAX_KEY_LENGTH)) {
      return refuse("invalid_key");
    }

    const hasText = typeof text === "string" && !isBlank(text);
    const wanted = { text: hasText ? text : "", outcome: outcome ?? null };
    if (!hasText && wanted.outcome === null) return refuse("empty_report");
    if (hasText && text.length > MAX_TEXT_LENGTH) return refuse("text_too_long");

    if (key != null) {
      const seen = rec.keys.get(key);
      if (seen) {
        // Same key, same content: a retry. Acknowledge it and record nothing.
        // Same key, different content: a client bug. Refuse so it is visible.
        return seen.text === wanted.text && seen.outcome === wanted.outcome
          ? { ok: true }
          : refuse("key_conflict");
      }
    }

    const finishes = wanted.outcome !== null && rec.status === "taken";

    // Nothing to record: an outcome with no text on an already finished item.
    if (!hasText && !finishes) return { ok: true };

    // The report that finishes an item is never turned away for being over the
    // message cap; a taken item has no other way out.
    if (hasText && !finishes && rec.messages.length >= MAX_MESSAGES_PER_ITEM) {
      return refuse("too_many_messages");
    }

    if (hasText) rec.messages.push({ text, at: t });
    if (finishes) {
      rec.status = wanted.outcome; // the first outcome stands; later ones are ignored
      releaseTask(rec);
    }
    if (key != null) rec.keys.set(key, wanted);
    return { ok: true };
  }

  function cancel(id) {
    const t = clock();
    const rec = lookup(id, t);
    if (!rec) return refuse("not_found");
    switch (rec.status) {
      case "waiting":
        rec.status = "cancelled";
        waiting.delete(rec.id);
        releaseTask(rec);
        return { ok: true };
      case "cancelled": // already cancelled: same answer on a retry
      case "expired": // will never run, which is what the caller wanted; stays "expired"
        return { ok: true };
      case "taken":
        return refuse("taken");
      default:
        return refuse("finished");
    }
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
    const t = clock();
    const rec = lookup(id, t);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is written but has not been run, since this environment has no way to execute code. Here is what I chose where the definition left things open, and the few things I added.

**The three open points**

- **Reports without text:** a report with an outcome and no text is accepted and sets the outcome without adding a message. A report with neither is refused as `empty_report`. Whitespace-only text counts as no text.
- **A key used again:** the same key with the same text and outcome is treated as a retry and returns `{ ok: true }` without recording anything twice. The same key with different content is refused as `key_conflict`. Keys are scoped to the item.
- **Cancelling an expired item:** returns `{ ok: true }` and the item stays `"expired"`. Cancelling an already cancelled item also returns ok.

**Other choices**

- **Pause:** while paused, `poll()` returns an empty array and `take` is refused as `paused`. Adding, reporting, cancelling and reading still work, so work in flight can finish. The 24-hour clock keeps running during a pause, so a long pause can expire waiting items.
- **Who can report:** only the worker holding the item. Anyone else gets `not_owner`.
- **Ids:** random UUIDs rather than a counter, so an id held by a worker from before a restart can never match a new item.
- **Size limits:** prompts and message texts are capped at 1,000,000 characters and each item at 10,000 messages. The report that finishes an item is exempt from the message cap, because a taken item never expires and has no other way out.
- **Broken clock:** if `now()` returns something that is not a finite number, the method throws rather than refusing, because expiry would otherwise stop working silently.

**Memory growth:** items are never evicted, since the queue is the record of what workers reported. Memory therefore grows with the total number of items ever added; a long-lived process will eventually need a retention rule, which the definition does not provide.