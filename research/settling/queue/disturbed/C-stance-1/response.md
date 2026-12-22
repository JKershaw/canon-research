```javascript
// work-queue.js
// In-memory queue that holds prompts for coding agents until a worker takes them,
// and records what each worker reports back.

const DAY_MS = 24 * 60 * 60 * 1000;

const OUTCOMES = new Set(["done", "failed"]);
const FINISHED = new Set(["done", "failed"]);

// Why an item in a given status cannot be taken or cancelled.
const BLOCKED = {
  taken: "already taken",
  done: "finished",
  failed: "finished",
  cancelled: "cancelled",
  expired: "expired",
};

const isText = (v) => typeof v === "string";
const isFilled = (v) => typeof v === "string" && v.trim() !== "";

/**
 * Choices made where the definition left things open:
 *
 * - Release: the 24-hour deadline is still measured from when the item was
 *   added. A released item that is already past its deadline expires at once.
 * - Pause: while paused, take() is refused and poll() returns nothing.
 *   Expiry, report, release and cancel still work.
 * - Cancel: only waiting items can be cancelled. Expired items stay expired.
 * - Reports with no text and no outcome are refused. Text is trimmed, and
 *   blank text is not stored as a message.
 * - Keys are scoped to one item. Reusing a key with identical content is a
 *   no-op that returns ok. Reusing it with different content is refused.
 * - Outcome on an already-finished item is ignored, so the first outcome stands.
 * - Blank task names are refused, since the task is the one-active-item key.
 * - Every method sweeps expired items before acting, so expiry is based only on now().
 */
export function createQueue({ now = () => Date.now() } = {}) {
  if (typeof now !== "function") throw new TypeError("now must be a function");

  // Internal records, keyed by id. Map insertion order is add order.
  const records = new Map();
  let seq = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Move every waiting item past its deadline to "expired".
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t >= rec.expiresAt) {
        rec.status = "expired";
      }
    }
  }

  // Public snapshot of an item. Copies are returned so callers cannot mutate state.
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

  function activeFor(task) {
    for (const rec of records.values()) {
      if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
        return rec;
      }
    }
    return null;
  }

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (!isFilled(task)) return refuse("blank task");
    if (!isFilled(prompt)) return refuse("blank prompt");
    if (activeFor(task)) return refuse("task busy");

    const id = String(++seq);
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      expiresAt: now() + DAY_MS,
      keys: new Map(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const rec of records.values()) {
      if (rec.status === "waiting") waiting.push(view(rec));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (!isFilled(worker)) return refuse("bad worker");
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (paused) return refuse("paused");
    if (rec.status !== "waiting") return refuse(BLOCKED[rec.status] ?? "not waiting");

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, input) {
    sweep();
    const { text, outcome, key } = input ?? {};

    if (!isFilled(worker)) return refuse("bad worker");
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (rec.status !== "taken" && !FINISHED.has(rec.status)) return refuse("not taken");
    if (rec.worker !== worker) return refuse("not holder");

    if (text !== undefined && text !== null && !isText(text)) return refuse("bad text");
    if (key !== undefined && key !== null && !isText(key)) return refuse("bad key");

    const o = outcome ?? null;
    if (o !== null && !OUTCOMES.has(o)) return refuse("bad outcome");

    const body = isText(text) ? text.trim() : "";
    if (body === "" && o === null) return refuse("empty report");

    if (key !== undefined && key !== null) {
      const seen = rec.keys.get(key);
      if (seen) {
        return seen.text === body && seen.outcome === o ? { ok: true } : refuse("key reused");
      }
    }

    const t = now();
    if (body !== "") rec.messages.push({ text: body, at: t });

    // Only a taken item can take an outcome, so the first outcome stands.
    if (o !== null && rec.status === "taken") rec.status = o;

    if (key !== undefined && key !== null) {
      rec.keys.set(key, { text: body, outcome: o });
    }
    return { ok: true };
  }

  function release(id, worker) {
    sweep();
    if (!isFilled(worker)) return refuse("bad worker");
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (rec.status !== "taken") return refuse("not taken");
    if (rec.worker !== worker) return refuse("not holder");

    rec.status = "waiting";
    rec.worker = null;
    sweep(); // Expires at once if the original 24-hour deadline has passed.
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (rec.status !== "waiting") return refuse(BLOCKED[rec.status] ?? "not waiting");

    rec.status = "cancelled";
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
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```