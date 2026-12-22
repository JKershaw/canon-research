```js
import { randomUUID } from "node:crypto";

// A prompt nobody takes for this long expires rather than running against a
// codebase that has moved on. Time spent paused does not count.
const MAX_WAIT_MS = 24 * 60 * 60 * 1000;

// A taken item whose worker is silent for this long expires. It is never handed
// to another worker automatically: the first may have half-finished, or may
// still be running. If that worker does report later, the report is accepted.
const MAX_SILENCE_MS = 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === "string" && value.trim() !== "";

// Callers get copies, so they cannot change the queue's own state.
const view = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const items = new Map(); // every item, by id
  const waiting = new Map(); // waiting items only, oldest first

  let pausedAt = null; // null when running
  let pausedTotal = 0; // length of all completed pauses

  // A clock that stands still while the queue is paused.
  const runningTime = () => (pausedAt ?? now()) - pausedTotal;

  // Expiry is applied whenever an item is looked at, so no timers are needed.
  function expireIfDue(item) {
    const overdue =
      (item.status === "waiting" &&
        runningTime() - item.waitingSince >= MAX_WAIT_MS) ||
      (item.status === "taken" && now() - item.heardAt >= MAX_SILENCE_MS);
    if (overdue) {
      item.status = "expired";
      waiting.delete(item.id);
    }
  }

  function find(id) {
    const item = items.get(id);
    if (item) expireIfDue(item);
    return item;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return refuse("task must be a string");
      if (!isName(prompt)) return refuse("prompt must be a non-empty string");

      const item = {
        // Random rather than counted: after a restart, a leftover worker's id
        // must not match some new item.
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        waitingSince: runningTime(),
        heardAt: null,
        reportsByKey: new Map(),
      };
      items.set(item.id, item);
      waiting.set(item.id, item);
      return { ok: true, id: item.id };
    },

    // Items that can be taken right now, oldest first. Empty while paused.
    poll() {
      if (pausedAt !== null) return [];
      for (const item of waiting.values()) expireIfDue(item);
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      if (!isName(worker)) return refuse("worker must be a non-empty string");
      const item = find(id);
      if (!item) return refuse("not found");

      // The holder asking again has probably lost the first response.
      if (item.status === "taken" && item.worker === worker) {
        item.heardAt = now();
        return { ok: true, item: view(item) };
      }
      if (item.status !== "waiting") return refuse(`already ${item.status}`);
      if (pausedAt !== null) return refuse("paused");

      item.status = "taken";
      item.worker = worker;
      item.heardAt = now();
      waiting.delete(id);
      return { ok: true, item: view(item) };
    },

    // Works while paused: pausing stops new work, not work under way.
    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (!isName(worker)) return refuse("worker must be a non-empty string");
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be absent, "done" or "failed"');
      }
      if (key !== undefined && !isName(key)) {
        return refuse("key must be a non-empty string when given");
      }

      const item = find(id);
      if (!item) return refuse("not found");
      if (item.worker !== worker) return refuse("not taken by this worker");

      const open = item.status === "taken" || item.status === "expired";

      // Checked before status, so that retrying a final report succeeds.
      const earlier = key === undefined ? undefined : item.reportsByKey.get(key);
      if (earlier) {
        if (earlier.text !== text || earlier.outcome !== outcome) {
          return refuse("key already used for a different report");
        }
        if (open) {
          item.status = "taken";
          item.heardAt = now();
        }
        return { ok: true };
      }

      if (!open) return refuse(`already ${item.status}`);

      const at = now();
      item.messages.push({ text, at });
      item.heardAt = at;
      item.status = outcome ?? "taken";
      if (key !== undefined) item.reportsByKey.set(key, { text, outcome });
      return { ok: true };
    },

    // The queue cannot interrupt a worker. One holding a cancelled item finds
    // out when its next new report is refused with "already cancelled".
    cancel(id) {
      const item = find(id);
      if (!item) return refuse("not found");
      if (item.status === "done" || item.status === "failed") {
        return refuse(`already ${item.status}`);
      }
      item.status = "cancelled";
      waiting.delete(id);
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
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** An item expires after 24 hours waiting, not counting paused time, or after 1 hour without word from its worker. Both limits are my guesses, set as constants at the top. Workers on long jobs should send progress reports to stay inside the hour.
- **Dead workers:** An expired item is never handed to someone else, because running a coding prompt twice can do damage. To retry it, `add` it again. If the original worker was only slow, its late report still counts and reopens or finishes the item.
- **Retries:** The worker holding an item can `take` it again and get the same answer, so worker names must be unique per running process. Repeating a report with the same `key` returns `ok` without recording it twice. Reusing a key for different content is refused.
- **Pause:** While paused, `poll` returns nothing and new takes are refused. Workers can still report on items they already hold.
- **Cancel:** You can cancel waiting, taken or expired items, and cancelling twice is fine. New reports on a cancelled item are refused and not recorded, so workers should treat `"already cancelled"` as the signal to stop.

**Before you run this in production:** finished items are kept forever because they are the record, so memory grows until the process restarts, and a restart loses everything. A long-lived service will need a retention rule or storage behind it.