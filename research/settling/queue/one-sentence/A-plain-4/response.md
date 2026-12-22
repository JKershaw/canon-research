```js
import { randomUUID } from "node:crypto";

// A taken item whose worker has reported nothing for this long is "expired".
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const records = new Map(); // id -> record, kept after finishing as history
  const waiting = new Set(); // ids in the order they were added
  let paused = false;

  // Callers get copies, so they cannot alter the queue's own state.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  // Expiry is applied when an item is looked up, so no timer is needed.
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

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      // Random ids mean a worker left over from before a restart cannot
      // accidentally report on an unrelated new item.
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

    // Lists what can be taken now, oldest first. Polling claims nothing.
    poll() {
      if (paused) return [];
      return Array.from(waiting, (id) => view(records.get(id)));
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`already ${record.status}`);
      if (paused) return refuse("paused");

      waiting.delete(id);
      record.status = "taken";
      record.worker = worker;
      record.lastHeardAt = now();
      return { ok: true, item: view(record) };
    },

    // Allowed while paused: pausing stops new work, not work under way.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done", "failed" or absent');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string");
      }

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "waiting") return refuse("not taken");
      if (record.worker !== worker) return refuse("not your item");

      // Checked before status, so retrying a final report still succeeds.
      const earlier = key === undefined ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === text && earlier.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      // An expired item is never handed to anyone else, so a late report from
      // its worker is still valid and brings the item back.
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

    // The worker on a cancelled item finds out when its next report is refused.
    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status === "done" || record.status === "failed") {
        return refuse(`already ${record.status}`);
      }
      waiting.delete(id);
      record.status = "cancelled";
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
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** a taken item expires after an hour with no report from its worker. It isn't requeued, because the first agent may have left work half done or may still be running. A late report from that worker is still accepted and revives the item. Waiting items never expire. The limit is `SILENCE_LIMIT_MS`, so raise it if your agents often go quiet for longer.
- **Pause:** `poll()` returns an empty array and `take` is refused. Adding, reporting and cancelling still work.
- **Taking:** an item can be taken only once, even by the same worker, so two processes sharing a name can't both run it.
- **Report keys:** repeating a report with the same key returns `ok` without recording it twice, even after the item is finished. Reusing a key with different text or outcome is refused.
- **Cancelling:** this works on waiting, taken and expired items, and cancelling twice is harmless. New reports on a cancelled item are refused with `"already cancelled"`, which is the worker's signal to stop. The text of a refused report isn't kept.
- **Same task:** several items can share a `task` and be worked on at the same time. The queue treats it only as a label.

Finished items stay in memory as the record, so a very long-running process will need some way to prune them.