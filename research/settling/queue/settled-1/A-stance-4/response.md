```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = ["done", "failed"];

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/**
 * An in-memory queue of prompts for coding agents.
 *
 * Choices made where the definition is open:
 * - Pausing stops work being handed out: poll() is empty and take() is refused.
 *   Adding, reporting and cancelling still work, and waiting items still expire.
 * - A report needs text or an outcome. An outcome alone is recorded without
 *   adding an empty message.
 * - Repeating a key with the same content succeeds and changes nothing, so
 *   retries are safe. Reusing it with different content is refused. Keys are
 *   scoped to one item, and a refused report does not use up its key.
 * - A late, conflicting outcome is ignored if it comes with text (the text is
 *   kept). Without text there is nothing to keep, so it is refused.
 * - Only waiting items can be cancelled, so cancelling an expired item is
 *   refused and it stays "expired".
 */
export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const records = new Map(); // id -> record, kept for the life of the queue
  const waiting = new Set(); // ids, oldest first
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  function readClock() {
    const time = now();
    // A NaN here would silently stop anything from ever expiring.
    if (!Number.isFinite(time)) {
      throw new TypeError("now() must return a finite number of milliseconds");
    }
    return time;
  }

  // Ends a waiting or taken item and frees its task for a new one.
  function close(record, status) {
    record.status = status;
    waiting.delete(record.id);
    activeByTask.delete(record.task);
  }

  // Expiry is applied on access. Once seen as expired, an item stays expired,
  // even if the clock is later moved back.
  function lookup(id, time) {
    const record = records.get(id);
    if (!record) return null;
    if (record.status === "waiting" && time - record.addedAt >= EXPIRY_MS) {
      close(record, "expired");
    }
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

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isFilled(task)) return refuse("task must be a non-blank string");
    if (!isFilled(prompt)) return refuse("prompt must be a non-blank string");

    const time = readClock();
    const activeId = activeByTask.get(task);
    if (activeId !== undefined) {
      const { status } = lookup(activeId, time);
      if (status === "waiting" || status === "taken") {
        return refuse(`task already has a ${status} item`);
      }
    }

    // Random rather than sequential: after a restart, a worker holding an old
    // id must not find itself pointing at somebody else's new item.
    const id = randomUUID();
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: time,
      reportsByKey: new Map(),
    });
    waiting.add(id);
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  // Items that can be taken right now, oldest first.
  function poll() {
    if (paused) return [];
    const time = readClock();
    const items = [];
    for (const id of waiting) {
      const record = lookup(id, time);
      if (record.status === "waiting") items.push(snapshot(record));
    }
    return items;
  }

  function take(id, worker) {
    if (!isFilled(worker)) return refuse("worker must be a non-blank string");
    const record = lookup(id, readClock());
    if (!record) return refuse("item not found");
    if (record.status !== "waiting") {
      return refuse(`item is already ${record.status}`);
    }
    if (paused) return refuse("queue is paused");

    record.status = "taken";
    record.worker = worker;
    waiting.delete(id);
    return { ok: true, item: snapshot(record) };
  }

  function report(id, worker, input) {
    const { text, outcome, key } = input ?? {};
    const time = readClock();
    const record = lookup(id, time);
    if (!record) return refuse("item not found");
    if (record.worker === null) {
      return refuse(`item is ${record.status} and has no worker`);
    }
    if (record.worker !== worker) {
      return refuse("item belongs to another worker");
    }

    // Everything is validated before anything changes, so a refused report
    // leaves no trace.
    if (text != null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    if (outcome != null && !OUTCOMES.includes(outcome)) {
      return refuse('outcome must be "done" or "failed"');
    }
    if (key != null && !isFilled(key)) {
      return refuse("key must be a non-blank string");
    }

    const content = {
      text: isFilled(text) ? text : null,
      outcome: outcome ?? null,
    };
    if (content.text === null && content.outcome === null) {
      return refuse("report needs text or an outcome");
    }

    // Checked before the outcome rules, so a retry gets its original answer.
    const earlier = key != null ? record.reportsByKey.get(key) : undefined;
    if (earlier) {
      const same =
        earlier.text === content.text && earlier.outcome === content.outcome;
      return same
        ? { ok: true }
        : refuse("key was already used with different content");
    }

    const finished = record.status !== "taken";
    if (finished && content.text === null && content.outcome !== record.status) {
      return refuse(`item is already ${record.status}`);
    }

    if (content.text !== null) {
      record.messages.push({ text: content.text, at: time });
    }
    if (content.outcome !== null && !finished) {
      close(record, content.outcome);
    }
    if (key != null) record.reportsByKey.set(key, content);
    return { ok: true };
  }

  function cancel(id) {
    const record = lookup(id, readClock());
    if (!record) return refuse("item not found");
    if (record.status !== "waiting") {
      return refuse(`item is already ${record.status}`);
    }
    close(record, "cancelled");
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
    const record = lookup(id, readClock());
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I haven't run this. The comment at the top of the module covers the open cases and what pausing does. These points could still surprise you:

- **Stuck tasks:** taken items never expire and can't be cancelled, so a crashed worker blocks its task until someone reports an outcome under that worker's name. This follows from your rules, but you may eventually want an operator-only release.
- **Worker names aren't authentication:** anyone who knows a worker's name can report as that worker, and `get` and `take` both show the name. If callers aren't trusted, have `take` issue a secret token.
- **Task names match exactly:** `"fix-login"` and `"fix-login "` count as different tasks, so both could be active at once.
- **Nothing is ever removed:** finished items and their messages stay in memory, with no size limits. A long-running process will need a retention rule.