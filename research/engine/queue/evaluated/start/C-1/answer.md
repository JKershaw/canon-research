```javascript
/**
 * In-memory work queue for prompts handed to coding agents.
 *
 * Lifecycle:
 *   add -> waiting -> take -> taken -> report(outcome) -> done | failed
 *                                  \-> lease runs out -> expired
 *   cancel moves a waiting or taken item to cancelled.
 *
 * Choices made where the spec was open:
 * - Ids are sequential strings ("1", "2", ...) assigned in add order.
 * - poll() is a peek. It returns copies of waiting items in FIFO order and claims nothing.
 * - A taken item holds a lease of `leaseMs` (default 15 minutes). If the worker has not
 *   reported a final outcome by then, the item becomes "expired". Expired items are not
 *   re-queued, because the original worker may still be running and could duplicate the work.
 * - pause() stops poll() and take() from handing out work. add(), report() and cancel()
 *   keep working so in-flight work can still be recorded.
 * - report() without an outcome records a progress message and leaves the item taken.
 * - report() with a `key` is idempotent for the same item and worker: repeating a key is a
 *   no-op success, so a retried request does not duplicate messages.
 * - Every method returns copies, so callers cannot mutate queue state directly.
 * - Refusals return { ok: false, reason } with a short code. Only invalid constructor
 *   options throw.
 */

const fail = (reason) => ({ ok: false, reason });
const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now = Date.now, leaseMs = 15 * 60 * 1000 } = {}) {
  if (typeof now !== "function") throw new TypeError("now must be a function");
  if (!Number.isFinite(leaseMs) || leaseMs <= 0) {
    throw new RangeError("leaseMs must be a positive number");
  }

  const items = new Map(); // id -> internal record (Map keeps insertion order)
  let seq = 0;
  let paused = false;

  // Move taken items whose lease has run out to "expired".
  function expireLeases(t) {
    for (const rec of items.values()) {
      if (rec.status === "taken" && rec.leaseUntil <= t) {
        rec.status = "expired";
        rec.leaseUntil = null;
      }
    }
  }

  // Read the clock once and apply expirations. Returns the time used.
  function refresh() {
    const t = now();
    expireLeases(t);
    return t;
  }

  // Public copy of an item. Internal fields (leaseUntil, keys) are not exposed.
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

  function add(input) {
    const task = input?.task;
    const prompt = input?.prompt;
    if (!nonEmpty(task)) return fail("task_required");
    if (!nonEmpty(prompt)) return fail("prompt_required");

    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      leaseUntil: null,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    refresh();
    if (paused) return [];
    const out = [];
    for (const rec of items.values()) {
      if (rec.status === "waiting") out.push(view(rec));
    }
    return out;
  }

  function take(id, worker) {
    const t = refresh();
    if (!nonEmpty(worker)) return fail("worker_required");
    if (paused) return fail("paused");

    const rec = items.get(id);
    if (!rec) return fail("not_found");
    if (rec.status !== "waiting") return fail("not_waiting");

    rec.status = "taken";
    rec.worker = worker;
    rec.leaseUntil = t + leaseMs;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, input) {
    const text = input?.text;
    const outcome = input?.outcome;
    const key = input?.key;

    if (typeof text !== "string") return fail("text_required");
    if (outcome != null && outcome !== "done" && outcome !== "failed") {
      return fail("bad_outcome");
    }
    if (key !== undefined && key !== null && typeof key !== "string") {
      return fail("bad_key");
    }
    if (!nonEmpty(worker)) return fail("worker_required");

    const t = refresh();
    const rec = items.get(id);
    if (!rec) return fail("not_found");

    // A repeated key from the same worker is a successful no-op.
    if (key != null && rec.keys.has(key) && rec.worker === worker) {
      return { ok: true };
    }

    if (rec.status !== "taken") return fail("not_taken");
    if (rec.worker !== worker) return fail("wrong_worker");

    rec.messages.push({ text, at: t });
    if (key != null) rec.keys.add(key);

    if (outcome != null) {
      rec.status = outcome;
      rec.leaseUntil = null;
    }
    return { ok: true };
  }

  function cancel(id) {
    refresh();
    const rec = items.get(id);
    if (!rec) return fail("not_found");
    if (rec.status !== "waiting" && rec.status !== "taken") {
      return fail(`already_${rec.status}`);
    }

    rec.status = "cancelled";
    rec.leaseUntil = null;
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
    refresh();
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```