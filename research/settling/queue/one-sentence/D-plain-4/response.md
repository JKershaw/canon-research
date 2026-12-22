```js
// Work queue: holds prompts for coding agents until a worker takes them and
// keeps a record of what each worker reported.
//
// Behaviour where the definition left things open:
//
// - Expiry is terminal and comes from two clocks. A waiting item expires if no
//   worker takes it within `waitingTtlMs`. A taken item expires if its worker
//   stays silent for `leaseMs`; every accepted report renews the lease. An
//   expired item is never handed out again, so a prompt cannot end up being
//   run by two agents at once.
// - While paused, poll() returns nothing and take() refuses. add, report,
//   cancel and get still work, so workers that already hold items can finish.
//   Time spent paused does not count against a waiting item's expiry.
// - take() by the worker that already holds the item succeeds again, so a
//   worker that lost the first answer can retry safely.
// - report() with a `key` that this item has already accepted returns ok
//   without recording anything twice, even if the item has since finished.
// - cancel() works on waiting and taken items, and succeeds again on an
//   already-cancelled one. The holder's next report is refused with
//   "cancelled", which tells it to stop.
// - Items returned to callers are copies; changing them does not change the
//   queue.
// - Finished items are kept for the life of the queue, as the record.

const DEFAULT_WAITING_TTL_MS = 24 * 60 * 60 * 1000; // untaken for a day
const DEFAULT_LEASE_MS = 30 * 60 * 1000; // worker silent for half an hour

const refuse = (reason) => ({ ok: false, reason });

function checkDuration(value, name) {
  if (typeof value !== "number" || Number.isNaN(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive number (Infinity disables it)`);
  }
}

export function createQueue({
  now,
  waitingTtlMs = DEFAULT_WAITING_TTL_MS,
  leaseMs = DEFAULT_LEASE_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }
  checkDuration(waitingTtlMs, "waitingTtlMs");
  checkDuration(leaseMs, "leaseMs");

  const items = new Map(); // id -> record, everything ever added
  const active = new Set(); // waiting or taken records, in the order added
  let seq = 0;
  let pausedAt = null; // time of pause, or null when running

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

  function finish(rec, status) {
    rec.status = status;
    active.delete(rec);
  }

  // Apply any expiries that are due. Called at the start of every operation
  // so callers never see a stale status.
  function sweep(t) {
    for (const rec of active) {
      if (rec.status === "waiting" && pausedAt !== null) continue;
      if (t >= rec.deadline) finish(rec, "expired");
    }
  }

  function add({ task, prompt } = {}) {
    if (typeof task !== "string" || task.length === 0) return refuse("invalid task");
    if (typeof prompt !== "string" || prompt.length === 0) return refuse("invalid prompt");
    const t = now();
    sweep(t);
    const id = String(++seq);
    const rec = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Set(),
      waitingSince: t,
      deadline: t + waitingTtlMs,
    };
    items.set(id, rec);
    active.add(rec);
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (pausedAt !== null) return [];
    const out = [];
    for (const rec of active) {
      if (rec.status === "waiting") out.push(view(rec));
    }
    return out;
  }

  function take(id, worker) {
    if (typeof worker !== "string" || worker.length === 0) return refuse("invalid worker");
    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    if (rec.status === "taken") {
      if (rec.worker === worker) return { ok: true, item: view(rec) };
      return refuse("already taken");
    }
    if (rec.status !== "waiting") return refuse(rec.status);
    if (pausedAt !== null) return refuse("paused");
    rec.status = "taken";
    rec.worker = worker;
    rec.deadline = t + leaseMs;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    if (typeof worker !== "string" || worker.length === 0) return refuse("invalid worker");
    if (text !== undefined && text !== null && typeof text !== "string") {
      return refuse("invalid text");
    }
    if (outcome !== undefined && outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse("invalid outcome");
    }
    if (key !== undefined && key !== null && typeof key !== "string") {
      return refuse("invalid key");
    }
    const hasText = typeof text === "string" && text.length > 0;
    const hasKey = typeof key === "string";
    if (!hasText && !outcome) return refuse("nothing to report");

    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    if (rec.worker === null) {
      return refuse(rec.status === "waiting" ? "not taken" : rec.status);
    }
    if (rec.worker !== worker) return refuse("wrong worker");
    // A repeat of a report we already accepted: say yes, record nothing.
    // Checked before the status so that retrying a final report still works.
    if (hasKey && rec.keys.has(key)) return { ok: true };
    if (rec.status !== "taken") return refuse(rec.status);

    if (hasKey) rec.keys.add(key);
    if (hasText) rec.messages.push({ text, at: t });
    if (outcome) {
      finish(rec, outcome);
    } else {
      rec.deadline = t + leaseMs; // the worker is alive; renew its lease
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    if (rec.status === "cancelled") return { ok: true };
    if (rec.status !== "waiting" && rec.status !== "taken") {
      return refuse(`already ${rec.status}`);
    }
    finish(rec, "cancelled");
    return { ok: true };
  }

  function pause() {
    const t = now();
    sweep(t);
    if (pausedAt === null) pausedAt = t;
    return { ok: true };
  }

  function resume() {
    const t = now();
    if (pausedAt !== null) {
      // Give waiting items back the time they could not have been taken.
      for (const rec of active) {
        if (rec.status === "waiting") {
          rec.deadline += Math.max(0, t - Math.max(pausedAt, rec.waitingSince));
        }
      }
      pausedAt = null;
    }
    sweep(t);
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is complete but untested, since this environment has no way to run code. The choices I made where the spec was open are listed in the comment at the top of the file. The ones most likely to matter to you:

- **Expiry:** a waiting item expires after 24 hours untaken, and a taken item expires after 30 minutes without a report from its worker. Both are final, so the item is not re-queued and no prompt runs twice. Change either through the optional `waitingTtlMs` and `leaseMs` arguments to `createQueue`; `Infinity` turns one off.
- **Pause:** it stops `poll` and `take` only. Workers already holding items can still report, and paused time does not count towards a waiting item's expiry.
- **`key`:** a report whose key the item has already accepted returns `{ ok: true }` and records nothing, so a worker can safely resend a report.
- **Empty reports:** a report needs non-empty `text` or an `outcome`; otherwise it is refused with `"nothing to report"`.

Finished items are never removed, so memory grows with the number of items added over the life of the queue.