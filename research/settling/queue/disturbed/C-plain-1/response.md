```javascript
// work-queue.js
//
// In-memory queue that holds prompts for coding agents until a worker takes
// them, and records what each worker reports back.
//
// Choices made where the spec left things open:
// - Reports with no text and no outcome are refused ("empty report").
// - A report key makes a report idempotent for its item. Repeating a key with
//   the same text and outcome returns ok without recording anything again.
//   Reusing a key with different content is refused.
// - Releasing an item restarts its 24-hour waiting clock, so it gets a full day
//   to be taken again.
// - Cancelling an expired item is refused. Cancelling an already cancelled item
//   succeeds.
// - While paused, take() and poll() refuse or return nothing. Reports, releases,
//   cancels and expiry keep working.

import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  const items = new Map();         // id -> internal record (insertion order = add order)
  const activeByTask = new Map();  // task -> id of its waiting or taken item
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isName = (s) => typeof s === "string" && s.trim() !== "";

  // Public snapshot of a record. Copies messages so callers cannot mutate state.
  function view(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Drop the task's slot if this item still owns it.
  function settle(rec) {
    if (activeByTask.get(rec.task) === rec.id) {
      activeByTask.delete(rec.task);
    }
  }

  // Expire waiting items whose 24 hours have passed. Taken items never expire.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t >= rec.waitingSince + DAY_MS) {
        rec.status = "expired";
        settle(rec);
      }
    }
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (!isName(task)) return fail("blank task");
    if (!isName(prompt)) return fail("blank prompt");
    if (activeByTask.has(task)) return fail("task already queued");

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      waitingSince: now(),
      keys: new Map(), // report key -> fingerprint of the content it was first used with
    });
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === "waiting")
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isName(worker)) return fail("bad worker");
    if (paused) return fail("paused");

    const rec = items.get(id);
    if (!rec) return fail("not found");

    switch (rec.status) {
      case "waiting":
        break;
      case "taken":
        return fail("already taken");
      case "expired":
        return fail("expired");
      default:
        return fail("not waiting");
    }

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, { text = "", outcome, key } = {}) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail("not found");
    if (!isName(worker)) return fail("bad worker");

    // Only the worker who took the item may report on it, before or after it finishes.
    if (rec.worker !== worker) return fail("not holder");

    if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("bad outcome");
    if (typeof text !== "string") return fail("bad text");
    if (key !== undefined && typeof key !== "string") return fail("bad key");
    if (text.trim() === "" && outcome === undefined) return fail("empty report");

    const fingerprint = JSON.stringify([text, outcome ?? null]);
    if (key !== undefined && rec.keys.has(key)) {
      return rec.keys.get(key) === fingerprint
        ? { ok: true }
        : fail("key reused with different content");
    }

    if (text.trim() !== "") {
      rec.messages.push({ text, at: now() });
    }

    // The first outcome stands. Later outcomes are recorded only as messages
    // (if they have text) and do not change the status.
    if (outcome !== undefined && rec.status === "taken") {
      rec.status = outcome;
      settle(rec);
    }

    if (key !== undefined) {
      rec.keys.set(key, fingerprint);
    }
    return { ok: true };
  }

  function release(id, worker) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail("not found");
    if (rec.status !== "taken") return fail("not taken");
    if (rec.worker !== worker) return fail("held by another worker");

    rec.status = "waiting";
    rec.worker = null;
    rec.waitingSince = now();
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail("not found");

    switch (rec.status) {
      case "waiting":
        rec.status = "cancelled";
        settle(rec);
        return { ok: true };
      case "cancelled":
        return { ok: true };
      case "taken":
        return fail("taken");
      case "expired":
        return fail("expired");
      default:
        return fail("finished");
    }
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep();
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```