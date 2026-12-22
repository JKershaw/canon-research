```js
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.
//
// Choices where the definition was open:
//
// - Expiry. A waiting item nobody takes within `waitMs` (default 24h) becomes
//   "expired". A taken item whose worker stays silent for `leaseMs` (default
//   30min) also becomes "expired"; it is not handed to a second worker, since
//   running a coding prompt twice is worse than surfacing the stall. Every
//   accepted report renews the lease, so a report with no text and no outcome
//   works as a heartbeat. Both limits are optional extras on createQueue;
//   pass Infinity to disable either.
// - Pausing stops hand-out only: poll() returns [] and take() refuses. add,
//   report, cancel and get keep working, so in-flight work can finish. Time
//   spent paused does not count against a waiting item's `waitMs`.
// - take() is exclusive: once an item is taken, every further take is refused,
//   including one from the same worker name.
// - report() is accepted only from the worker holding the item. `key` makes it
//   retry-safe: repeating a report with the same key and same content returns
//   ok without recording it twice, even after the item has finished. The same
//   key with different content is refused.
// - cancel() works on waiting and taken items, and is ok to repeat. The worker
//   finds out when its next report is refused with "already cancelled".
// - Items returned are snapshots; changing them does not change the queue.
// - Finished items are kept for the life of the queue (they are the record).

const DAY = 24 * 60 * 60 * 1000;
const HALF_HOUR = 30 * 60 * 1000;

export function createQueue({ now, waitMs = DAY, leaseMs = HALF_HOUR } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires now()");
  }

  const items = new Map(); // id -> record, insertion order = age
  const active = new Set(); // records that are waiting or taken
  let seq = 0;
  let pausedAt = null; // time the current pause began, or null

  const refuse = (reason) => ({ ok: false, reason });

  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  const finish = (rec, status) => {
    rec.status = status;
    active.delete(rec);
  };

  // Apply any expiry that is due for this record as of time t.
  const settle = (rec, t) => {
    if (rec.status === "waiting") {
      // While paused, the waiting clock is frozen at the moment of the pause.
      const clock = pausedAt === null ? t : Math.min(t, pausedAt);
      if (clock >= rec.expiresAt) finish(rec, "expired");
    } else if (rec.status === "taken") {
      if (t >= rec.leaseUntil) finish(rec, "expired");
    }
  };

  const lookup = (id, t) => {
    const rec = typeof id === "string" ? items.get(id) : undefined;
    if (rec) settle(rec, t);
    return rec;
  };

  function add(input) {
    const { task, prompt } = input ?? {};
    if (typeof task !== "string") return refuse("bad task");
    if (typeof prompt !== "string") return refuse("bad prompt");
    const t = now();
    const id = String(++seq);
    const rec = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: t,
      expiresAt: t + waitMs,
      leaseUntil: null,
      keys: new Map(), // report key -> { worker, text, outcome }
    };
    items.set(id, rec);
    active.add(rec);
    return { ok: true, id };
  }

  function poll() {
    const t = now();
    const out = [];
    for (const rec of [...active]) {
      settle(rec, t);
      if (pausedAt === null && rec.status === "waiting") out.push(snapshot(rec));
    }
    return out;
  }

  function take(id, worker) {
    if (typeof worker !== "string" || worker === "") return refuse("bad worker");
    const t = now();
    const rec = lookup(id, t);
    if (!rec) return refuse("not found");
    if (rec.status !== "waiting") return refuse(`already ${rec.status}`);
    if (pausedAt !== null) return refuse("paused");
    rec.status = "taken";
    rec.worker = worker;
    rec.leaseUntil = t + leaseMs;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, body) {
    if (typeof worker !== "string" || worker === "") return refuse("bad worker");
    if (body === undefined || body === null) body = {};
    if (typeof body !== "object") return refuse("bad report");
    const text = body.text ?? undefined;
    const outcome = body.outcome ?? undefined;
    const key = body.key ?? undefined;
    if (text !== undefined && typeof text !== "string") return refuse("bad text");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return refuse("bad outcome");
    }
    if (key !== undefined && typeof key !== "string") return refuse("bad key");

    const t = now();
    const rec = lookup(id, t);
    if (!rec) return refuse("not found");

    // A retry of a report that was already applied succeeds without being
    // recorded again, whatever has happened to the item since.
    if (key !== undefined) {
      const seen = rec.keys.get(key);
      if (seen && seen.worker === worker) {
        if (seen.text === text && seen.outcome === outcome) return { ok: true };
        return refuse("key reused");
      }
    }

    if (rec.status === "waiting") return refuse("not taken");
    if (rec.status !== "taken") return refuse(`already ${rec.status}`);
    if (rec.worker !== worker) return refuse("wrong worker");

    if (text !== undefined) rec.messages.push({ text, at: t });
    if (key !== undefined) rec.keys.set(key, { worker, text, outcome });
    if (outcome !== undefined) {
      finish(rec, outcome);
    } else {
      rec.leaseUntil = t + leaseMs;
    }
    return { ok: true };
  }

  function cancel(id) {
    const rec = lookup(id, now());
    if (!rec) return refuse("not found");
    if (rec.status === "cancelled") return { ok: true };
    if (rec.status !== "waiting" && rec.status !== "taken") {
      return refuse(`already ${rec.status}`);
    }
    finish(rec, "cancelled");
    return { ok: true };
  }

  function pause() {
    if (pausedAt === null) pausedAt = now();
    return { ok: true };
  }

  function resume() {
    if (pausedAt === null) return { ok: true };
    const t = now();
    for (const rec of [...active]) {
      settle(rec, t); // still judged against the frozen clock
      if (rec.status === "waiting") {
        // Give back the time this item spent paused.
        const frozenFrom = Math.max(pausedAt, rec.addedAt);
        rec.expiresAt += Math.max(0, t - frozenFrom);
      }
    }
    pausedAt = null;
    return { ok: true };
  }

  function get(id) {
    const rec = lookup(id, now());
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is written but not run, since this environment has no way to execute code. The comment at the top lists the choices I made where the definition was open.

Three of them are most likely to matter to you:

- **Stalled workers expire, they are not requeued.** A taken item whose worker goes silent for 30 minutes becomes `"expired"` rather than going back to `"waiting"`. I chose this because a second agent re-running a half-applied coding prompt seemed worse than a visible stall. A worker on a long job should send a report (even an empty one) to keep its hold.
- **Expiry defaults are my guesses.** Waiting items expire after 24 hours untaken, not counting paused time. Both limits can be changed with optional `waitMs` and `leaseMs` arguments to `createQueue`.
- **Refusal reasons are my wording.** They are `"not found"`, `"paused"`, `"not taken"`, `"wrong worker"`, `"key reused"`, `"already taken"` / `"already done"` and so on, and `"bad task"`-style strings for malformed arguments.