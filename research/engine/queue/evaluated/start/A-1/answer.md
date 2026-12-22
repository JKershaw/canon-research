```js
import { randomUUID } from "node:crypto";

// A prompt nobody has taken after this long is probably out of date.
// Time spent paused does not count towards it.
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = new Set([undefined, "done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const records = new Map(); // id -> record, oldest first
  let pausedAt = null; // null while running
  let pausedTotal = 0;

  // A clock that stands still while the queue is paused.
  const runningTime = () => (pausedAt ?? now()) - pausedTotal;

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  function refresh(record) {
    if (
      record.status === "waiting" &&
      runningTime() - record.queuedAt >= MAX_WAIT_MS
    ) {
      record.status = "expired";
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot change the queue's own state.
  const toItem = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids, so a worker left over from an earlier process cannot
      // report against an unrelated item in this one.
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        queuedAt: runningTime(),
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    // Items available to take now, oldest first. Polling does not reserve them.
    poll() {
      if (pausedAt !== null) return [];
      return [...records.values()]
        .filter((record) => refresh(record).status === "waiting")
        .map(toItem);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");

      if (record.status === "taken") {
        // The holder asking again is a retry, so give it the same answer.
        return record.worker === worker
          ? { ok: true, item: toItem(record) }
          : refuse("already taken by another worker");
      }
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (pausedAt !== null) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    // Allowed while paused, so work already under way can finish.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      if (typeof text !== "string") return refuse("text must be a string");
      if (!OUTCOMES.has(outcome)) {
        return refuse('outcome must be absent, "done" or "failed"');
      }
      if (key !== undefined && !isFilled(key)) {
        return refuse("key must be absent or a non-empty string");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) return refuse(`item is ${record.status}`);
      if (record.worker !== worker) {
        return refuse("item belongs to another worker");
      }

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key was already used for a different report");
      }
      if (record.status !== "taken") return refuse(`item is ${record.status}`);

      record.messages.push({ text, at: now() });
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      if (outcome !== undefined) record.status = outcome;
      return { ok: true };
    },

    // A worker holding the item finds out when its next new report is refused.
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "cancelled") return { ok: true };
      if (record.status !== "waiting" && record.status !== "taken") {
        return refuse(`item is ${record.status}`);
      }
      record.status = "cancelled";
      return { ok: true };
    },

    pause() {
      // Pausing twice must not move the start of the pause.
      if (pausedAt === null) pausedAt = now();
      return { ok: true };
    },

    resume() {
      if (pausedAt !== null) {
        pausedTotal += now() - pausedAt;
        pausedAt = null;
      }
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

- **Expiry:** an item expires after 24 hours of waiting, not counting time spent paused. Change `MAX_WAIT_MS` to adjust this.
- **Silent workers:** taken items never expire, because the queue can't tell a slow agent from a dead one. If a worker disappears, `cancel` the item and add it again.
- **Pausing:** `poll()` returns nothing and new takes are refused. Adding, reporting and cancelling still work.
- **Retries:**
  - Taking an item you already hold returns it again, so each concurrent worker needs its own name.
  - Repeating a report with the same `key` succeeds without recording it twice, even after the item has finished.
  - Reusing a key for different content is refused, so a report isn't silently lost.
- **Cancelling:** you can cancel waiting or taken items. The worker's next new report is refused with `"item is cancelled"`, and its text isn't recorded.
- **Same `task`:** several items can share a `task` and be taken at the same time. The queue treats it as a label, not a lock.
- **Memory:** finished items are kept as the record, so memory grows for as long as the queue exists.