// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== "string" || s.trim() === "";

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue: `now` must be a function returning milliseconds");
  }

  const items = new Map(); // id -> internal record
  const waiting = new Set(); // ids currently waiting, in the order they began waiting
  const activeByTask = new Map(); // task -> id of its waiting/taken item
  let nextId = 1;
  let paused = false;

  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  const deactivate = (rec) => {
    waiting.delete(rec.id);
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  };

  // Mark every waiting item whose 24 hours are up as expired. Called at the
  // start of every method, so the stored status is always current.
  const sweep = (t) => {
    for (const id of waiting) {
      const rec = items.get(id);
      if (t - rec.waitingSince >= DAY_MS) {
        rec.status = "expired";
        deactivate(rec);
      }
    }
  };

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (isBlank(task)) return refuse("invalid_task");
    if (isBlank(prompt)) return refuse("blank_prompt");
    if (activeByTask.has(task)) return refuse("task_active");

    const id = `item-${nextId++}`;
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      waitingSince: t,
      keys: new Map(), // (worker, key) -> content fingerprint
    });
    waiting.add(id);
    activeByTask.set(task, id);
    return ok({ id });
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...waiting].map((id) => snapshot(items.get(id)));
  }

  function take(id, worker) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse("not_found");
    if (isBlank(worker)) return refuse("invalid_worker");
    if (rec.status !== "waiting") return refuse(rec.status); // "taken", "expired", ...
    if (paused) return refuse("paused");

    rec.status = "taken";
    rec.worker = worker;
    waiting.delete(id);
    return ok({ item: snapshot(rec) });
  }

  function report(id, worker, body) {
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return refuse("not_found");
    if (isBlank(worker)) return refuse("invalid_worker");

    const { text, outcome, key } = body ?? {};
    if (text != null && typeof text !== "string") return refuse("invalid_text");
    if (outcome != null && !OUTCOMES.has(outcome)) return refuse("invalid_outcome");
    if (key != null && (typeof key !== "string" || key === "")) return refuse("invalid_key");

    const finished = rec.status === "done" || rec.status === "failed";
    if (rec.status !== "taken" && !finished) return refuse("not_taken");
    if (rec.worker !== worker) return refuse("not_owner");

    const hasText = typeof text === "string" && text.trim() !== "";
    const fingerprint = JSON.stringify([text ?? null, outcome ?? null]);
    const keyId = key != null ? JSON.stringify([worker, key]) : null;

    if (keyId !== null && rec.keys.has(keyId)) {
      // A repeat of an accepted report: acknowledge without recording twice.
      // The same key with different content is a caller bug, so say so.
      return rec.keys.get(keyId) === fingerprint ? ok() : refuse("key_conflict");
    }

    // A report with neither text nor outcome says nothing.
    if (!hasText && outcome == null) return refuse("empty_report");

    if (hasText) rec.messages.push({ text, at: t });
    if (outcome != null && !finished) {
      // The first outcome stands; later ones are ignored.
      rec.status = outcome;
      deactivate(rec);
    }
    if (keyId !== null) rec.keys.set(keyId, fingerprint);
    return ok();
  }

  function release(id, worker) {
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return refuse("not_found");
    if (rec.status !== "taken") return refuse("not_taken");
    if (rec.worker !== worker) return refuse("not_owner");

    rec.status = "waiting";
    rec.worker = null;
    rec.waitingSince = t; // a fresh 24-hour wait, so the item really does wait again
    waiting.add(id);
    return ok();
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse("not_found");
    // Only a waiting item can be cancelled; otherwise the reason is the
    // current status ("taken", "expired", "done", "failed", "cancelled").
    if (rec.status !== "waiting") return refuse(rec.status);

    rec.status = "cancelled";
    deactivate(rec);
    return ok();
  }

  function pause() {
    paused = true;
    return ok();
  }

  function resume() {
    paused = false;
    return ok();
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
