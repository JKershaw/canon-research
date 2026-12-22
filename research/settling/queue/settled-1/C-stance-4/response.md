```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.
//
// Choices made where the spec left things open:
// - Expiry is applied lazily. Every method first sweeps waiting items whose
//   age has reached 24h. An item expires at exactly 24h (>=).
// - pause() stops take() (refused with "paused") and makes poll() return [].
//   Expiry keeps running while paused, and add() and report() still work.
// - Reports without text are allowed only when they carry an outcome.
//   A report with neither text nor outcome is refused as "empty_report".
// - Keys are scoped to one item. Repeating a key with the same text and
//   outcome is a no-op that returns ok. Reusing a key with different content
//   is refused as "key_conflict". Keys are never exposed on items.
// - Reports on a finished item are recorded as messages. Their outcome is
//   ignored, so the first outcome stands.
// - cancel() works only on waiting items. Cancelling an expired item is refused.
// - Size limits guard memory: task, worker and prompt lengths, report text
//   length, and a cap on messages per item.
// - Returned items are copies, so callers cannot alter queue state directly.
// - Worker names are not authenticated. The queue only checks that a report
//   comes from the worker name recorded on the item.

import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TASK = 200;
const MAX_PROMPT = 100_000;
const MAX_WORKER = 100;
const MAX_TEXT = 10_000;
const MAX_MESSAGES = 500;
const OUTCOMES = new Set(["done", "failed"]);

const fail = (reason) => ({ ok: false, reason });

function checkNonBlank(value, max, name) {
  if (typeof value !== "string") return `invalid_${name}`;
  if (value.trim() === "") return `blank_${name}`;
  if (value.length > max) return `${name}_too_long`;
  return null;
}

function view(item) {
  return { ...item, messages: item.messages.map((m) => ({ ...m })) };
}

export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // id -> { item, addedAt, keys: Map<key, fingerprint> }
  const records = new Map();
  let paused = false;

  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.item.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.item.status = "expired";
      }
    }
  }

  function add({ task, prompt } = {}) {
    sweep();

    const taskErr = checkNonBlank(task, MAX_TASK, "task");
    if (taskErr) return fail(taskErr);
    const promptErr = checkNonBlank(prompt, MAX_PROMPT, "prompt");
    if (promptErr) return fail(promptErr);

    for (const rec of records.values()) {
      const s = rec.item.status;
      if (rec.item.task === task && (s === "waiting" || s === "taken")) {
        return fail("task_active");
      }
    }

    const id = randomUUID();
    records.set(id, {
      item: {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
      },
      addedAt: now(),
      keys: new Map(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const out = [];
    for (const rec of records.values()) {
      if (rec.item.status === "waiting") out.push(view(rec.item));
    }
    return out;
  }

  function take(id, worker) {
    sweep();

    const rec = records.get(id);
    if (!rec) return fail("not_found");

    const workerErr = checkNonBlank(worker, MAX_WORKER, "worker");
    if (workerErr) return fail(workerErr);

    switch (rec.item.status) {
      case "waiting":
        break;
      case "taken":
        return fail("already_taken");
      case "expired":
        return fail("expired");
      default:
        return fail("not_waiting");
    }

    if (paused) return fail("paused");

    rec.item.status = "taken";
    rec.item.worker = worker;
    return { ok: true, item: view(rec.item) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();

    const rec = records.get(id);
    if (!rec) return fail("not_found");

    const workerErr = checkNonBlank(worker, MAX_WORKER, "worker");
    if (workerErr) return fail(workerErr);

    const item = rec.item;
    const finished = item.status === "done" || item.status === "failed";
    const holds = item.status === "taken" || finished;
    if (!holds || item.worker !== worker) return fail("not_held");

    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && !OUTCOMES.has(outcome)) return fail("invalid_outcome");

    if (text !== undefined && text !== null && typeof text !== "string") {
      return fail("invalid_text");
    }
    const body = typeof text === "string" ? text : "";
    if (body.length > MAX_TEXT) return fail("text_too_long");

    if (key !== undefined && key !== null && typeof key !== "string") {
      return fail("invalid_key");
    }

    if (!hasOutcome && body.trim() === "") return fail("empty_report");

    const hasKey = key !== undefined && key !== null;
    const fingerprint = JSON.stringify([body, hasOutcome ? outcome : null]);
    if (hasKey && rec.keys.has(key)) {
      return rec.keys.get(key) === fingerprint ? { ok: true } : fail("key_conflict");
    }

    if (item.messages.length >= MAX_MESSAGES) return fail("too_many_messages");

    item.messages.push({ text: body, at: now() });
    if (hasOutcome && item.status === "taken") {
      item.status = outcome;
    }
    if (hasKey) rec.keys.set(key, fingerprint);
    return { ok: true };
  }

  function cancel(id) {
    sweep();

    const rec = records.get(id);
    if (!rec) return fail("not_found");

    const s = rec.item.status;
    if (s !== "waiting") {
      return fail(s === "taken" ? "already_taken" : "not_waiting");
    }

    rec.item.status = "cancelled";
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
    const rec = records.get(id);
    return rec ? view(rec.item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```