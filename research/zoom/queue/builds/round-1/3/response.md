```js
import { randomUUID } from "node:crypto";

// A prompt nobody has taken after this long is probably stale, so it expires
// rather than surprising someone. Time spent paused does not count.
export const WAITING_TTL_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isNonBlank = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  // Insertion order is queue order: Maps iterate oldest first.
  const records = new Map();

  let pausedAt = null; // time the current pause began, or null when running
  let pausedTotal = 0; // total length of finished pauses

  // A clock that stands still while the queue is paused.
  const activeTime = () => (pausedAt ?? now()) - pausedTotal;

  function expireIfStale(record) {
    if (
      record.status === "waiting" &&
      activeTime() - record.addedAt >= WAITING_TTL_MS
    ) {
      record.status = "expired";
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? expireIfStale(record) : null;
  }

  // Callers get copies, so they cannot alter the queue's own state.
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
      if (typeof task !== "string") return refuse("task must be a string");
      if (!isNonBlank(prompt)) {
        return refuse("prompt must be a non-empty string");
      }

      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: activeTime(),
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    // Items available to take, oldest first. Empty while paused.
    // Polling does not reserve anything; only take() does.
    poll() {
      if (pausedAt !== null) return [];
      const available = [];
      for (const record of records.values()) {
        if (expireIfStale(record).status === "waiting") {
          available.push(toItem(record));
        }
      }
      return available;
    },

    take(id, worker) {
      if (!isNonBlank(worker)) {
        return refuse("worker must be a non-empty string");
      }
      const record = find(id);
      if (!record) return refuse("not found");
      // Refused even for the current holder: two processes sharing a name
      // must not both run the same prompt.
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      if (pausedAt !== null) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    // Works while paused, so that running workers can finish.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed" when given');
      }
      if (key !== undefined && !isNonBlank(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) return refuse(`item is ${record.status}`);
      if (record.worker !== worker) {
        return refuse("item was taken by another worker");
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

    // Cancelling a taken item cannot stop its worker directly; the worker
    // finds out when its next report is refused.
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

- **Expiry:** Only waiting items expire, after 24 hours (`WAITING_TTL_MS`), and paused time doesn't count.
- **Vanished workers:** A taken item stays `"taken"` until it is reported on or cancelled. It is never handed out again automatically, because a slow agent looks the same as a dead one and two agents could end up running the same prompt.
- **Pause:** While paused, `poll()` returns nothing and `take()` is refused. Adding, reporting and cancelling still work.
- **Reports:** Only the worker that took the item can report on it. A report without an outcome is a progress message, and `"done"` or `"failed"` closes the item.
- **`key`:** This makes retries safe. Repeating the same report with the same key succeeds without recording it twice, even after the item has closed. Reusing a key for different content is refused, so no report is silently lost.
- **Cancel:** You can cancel waiting or taken items, and cancelling twice is harmless. New reports on a cancelled item are refused with `"item is cancelled"`, which tells the worker to stop, but the text of those reports is not kept.

Finished items stay in memory so `get()` can still return their record. A long-running process would eventually need a way to remove old ones.