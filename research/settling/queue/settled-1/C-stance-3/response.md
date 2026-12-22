```javascript
// work-queue.js
//
// In-memory queue that holds prompts for coding agents until a worker takes
// them, and records what each worker reports back.
//
// Choices made where the spec left things open:
// - Pause stops take() from handing out items. add(), report() and expiry
//   keep working, so prompts still pile up and age out while paused.
// - A report with no non-blank text is accepted only if it carries an outcome.
//   Such a report sets the outcome and appends no message.
// - A report key makes retries safe. Repeating the same key with the same text
//   and outcome on the same item is a no-op that returns { ok: true }. Reusing
//   a key with different content is refused.
// - cancel() on an expired item is refused, as with any item that is no longer
//   waiting.
// - Blank tasks are refused, as blank prompts are.

import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const nonBlank = (s) => typeof s === "string" && s.trim() !== "";

export function createQueue({ now = () => Date.now() } = {}) {
  // id -> internal record (includes addedAt and keys, which are never exposed)
  const items = new Map();
  // task -> id of the one item that is currently waiting or taken for that task
  const activeByTask = new Map();
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  // Free the task slot if this record is the one occupying it.
  function release(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expire waiting items that have passed their 24-hour window.
  // Runs at the start of every public method so the state is always current.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
        release(rec);
      }
    }
  }

  // Snapshot handed to callers, so they cannot mutate internal state.
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add({ task, prompt } = {}) {
      sweep();
      if (!nonBlank(task)) return fail("blank task");
      if (!nonBlank(prompt)) return fail("blank prompt");
      if (activeByTask.has(task)) return fail("task already has an item");

      const rec = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Map(),
      };
      items.set(rec.id, rec);
      activeByTask.set(task, rec.id);
      return { ok: true, id: rec.id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const out = [];
      for (const rec of items.values()) {
        if (rec.status === "waiting") out.push(view(rec));
      }
      return out;
    },

    take(id, worker) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      if (!nonBlank(worker)) return fail("invalid worker");

      if (rec.status === "taken") return fail("already taken");
      if (rec.status === "expired") return fail("expired");
      if (rec.status === "cancelled") return fail("cancelled");
      if (rec.status !== "waiting") return fail("already finished");
      if (paused) return fail("paused");

      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      if (!nonBlank(worker)) return fail("invalid worker");
      if (rec.worker !== worker) return fail("not held by worker");

      if (text !== undefined && typeof text !== "string") return fail("invalid text");
      if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("invalid outcome");
      if (key !== undefined && typeof key !== "string") return fail("invalid key");

      const hasText = nonBlank(text);
      if (!hasText && outcome === undefined) return fail("empty report");

      const fingerprint = JSON.stringify([hasText ? text : null, outcome ?? null]);

      // Retries with the same key are harmless. Reusing a key for different
      // content is refused so that a bug cannot silently drop a report.
      if (key !== undefined && rec.keys.has(key)) {
        return rec.keys.get(key) === fingerprint
          ? { ok: true }
          : fail("key reused with different content");
      }

      // Taken, done and failed items accept reports from their worker.
      // Anything else cannot be reported on.
      if (rec.status !== "taken" && rec.status !== "done" && rec.status !== "failed") {
        return fail(`not reportable: ${rec.status}`);
      }

      if (hasText) rec.messages.push({ text, at: now() });

      // The first outcome stands: only a taken item changes status.
      if (outcome !== undefined && rec.status === "taken") {
        rec.status = outcome;
        release(rec);
      }

      if (key !== undefined) rec.keys.set(key, fingerprint);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail("not found");
      if (rec.status !== "waiting") return fail(`not waiting: ${rec.status}`);

      rec.status = "cancelled";
      release(rec);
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
      sweep();
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```