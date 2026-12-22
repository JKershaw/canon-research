```js
import { randomUUID } from "node:crypto";

// A taken item whose worker has been silent this long reads as "expired".
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const no = (reason) => ({ ok: false, reason });
const filled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const records = new Map(); // id -> { item, heardAt, keys }, in insertion order
  let paused = false;

  // Callers get copies. Expiry is worked out on read, so a late report revives the item.
  function view({ item, heardAt }) {
    const copy = structuredClone(item);
    if (item.status === "taken" && now() - heardAt >= SILENCE_LIMIT_MS) {
      copy.status = "expired";
    }
    return copy;
  }

  return {
    add({ task, prompt }) {
      if (typeof task !== "string") return no("task must be a string");
      if (!filled(prompt)) return no("prompt must be a non-empty string");
      // Random ids, so a worker that outlives a restart can't report on the wrong item.
      const id = randomUUID();
      const item = { id, task, prompt, status: "waiting", worker: null, messages: [] };
      records.set(id, { item, heardAt: null, keys: new Set() });
      return { ok: true, id };
    },

    // Items available to take, oldest first.
    poll() {
      if (paused) return [];
      return [...records.values()].filter((r) => r.item.status === "waiting").map(view);
    },

    take(id, worker) {
      const record = records.get(id);
      if (!record) return no("not found");
      if (!filled(worker)) return no("worker must be a non-empty string");
      if (record.item.status !== "waiting") return no(`item is ${view(record).status}`);
      if (paused) return no("queue is paused");
      record.item.status = "taken";
      record.item.worker = worker;
      record.heardAt = now();
      return { ok: true, item: view(record) };
    },

    report(id, worker, { text, outcome, key }) {
      const record = records.get(id);
      if (!record) return no("not found");
      const { item, keys } = record;
      if (item.worker === null || item.worker !== worker) return no("item is not held by this worker");
      // A repeated key is a retry. Check it before status, so retrying a final report succeeds.
      if (key !== undefined && keys.has(key)) return { ok: true };
      if (item.status !== "taken") return no(`item is ${item.status}`);
      if (typeof text !== "string") return no("text must be a string");
      if (![undefined, "done", "failed"].includes(outcome)) {
        return no('outcome must be absent, "done" or "failed"');
      }

      record.heardAt = now();
      item.messages.push({ text, at: record.heardAt });
      if (outcome) item.status = outcome;
      if (key !== undefined) keys.add(key);
      return { ok: true };
    },

    // The worker learns of a cancellation when its next report is refused.
    cancel(id) {
      const record = records.get(id);
      if (!record) return no("not found");
      const { item } = record;
      if (item.status === "done" || item.status === "failed") return no(`item is ${item.status}`);
      item.status = "cancelled";
      return { ok: true };
    },

    // Pausing stops new takes; workers already holding items can still report.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      const record = records.get(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** A taken item becomes `"expired"` after an hour without a report. It isn't handed to another worker, because the first may have left half-finished changes; to rerun it, `add` it again. A late report from the original worker is still accepted. Waiting items never expire. The hour is a guess, so set `SILENCE_LIMIT_MS` above the longest silence you expect from a healthy agent.
- **`key`:** This makes retries safe. Repeating a key on the same item returns `{ ok: true }` and records nothing new.
- **Pause:** `poll()` returns an empty array and `take` is refused, but reports and cancels still work.
- **Cancel:** This works on waiting, taken and expired items, and cancelling twice is fine. Finished items refuse. Any new report on a cancelled item is refused with `"item is cancelled"`, and its text is not kept.

Finished items stay in memory for the life of the queue, since they are the record. A very long-lived process would eventually need a way to remove them.