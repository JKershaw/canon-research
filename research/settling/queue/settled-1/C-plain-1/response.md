```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back.
//
// Choices made where the spec was open:
// - Reports need text or an outcome. A report with only an outcome records no message.
// - A key is scoped to one item. Repeating a key with the same text and outcome is a
//   no-op that returns ok. Reusing it with different content is refused.
// - While paused, take() is refused and poll() returns []. Add, report, cancel and get
//   still work. Expiry keeps running on the wall clock while paused.
// - cancel() works only on waiting items. Taken, finished and expired items are refused.
// - Expired items are terminal. Their task is free for a new add().
// - Items are never removed, so memory grows with the number of items added.

import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function returning milliseconds");
  }

  const items = new Map();          // id -> internal record (insertion order = age)
  const activeByTask = new Map();   // task -> id of its waiting or taken item
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isText = (v) => typeof v === "string" && v.trim() !== "";

  function release(item) {
    if (activeByTask.get(item.task) === item.id) activeByTask.delete(item.task);
  }

  // Waiting items older than 24h become expired. Run before every operation
  // so the statuses we return are current.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= EXPIRY_MS) {
        item.status = "expired";
        release(item);
      }
    }
  }

  // Copy out, so callers cannot mutate queue state.
  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (!isText(task)) return fail("task required");
    if (!isText(prompt)) return fail("blank prompt");
    if (activeByTask.has(task)) return fail("task already has a waiting or taken item");

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Map(), // idempotency key -> fingerprint of the content it was used with
    });
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === "waiting") waiting.push(view(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not found");
    if (!isText(worker)) return fail("worker required");
    if (paused) return fail("paused");
    if (item.status === "taken") return fail("already taken");
    if (item.status === "expired") return fail("expired");
    if (item.status !== "waiting") return fail(`item is ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, options) {
    sweep();
    const { text, outcome, key } = options ?? {};

    const item = items.get(id);
    if (!item) return fail("not found");
    if (item.worker === null || item.worker !== worker) {
      return fail("not the worker holding this item");
    }
    if (item.status !== "taken" && item.status !== "done" && item.status !== "failed") {
      return fail(`item is ${item.status}`);
    }
    if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("invalid outcome");
    if (text !== undefined && typeof text !== "string") return fail("invalid text");
    if (key !== undefined && typeof key !== "string") return fail("invalid key");

    const hasText = isText(text);
    if (!hasText && outcome === undefined) return fail("empty report");

    // Same key with the same content is a retry. Different content is refused.
    const fingerprint = JSON.stringify([text ?? null, outcome ?? null]);
    if (key !== undefined && item.keys.has(key)) {
      return item.keys.get(key) === fingerprint
        ? { ok: true }
        : fail("key already used with different content");
    }

    if (hasText) {
      item.messages.push({ text, at: now() });
    }
    // The first outcome stands. Later outcomes are ignored, but messages still land.
    if (outcome !== undefined && item.status === "taken") {
      item.status = outcome;
      release(item);
    }
    if (key !== undefined) item.keys.set(key, fingerprint);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not found");
    if (item.status === "taken") return fail("taken items cannot be cancelled");
    if (item.status !== "waiting") return fail(`item is ${item.status}`);

    item.status = "cancelled";
    release(item);
    return { ok: true };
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
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```