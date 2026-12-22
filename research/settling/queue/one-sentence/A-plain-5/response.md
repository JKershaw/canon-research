```js
import { randomUUID } from "node:crypto";

// A taken item expires after this long without a report from its worker.
const SILENCE_LIMIT_MS = 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now }) {
  const entries = new Map(); // id -> entry, in the order added
  let paused = false;

  // Callers get copies, so they cannot change the queue's own records.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  // Expiry is worked out on access, so no timer is needed.
  const find = (id) => {
    const entry = entries.get(id);
    if (entry?.status === "taken" && now() - entry.lastHeardAt >= SILENCE_LIMIT_MS) {
      entry.status = "expired";
    }
    return entry;
  };

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      const id = randomUUID();
      entries.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        lastHeardAt: null,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    // Items available to take, oldest first. Polling does not reserve anything.
    poll() {
      if (paused) return [];
      return [...entries.values()].filter((entry) => entry.status === "waiting").map(view);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const entry = find(id);
      if (!entry) return refuse("not found");

      // The holder may repeat a take, in case the first response was lost.
      if (entry.status === "taken" && entry.worker === worker) {
        return { ok: true, item: view(entry) };
      }
      if (entry.status !== "waiting") return refuse(`already ${entry.status}`);
      if (paused) return refuse("queue is paused");

      entry.status = "taken";
      entry.worker = worker;
      entry.lastHeardAt = now();
      return { ok: true, item: view(entry) };
    },

    // Reports are accepted while paused, so work in progress can finish.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (text !== undefined && typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") return refuse("key must be a string");
      if (!isFilled(text) && outcome === undefined) return refuse("text or outcome is required");

      const entry = find(id);
      if (!entry) return refuse("not found");
      if (entry.worker === null) {
        return refuse(entry.status === "waiting" ? "not taken" : `already ${entry.status}`);
      }
      if (entry.worker !== worker) return refuse("taken by another worker");

      // A key already accepted for this item marks a retry. This is checked
      // before status so that retrying a final report succeeds.
      if (key !== undefined && entry.keys.has(key)) return { ok: true };

      // An expired item is never given to anyone else, so a late report from
      // its worker is safe to accept, and it revives or finishes the item.
      if (entry.status !== "taken" && entry.status !== "expired") {
        return refuse(`already ${entry.status}`);
      }

      const at = now();
      if (isFilled(text)) entry.messages.push({ text, at });
      if (key !== undefined) entry.keys.add(key);
      entry.lastHeardAt = at;
      entry.status = outcome ?? "taken";
      return { ok: true };
    },

    // Cancelling taken work cannot stop the worker directly. The worker finds
    // out when its next report is refused.
    cancel(id) {
      const entry = find(id);
      if (!entry) return refuse("not found");
      if (OUTCOMES.has(entry.status)) return refuse(`already ${entry.status}`);
      entry.status = "cancelled";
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
      const entry = find(id);
      return entry ? view(entry) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** A taken item becomes `"expired"` after an hour without a report. Change `SILENCE_LIMIT_MS` if your agents work silently for longer. Waiting items never expire.
- **After expiry:** The item isn't offered to another worker, because the first may have already done part of the work. If the original worker reports late, the report is accepted and the item returns to `"taken"` or moves to its outcome. To retry expired work, add it again.
- **Pause:** While paused, `poll()` returns an empty array and new takes are refused. Adding, reporting and cancelling still work, and the expiry clock keeps running.
- **Retries:** A repeated `key` on the same item returns `{ ok: true }` without recording anything twice, even if the item has finished. The same worker can also safely repeat a `take`.
- **Cancel:** Waiting, taken and expired items can be cancelled, but finished ones can't. New reports on a cancelled item are refused with `"already cancelled"`, which tells the worker to stop, and their text isn't recorded.
- **Reports:** Only the worker that took the item can report on it. `text` can be left out if there is an `outcome`.
- **`task`:** This is treated as a plain label, so several items with the same task can be held at once by different workers.

Finished items stay in memory so their records remain available. A long-running process would eventually need a way to remove old ones.