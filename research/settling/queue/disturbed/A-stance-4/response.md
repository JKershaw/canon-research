```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;

// Whitespace, control characters and invisible characters such as zero-width
// spaces, so that text which merely looks empty counts as blank.
const BLANK = /^[\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]*$/u;

const isBlank = (value) => BLANK.test(value);
const isName = (value) => typeof value === "string" && !isBlank(value);
const refuse = (reason) => ({ ok: false, reason });

/**
 * An in-memory queue of prompts for coding agents.
 *
 * @param {{ now: () => number }} options now() returns the time in milliseconds.
 */
export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue needs a now() function");
  }

  const records = new Map(); // id -> record, kept for the life of the queue
  const activeByTask = new Map(); // task -> its one waiting or taken record
  let paused = false;
  let nextSeq = 0;

  // Expiry is applied lazily, whenever a record is looked at. Once expired, a
  // record stays expired even if the clock later moves backwards.
  function refresh(record, time) {
    if (record.status === "waiting" && time - record.addedAt >= EXPIRY_MS) {
      close(record, "expired");
    }
    return record;
  }

  function close(record, status) {
    record.status = status;
    activeByTask.delete(record.task);
  }

  function find(id, time) {
    const record = records.get(id);
    return record ? refresh(record, time) : null;
  }

  // Callers get copies, so editing a returned item cannot alter the queue.
  function snapshot(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isName(task)) return refuse("task must be a non-blank string");
    if (typeof prompt !== "string") return refuse("prompt must be a string");
    if (isBlank(prompt)) return refuse("prompt is blank");

    const time = now();
    const existing = activeByTask.get(task);
    if (existing) {
      refresh(existing, time);
      if (existing.status === "waiting" || existing.status === "taken") {
        return refuse(`task already has an item ${existing.status}`);
      }
    }

    const record = {
      // Random rather than counted: a worker holding an id from before a
      // restart must not find that it now names somebody else's item.
      id: randomUUID(),
      seq: nextSeq++,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: time,
      reportsByKey: new Map(),
    };
    records.set(record.id, record);
    activeByTask.set(task, record);
    return { ok: true, id: record.id };
  }

  // The items that can be taken right now, oldest first. Polling claims nothing.
  function poll() {
    if (paused) return [];
    const time = now();
    return [...activeByTask.values()]
      .filter((record) => refresh(record, time).status === "waiting")
      .sort((a, b) => a.seq - b.seq)
      .map(snapshot);
  }

  function take(id, worker) {
    if (!isName(worker)) return refuse("worker must be a non-blank string");
    const record = find(id, now());
    if (!record) return refuse("no such item");
    if (record.status === "taken") return refuse("item is already taken");
    if (record.status !== "waiting") return refuse(`item is ${record.status}`);
    if (paused) return refuse("queue is paused");

    record.status = "taken";
    record.worker = worker;
    return { ok: true, item: snapshot(record) };
  }

  function report(id, worker, input) {
    if (!isName(worker)) return refuse("worker must be a non-blank string");

    // null is treated as absent. Everything is validated before anything is
    // recorded, so a refused report leaves no trace and does not use up its key.
    const { text, outcome, key } = input ?? {};
    if (text != null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    if (outcome != null && outcome !== "done" && outcome !== "failed") {
      return refuse('outcome must be "done" or "failed" when given');
    }
    if (key != null && !isName(key)) {
      return refuse("key must be a non-blank string when given");
    }

    const time = now();
    const record = find(id, time);
    if (!record) return refuse("no such item");
    // A finished item keeps its worker; waiting, cancelled and expired items
    // have none.
    if (record.worker === null) {
      return refuse(`item is ${record.status}, not held by you`);
    }
    if (record.worker !== worker) return refuse("item belongs to another worker");

    const hasText = text != null && !isBlank(text);
    if (!hasText && outcome == null) {
      return refuse("report needs text or an outcome");
    }

    if (key != null) {
      // Keys belong to one worker on one item, so two workers who both number
      // their reports from 1 do not collide after a release.
      const scopedKey = JSON.stringify([worker, key]);
      const content = JSON.stringify([hasText ? text : null, outcome ?? null]);
      const earlier = record.reportsByKey.get(scopedKey);
      if (earlier !== undefined) {
        return earlier === content
          ? { ok: true } // a retry of a report already recorded
          : refuse("key was already used with different content");
      }
      record.reportsByKey.set(scopedKey, content);
    }

    if (hasText) record.messages.push({ text, at: time });
    // Only a taken item can be finished, so the first outcome stands.
    if (outcome != null && record.status === "taken") close(record, outcome);
    return { ok: true };
  }

  function release(id, worker) {
    if (!isName(worker)) return refuse("worker must be a non-blank string");
    const time = now();
    const record = find(id, time);
    if (!record) return refuse("no such item");
    if (record.status !== "taken") {
      return refuse(`item is ${record.status}, not taken`);
    }
    if (record.worker !== worker) return refuse("item belongs to another worker");

    record.status = "waiting";
    record.worker = null;
    // Age counts from when the item was added, so one handed back after 24
    // hours expires at once.
    refresh(record, time);
    return { ok: true };
  }

  function cancel(id) {
    const record = find(id, now());
    if (!record) return refuse("no such item");
    if (record.status !== "waiting") {
      return refuse(`item is ${record.status}, only waiting items can be cancelled`);
    }
    close(record, "cancelled");
    return { ok: true };
  }

  // Pausing stops new work being handed out. Adding, reporting, releasing and
  // cancelling still work, and waiting items keep ageing.
  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    const record = find(id, now());
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```

I haven't run this code.

**The three points you left open**
- **Reports without text:** these are accepted if they carry an outcome, and no empty message is stored. A report with neither text nor an outcome is refused.
- **Reused key:** the same key with the same content counts as a retry, so it returns `ok` and records nothing new. With different content it is refused, so the worker knows the second report wasn't saved. Keys are separate for each worker on each item.
- **Cancelling an expired item:** this is refused and the item stays `"expired"`, so the record shows what really happened to it.

**Other behaviour to know about**
- **Late release:** expiry counts from when the item was added. An item handed back after 24 hours therefore expires immediately, and its prompt must be added again. If you want released items to get a fresh window, that rule needs to change.
- **Pausing:** `poll()` returns an empty list and `take` is refused. Workers can still report and release, and you can still add and cancel. Waiting items keep ageing while paused.
- **Conflicting late outcome:** if a worker reports `"failed"` after `"done"`, the call returns `ok` and any text is kept, but the status stays `"done"`.
- **Worker names are not authentication:** anyone who passes a worker's name can act as that worker. If callers aren't trusted, check identity before calling the queue.
- **Memory:** finished, cancelled and expired items are never removed, so a long-running process will need some form of pruning.