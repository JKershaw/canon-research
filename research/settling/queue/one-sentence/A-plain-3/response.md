```js
import { randomUUID } from "node:crypto";

// A prompt nobody has taken after this long is probably stale: the code it
// describes has likely moved on. Time spent paused does not count.
const WAITING_TTL_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isNonBlank = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, in the order added
  let pausedAt = null;
  let pausedTotal = 0;

  // A clock that stands still while the queue is paused.
  const activeTime = () => (pausedAt ?? now()) - pausedTotal;

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  function refresh(record) {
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
    return record ? refresh(record) : null;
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

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isNonBlank(task)) return refuse("task must be a non-empty string");
      if (!isNonBlank(prompt)) return refuse("prompt must be a non-empty string");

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
        addedAt: activeTime(),
        reportsByKey: new Map(),
      });
      return { ok: true, id };
    },

    // Items available to take, oldest first. Polling does not reserve them.
    poll() {
      if (pausedAt !== null) return [];
      const available = [];
      for (const record of records.values()) {
        if (refresh(record).status === "waiting") {
          available.push(snapshot(record));
        }
      }
      return available;
    },

    take(id, worker) {
      if (!isNonBlank(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      // Also refused for the current holder: two processes sharing a name
      // must not both start the work. get(id) shows who holds an item.
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (pausedAt !== null) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    // Allowed while paused, so work already under way can be recorded.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed" when given');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string when given");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) return refuse(`not taken: ${record.status}`);
      if (record.worker !== worker) return refuse("taken by another worker");

      // Checked before status, so that retrying a final report succeeds even
      // though the first attempt already closed the item.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      if (record.status !== "taken") return refuse(`already ${record.status}`);

      record.messages.push({ text, at: now() });
      if (outcome !== undefined) record.status = outcome;
      if (key !== undefined) record.reportsByKey.set(key, { text, outcome });
      return { ok: true };
    },

    // Works on waiting and taken items. A worker holding a cancelled item
    // finds out when its next report is refused.
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "cancelled") return { ok: true };
      if (record.status !== "waiting" && record.status !== "taken") {
        return refuse(`already ${record.status}`);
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
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** Only waiting items expire, after 24 hours, and paused time doesn't count. Change `WAITING_TTL_MS` if that doesn't suit you.
- **Silent workers:** A taken item is never expired or handed to someone else, because the agent may still be running or have left partial changes. If a worker dies, `cancel` the item and add it again.
- **Pausing:** `poll` returns nothing and `take` is refused. `add`, `report` and `cancel` still work.
- **Report keys:** `key` makes retries safe within an item. An identical repeat returns `ok` without a second message, even after the item is finished. Reusing a key with different content is refused.
- **Reports after cancelling:** These are refused with `already cancelled`, which tells the worker to stop, but the text of that report isn't stored.
- **Taking twice:** A second `take` is refused even for the same worker name, so two processes sharing a name can't both start the job.
- **Memory:** Finished items are kept for the life of the queue, since it serves as the record. A long-running process would eventually need a way to prune them.