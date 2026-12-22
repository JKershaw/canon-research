```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back.
//
// Choices made where the spec was open:
// - Expiry is a fixed deadline, 24h after the item was first added. A released
//   item keeps that deadline, so take/release cycles cannot keep a prompt alive.
// - pause() stops take() and makes poll() return nothing. Report, release,
//   cancel and get keep working, and waiting items still expire while paused.
// - A report with no text and no outcome is refused. A report with an outcome
//   but no text records the outcome and adds no message.
// - A report key is scoped to its item. Repeating a key with the same text and
//   outcome is a no-op that returns ok. Reusing a key with different content is
//   refused with "key_conflict". Keys are recorded only for accepted reports.
// - cancel() only works on waiting items. Expired items cannot be cancelled.
// - Tasks are compared after trimming whitespace. Prompts are stored as given.

const TTL_MS = 24 * 60 * 60 * 1000;

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function returning milliseconds");
  }

  /** @type {Map<string, object>} id -> internal record */
  const records = new Map();
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isText = (v) => typeof v === "string";
  const isBlank = (v) => v.trim() === "";
  const isWorker = (w) => isText(w) && !isBlank(w);

  // Expire waiting items whose deadline has passed. Returns the time used,
  // so callers can stamp their own work with the same instant.
  function sweep() {
    const t = now();
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.addedAt >= TTL_MS) {
        r.status = "expired";
      }
    }
    return t;
  }

  // Public copy of a record. Internal bookkeeping stays private.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    const t = sweep();
    if (!isText(task) || isBlank(task)) return fail("blank_task");
    if (!isText(prompt) || isBlank(prompt)) return fail("blank_prompt");

    const name = task.trim();
    for (const r of records.values()) {
      if (r.task === name && (r.status === "waiting" || r.status === "taken")) {
        return fail("task_busy");
      }
    }

    const id = `item-${++seq}`;
    records.set(id, {
      id,
      task: name,
      prompt,
      status: "waiting",
      worker: null,
      addedAt: t,
      messages: [],
      keys: new Map(), // report key -> fingerprint of the content it was used with
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const out = [];
    for (const r of records.values()) {
      if (r.status === "waiting") out.push(view(r));
    }
    return out;
  }

  function take(id, worker) {
    sweep();
    if (!isWorker(worker)) return fail("bad_worker");
    const r = records.get(id);
    if (!r) return fail("not_found");
    if (paused) return fail("paused");
    if (r.status === "taken") return fail("already_taken");
    if (r.status !== "waiting") return fail("not_waiting");

    r.status = "taken";
    r.worker = worker;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text = "", outcome, key } = {}) {
    const t = sweep();
    if (!isWorker(worker)) return fail("bad_worker");
    const r = records.get(id);
    if (!r) return fail("not_found");
    if (r.worker === null) return fail("not_taken");
    if (r.worker !== worker) return fail("not_holder");

    if (!isText(text)) return fail("bad_text");
    const hasOutcome = outcome != null;
    if (hasOutcome && outcome !== "done" && outcome !== "failed") {
      return fail("bad_outcome");
    }
    if (key != null && !isText(key)) return fail("bad_key");

    const hasText = !isBlank(text);
    if (!hasText && !hasOutcome) return fail("empty_report");

    const fingerprint = JSON.stringify([text, hasOutcome ? outcome : null]);
    if (key != null && r.keys.has(key)) {
      return r.keys.get(key) === fingerprint ? { ok: true } : fail("key_conflict");
    }

    if (hasText) r.messages.push({ text, at: t });
    // The first outcome stands. Later outcomes are accepted but do not change status.
    if (hasOutcome && r.status === "taken") r.status = outcome;
    if (key != null) r.keys.set(key, fingerprint);

    return { ok: true };
  }

  function release(id, worker) {
    const t = sweep();
    if (!isWorker(worker)) return fail("bad_worker");
    const r = records.get(id);
    if (!r) return fail("not_found");
    if (r.status !== "taken" || r.worker !== worker) return fail("not_holder");

    r.status = "waiting";
    r.worker = null;
    // The deadline is still fixed at addedAt, so a late release expires at once.
    sweep(t);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = records.get(id);
    if (!r) return fail("not_found");
    if (r.status !== "waiting") {
      return fail(r.status === "taken" ? "taken" : "not_waiting");
    }

    r.status = "cancelled";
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
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```