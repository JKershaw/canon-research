```js
import { randomUUID } from "node:crypto";

// A prompt nobody has taken after this long is probably stale, so it expires
// instead of being run against a codebase that has moved on. Time spent paused
// does not count.
const WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = ["done", "failed"];

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  let pausedAt = null;
  let pausedTotal = 0;

  // Time that stands still while the queue is paused.
  const activeTime = () => (pausedAt ?? now()) - pausedTotal;

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  function refresh(record) {
    if (
      record.status === "waiting" &&
      activeTime() - record.queuedAt >= WAIT_LIMIT_MS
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

      // Random ids mean a worker left over from before a restart cannot
      // report on an unrelated new item.
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        queuedAt: activeTime(),
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    // Items that can be taken now, oldest first. Empty while paused.
    poll() {
      if (pausedAt !== null) return [];
      return [...records.values()]
        .filter((record) => refresh(record).status === "waiting")
        .map(toItem);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("no such item");
      if (record.status === "taken") {
        // Refused even for the holder: two processes sharing a name must not
        // both run the prompt. A holder that lost the reply can use get(id).
        return refuse(
          record.worker === worker
            ? "already taken by you"
            : "already taken by another worker",
        );
      }
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (pausedAt !== null) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    // Works while paused, so running work can still finish.
    report(id, worker, input) {
      const { text, outcome: rawOutcome, key: rawKey } = input ?? {};
      const outcome = rawOutcome ?? null;
      const key = rawKey ?? null;

      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && !OUTCOMES.includes(outcome)) {
        return refuse('outcome must be absent, "done" or "failed"');
      }
      if (key !== null && !isFilled(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const record = find(id);
      if (!record) return refuse("no such item");
      if (record.worker === null) {
        return refuse(`item was never taken; it is ${record.status}`);
      }
      if (record.worker !== worker) {
        return refuse("item is held by another worker");
      }

      // A repeated key is a retry. This is checked before status so that
      // retrying a final report succeeds.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier && (earlier.text !== text || earlier.outcome !== outcome)) {
        return refuse("key was already used for a different report");
      }

      if (!earlier) {
        if (OUTCOMES.includes(record.status)) {
          return refuse(`item is already ${record.status}`);
        }
        record.messages.push({ text, at: now() });
        if (key !== null) record.reportsByKey.set(key, { text, outcome });
      }

      // Keep what the worker said, since it may describe changes already made,
      // but refuse so that the worker learns it should stop.
      if (record.status === "cancelled") {
        return refuse("item was cancelled, stop work; message was recorded");
      }

      if (!earlier && outcome !== null) record.status = outcome;
      return { ok: true };
    },

    // Cancelling twice is fine. Finished and expired items keep their status.
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("no such item");
      if (record.status === "cancelled") return { ok: true };
      if (record.status !== "waiting" && record.status !== "taken") {
        return refuse(`item is already ${record.status}`);
      }
      record.status = "cancelled";
      return { ok: true };
    },

    pause() {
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

- **Expiry:** an item nobody takes within 24 hours becomes `"expired"`. Paused time doesn't count, so a long pause won't wipe out the backlog. The limit is the constant at the top.
- **Silent workers:** a taken item never expires or goes back to waiting, because the queue can't tell a slow worker from a dead one, and running a prompt twice could do damage. If a worker dies, cancel the item and add it again.
- **Pause:** `poll()` returns nothing and `take()` refuses. Adding, reporting and cancelling still work.
- **Cancelling taken work:** the queue can't stop a running worker. Its next report is refused with a reason telling it to stop, but **the text is still recorded**, since it may describe changes already made. This is the one refusal that also changes the item.
- **Report keys:** repeating a key with the same content succeeds without adding a second message, even after the item is finished. Reusing a key with different content is refused, so nothing is silently dropped. Keys apply per item.
- **Who can report:** only the worker that took the item, and not after it is done or failed. Names are taken on trust, so this catches mistakes rather than impersonation.

Everything is kept in memory for the life of the process, so a restart loses the queue and its record, and finished items are never removed.