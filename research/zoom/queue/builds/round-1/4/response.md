```js
import { randomUUID } from "node:crypto";

// A taken item whose worker has not reported for this long becomes "expired".
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const records = new Map(); // id -> internal record
  const waiting = new Set(); // ids that can be taken, oldest first
  let paused = false;

  // Expiry is worked out on access, so no timers are needed.
  function find(id) {
    const record = records.get(id);
    if (
      record?.status === "taken" &&
      now() - record.lastHeardAt >= SILENCE_LIMIT_MS
    ) {
      record.status = "expired";
    }
    return record;
  }

  // Callers get copies, so they cannot change the queue's own state.
  function toItem({ id, task, prompt, status, worker, messages }) {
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
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids mean a worker left over from before a restart cannot
      // accidentally report against a new item.
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        lastHeardAt: null,
        reportsByKey: new Map(),
      });
      waiting.add(id);
      return { ok: true, id };
    },

    // Lists what can be taken right now, oldest first. Does not claim anything.
    poll() {
      if (paused) return [];
      return Array.from(waiting, (id) => toItem(records.get(id)));
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (paused) return refuse("paused");

      record.status = "taken";
      record.worker = worker;
      record.lastHeardAt = now();
      waiting.delete(id);
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be absent, "done" or "failed"');
      }
      if (key !== undefined && !isFilled(key)) {
        return refuse("key must be absent or a non-empty string");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "waiting") return refuse("not taken");
      if (record.worker !== worker) return refuse("not held by this worker");

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      // An expired item is never handed to anyone else, so a late report from
      // its worker is safe to accept, and brings the item back.
      if (record.status !== "taken" && record.status !== "expired") {
        return refuse(`already ${record.status}`);
      }

      const at = now();
      record.messages.push({ text, at });
      record.lastHeardAt = at;
      record.status = outcome ?? "taken";
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "done" || record.status === "failed") {
        return refuse(`already ${record.status}`);
      }
      record.status = "cancelled";
      waiting.delete(id);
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
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** a taken item becomes `"expired"` after an hour without a report, so long-running workers should send progress reports. It isn't requeued, because a half-finished coding task may be unsafe to run twice. If the original worker reports late, the report is accepted and the item becomes active or finished again. Waiting items never expire. The hour is my guess, set by `SILENCE_LIMIT_MS`.
- **Pause:** this stops new work from going out. `poll()` returns `[]` and `take()` refuses with `"paused"`. Adding, reporting and cancelling still work, so running workers can finish.
- **Report keys:** `key` makes retries safe. Repeating the same report with the same key succeeds without recording it twice, even after the item is finished. Reusing a key on the same item with different content is refused, so a new report isn't silently lost.
- **Cancel:** this works on waiting, taken and expired items, and cancelling twice is fine. The queue can't interrupt a worker, so the worker finds out when its next report is refused with `"already cancelled"`. The text of that refused report isn't stored.
- **Taking:** only one `take` can succeed per item. A second attempt is refused even from the same worker name, in case two processes share it.

Finished items stay in memory so `get()` can still return their record. A long-lived process will therefore need some way to remove old ones.