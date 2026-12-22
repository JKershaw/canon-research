```js
import { randomUUID } from "node:crypto";

const HOUR = 60 * 60 * 1000;

// A prompt nobody took in this long is probably stale, so it must not start by surprise.
const WAITING_LIMIT_MS = 24 * HOUR;
// A worker silent for this long is presumed gone.
const SILENCE_LIMIT_MS = 1 * HOUR;

// Bounds on what a runaway caller can make this process hold.
const MAX_WAITING = 10_000;
const MAX_NAME_LENGTH = 1_000; // task, worker, key
const MAX_TEXT_LENGTH = 1_000_000; // prompt, report text
const MAX_MESSAGES = 10_000; // per item; a final outcome is always let through

const refuse = (reason) => ({ ok: false, reason });

/** Returns a reason the value is unacceptable, or null if it is fine. */
function problemWith(label, value, maxLength, { allowBlank = false } = {}) {
  if (typeof value !== "string") return `${label} must be a string`;
  if (!allowBlank && value.trim() === "") return `${label} must not be blank`;
  if (value.length > maxLength) {
    return `${label} is longer than ${maxLength} characters`;
  }
  return null;
}

/** Callers get copies, so changing a returned item cannot change the queue. */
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

/**
 * An in-memory queue of prompts for coding agents.
 *
 * - poll() only looks. take() claims, and succeeds once per item.
 * - Items are never handed out again automatically: a silent worker may have
 *   half-finished its changes, or may still be running. Its item becomes
 *   "expired", and someone can add() the prompt again after checking.
 * - Worker names are compared, not authenticated.
 */
export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue needs a now() function");
  }

  const records = new Map(); // id -> record, kept for the life of the queue
  const waiting = new Set(); // waiting records, oldest first
  let pausedAt = null; // time of the pause, or null when running

  /** Applies any expiry that is due. Runs before a record is read or changed. */
  function refresh(record, time) {
    if (record.status === "waiting") {
      // Workers cannot take items during a pause, so that time does not count.
      if (pausedAt === null && time - record.since >= WAITING_LIMIT_MS) {
        record.status = "expired";
        waiting.delete(record);
      }
    } else if (record.status === "taken") {
      if (time - record.since >= SILENCE_LIMIT_MS) record.status = "expired";
    }
  }

  function refreshWaiting(time) {
    for (const record of waiting) refresh(record, time);
  }

  function find(id, time) {
    const record = records.get(id);
    if (record) refresh(record, time);
    return record;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      const problem =
        problemWith("task", task, MAX_NAME_LENGTH) ??
        problemWith("prompt", prompt, MAX_TEXT_LENGTH);
      if (problem) return refuse(problem);

      const time = now();
      refreshWaiting(time);
      if (waiting.size >= MAX_WAITING) return refuse("queue is full");

      const record = {
        // Random rather than counted: after a restart, a leftover worker's old
        // id must not match somebody else's new item.
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        since: time, // when it began waiting, or when its worker was last heard
        keys: new Map(), // report key -> { text, outcome }
      };
      records.set(record.id, record);
      waiting.add(record);
      return { ok: true, id: record.id };
    },

    /** Items available to take now, oldest first. Empty while paused. */
    poll() {
      if (pausedAt !== null) return [];
      refreshWaiting(now());
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      const problem = problemWith("worker", worker, MAX_NAME_LENGTH);
      if (problem) return refuse(problem);

      const time = now();
      const record = find(id, time);
      if (!record) return refuse("unknown id");
      // Refused even for the same worker name: two processes sharing a name
      // must not both run the prompt. get(id) shows who holds an item.
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (pausedAt !== null) return refuse("queue is paused");

      waiting.delete(record);
      record.status = "taken";
      record.worker = worker;
      record.since = time;
      return { ok: true, item: snapshot(record) };
    },

    /**
     * Records a message and optionally finishes the item. Works while paused.
     * Repeating a report with the same key succeeds without recording it twice.
     */
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      const problem =
        problemWith("worker", worker, MAX_NAME_LENGTH) ??
        problemWith("text", text, MAX_TEXT_LENGTH, { allowBlank: true }) ??
        (key === undefined ? null : problemWith("key", key, MAX_NAME_LENGTH));
      if (problem) return refuse(problem);
      // A misspelled outcome must not pass as a progress message.
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be absent, "done" or "failed"');
      }

      const time = now();
      const record = find(id, time);
      if (!record) return refuse("unknown id");
      if (record.worker === null) {
        return refuse(`not taken: item is ${record.status}`);
      }
      if (record.worker !== worker) return refuse("held by another worker");

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === undefined ? undefined : record.keys.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      // "expired" is allowed here: the item was never given to anyone else, so
      // a late report from its holder is real news, not a conflict.
      if (record.status !== "taken" && record.status !== "expired") {
        return refuse(`already ${record.status}`);
      }
      if (outcome === undefined && record.messages.length >= MAX_MESSAGES) {
        return refuse("too many messages; only a final outcome is accepted");
      }

      record.messages.push({ text, at: time });
      if (key !== undefined) record.keys.set(key, { text, outcome });
      record.status = outcome ?? "taken";
      record.since = time;
      return { ok: true };
    },

    /**
     * Cancels an unfinished item. This cannot stop a running worker; the
     * worker finds out when its next report is refused as "already cancelled".
     */
    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse("unknown id");
      if (record.status === "done" || record.status === "failed") {
        return refuse(`already ${record.status}`);
      }
      waiting.delete(record);
      record.status = "cancelled";
      return { ok: true };
    },

    /** Stops items being handed out. Adding, reporting and cancelling go on. */
    pause() {
      if (pausedAt === null) {
        const time = now();
        refreshWaiting(time);
        pausedAt = time;
      }
      return { ok: true };
    },

    resume() {
      if (pausedAt !== null) {
        const time = now();
        for (const record of waiting) {
          // Discount only the part of the pause this item waited through.
          const pausedFor = time - Math.max(pausedAt, record.since);
          record.since += Math.max(0, pausedFor);
        }
        pausedAt = null;
      }
      return { ok: true };
    },

    get(id) {
      const record = find(id, now());
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** Waiting items expire after 24 hours, not counting paused time. Taken items expire after an hour without a report. If your agents work silently for longer than that, raise `SILENCE_LIMIT_MS`.
- **No automatic retry:** An expired item is never handed to another worker, because the first may have left half-made changes or still be running. If the original worker reports late, the report is accepted and the item returns to `"taken"` or moves to its final status.
- **Taking twice:** A second `take` is refused even under the same worker name, so two processes sharing a name can't both run the prompt.
- **Report keys:** Keys apply per item. An identical retry returns `ok` without a second message, and reusing a key for different content is refused.
- **Cancelling running work:** The queue can't stop an agent. Workers should treat an `"already cancelled"` refusal as the signal to stop, and the text of that refused report is not saved.
- **Pause:** `poll` returns an empty array and `take` is refused, while adding, reporting and cancelling still work.

Some risks remain for the code around the queue:

- **Identity:** Worker names aren't authenticated, so anyone who can call the queue can report under another worker's name or cancel items. Put access control in front of it if callers aren't trusted.
- **Untrusted text:** Prompts and messages are stored exactly as given. Escape them before displaying them, and be careful about feeding one agent's report into another's prompt.
- **Memory:** Finished items are kept until the process exits, so a long-running service will need a way to archive or remove them.
- **Duplicate adds:** Adding the same prompt twice creates two items, so a double-click or a retried request can run the work twice.