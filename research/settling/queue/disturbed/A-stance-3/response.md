```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/**
 * An in-memory queue of prompts for coding agents.
 *
 * Choices made where the definition is open:
 * - Pausing stops work being handed out: poll() is empty and take() refuses.
 *   Everything else still works, and waiting items still expire.
 * - poll() lists only what can be taken now, oldest first.
 * - A report needs text or an outcome. An outcome alone adds no message.
 * - A key makes a report safe to retry. Repeating it with the same content
 *   succeeds and records nothing; with different content it is refused.
 *   Keys are separate for each worker on each item.
 * - Cancelling an expired item is refused, and it stays expired.
 * - Expiry always counts from when the item was added, so an item handed back
 *   after 24 hours expires at once.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, kept for the life of the queue
  const active = new Map(); // task -> waiting or taken record, oldest first
  let paused = false;

  // Expiry is applied on access and is permanent, even if the clock goes back.
  function refresh(record, time) {
    if (record.status === "waiting" && time - record.addedAt >= EXPIRY_MS) {
      close(record, "expired");
    }
    return record;
  }

  function close(record, status) {
    record.status = status;
    active.delete(record.task);
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record, now()) : null;
  }

  // Callers get copies, so they cannot alter the queue's own state.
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
    if (isBlank(task)) return refuse("task must be a non-blank string");
    if (isBlank(prompt)) return refuse("prompt must be a non-blank string");

    const time = now();
    const current = active.get(task);
    if (current && refresh(current, time).status !== "expired") {
      return refuse(`task already has a ${current.status} item: ${current.id}`);
    }

    // Random ids, so an id from before a restart never matches a new item.
    const id = randomUUID();
    const record = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: time,
      keyed: new Map(), // [worker, key] -> content of the accepted report
    };
    records.set(id, record);
    active.set(task, record);
    return { ok: true, id };
  }

  function poll() {
    if (paused) return [];
    const time = now();
    const items = [];
    for (const record of active.values()) {
      if (refresh(record, time).status === "waiting") {
        items.push(snapshot(record));
      }
    }
    return items;
  }

  function take(id, worker) {
    if (isBlank(worker)) return refuse("worker must be a non-blank string");
    const record = find(id);
    if (!record) return refuse("no such item");
    if (record.status === "taken") {
      return refuse(
        record.worker === worker
          ? "you already hold this item"
          : "item is held by another worker",
      );
    }
    if (record.status !== "waiting") return refuse(`item is ${record.status}`);
    // Checked last: "paused" should mean that trying again later may work.
    if (paused) return refuse("queue is paused");

    record.status = "taken";
    record.worker = worker;
    return { ok: true, item: snapshot(record) };
  }

  function report(id, worker, input) {
    if (isBlank(worker)) return refuse("worker must be a non-blank string");
    const record = find(id);
    if (!record) return refuse("no such item");

    const fields = input ?? {};
    const outcome = fields.outcome ?? null;
    const key = fields.key ?? null;
    if (fields.text != null && typeof fields.text !== "string") {
      return refuse("text must be a string");
    }
    const text = isBlank(fields.text) ? null : fields.text;
    if (outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse('outcome must be "done" or "failed"');
    }
    if (key !== null && isBlank(key)) {
      return refuse("key must be a non-blank string");
    }

    // Checked before ownership, so retrying an accepted report still succeeds
    // after the worker has handed the item back.
    const scopedKey = key === null ? null : JSON.stringify([worker, key]);
    const earlier = scopedKey === null ? null : record.keyed.get(scopedKey);
    if (earlier) {
      return earlier.text === text && earlier.outcome === outcome
        ? { ok: true }
        : refuse("key already used with different content");
    }

    if (record.worker !== worker) return refuse("you do not hold this item");
    if (text === null && outcome === null) {
      return refuse("report needs text or an outcome");
    }

    const finished = record.status !== "taken";
    if (finished && text === null && outcome !== record.status) {
      // Nothing here could be recorded, so do not claim that it was.
      return refuse(`item is already ${record.status}`);
    }

    if (text !== null) record.messages.push({ text, at: now() });
    if (outcome !== null && !finished) close(record, outcome);
    if (scopedKey !== null) record.keyed.set(scopedKey, { text, outcome });
    return { ok: true };
  }

  function release(id, worker) {
    if (isBlank(worker)) return refuse("worker must be a non-blank string");
    const record = find(id);
    if (!record) return refuse("no such item");
    if (record.status !== "taken") return refuse(`item is ${record.status}`);
    if (record.worker !== worker) return refuse("you do not hold this item");

    // Messages stay, so the next worker can see what was already tried.
    record.status = "waiting";
    record.worker = null;
    return { ok: true };
  }

  function cancel(id) {
    const record = find(id);
    if (!record) return refuse("no such item");
    if (record.status !== "waiting") return refuse(`item is ${record.status}`);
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
    const record = find(id);
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```

I haven't run this. The choices I made for the open points are in the comment at the top of the module. These are the ones most likely to surprise you:

- **Late hand-backs expire:** expiry counts from when an item was added, as the rule says. An item released after 24 hours therefore expires immediately, and you would need to add the task again.
- **Conflicting outcomes:** if a worker reports `"failed"` with text on an item that is already `"done"`, the text is kept and the item stays `"done"`. Without text there is nothing to record, so the report is refused.
- **Pausing looks like an empty queue:** `poll()` returns `[]` while paused. Only `take()` gives the reason, `"queue is paused"`.
- **Worker names are trusted:** any caller who gives another worker's name can report on or release that worker's items. Since you don't control the workers, whatever exposes this queue to them should set the name itself.
- **Memory grows:** finished items are never removed, because the queue is also the record. A long-running process will need some way to clear old ones.