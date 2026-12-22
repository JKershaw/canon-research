```javascript
// Work queue: in-memory hand-off of prompts to coding-agent workers,
// with a record of what each worker reported.
//
// Design choices (where the spec left things open):
// - Leases: a worker that takes an item holds it for `leaseMs`. Each report
//   from the holder renews the lease. If the lease lapses, the item returns
//   to "waiting" so a crashed or stuck worker can't block it forever.
// - Attempts: each take counts as an attempt. After `maxAttempts` lapsed
//   leases, the item is "expired" instead of being requeued again.
// - Waiting TTL: an item that sits in "waiting" for `waitMs` is "expired".
// - Stale workers: once a lease lapses, the previous holder's reports are
//   refused, so a late worker cannot overwrite the work of its replacement.
// - Idempotency: a report with a `key` that this item has already recorded
//   is accepted as a no-op, so retries are safe.
// - Pause: stops take() and poll(). Adding, reporting, and cancelling still
//   work. Leases keep running while paused.
// - Bounds: task, prompt, text, key and worker sizes are capped, and so are
//   messages per item and active items per queue. Terminal items are dropped
//   after `retainMs`, so memory stays bounded.
// - Ids are random UUIDs, so they can't be guessed or ordered.
// - Every value returned is a copy, so callers cannot mutate queue state.
// - Methods never throw on bad input. They return { ok: false, reason }.
//   Only a bad `now` or bad options throw, since those are programmer errors.
// - Worker names are self-asserted. This guards against accidents and
//   mistakes, not against a hostile caller inside the same process.

import { randomUUID } from "node:crypto";

const MAX = {
  task: 200,
  prompt: 100_000,
  text: 10_000,
  key: 200,
  worker: 100,
  messages: 200,
  active: 1_000,
};

const TERMINAL = new Set(["done", "failed", "cancelled", "expired"]);

const ok = (extra) => ({ ok: true, ...extra });
const fail = (reason) => ({ ok: false, reason });

const nonBlank = (v, max) =>
  typeof v === "string" && v.trim().length > 0 && v.length <= max;

export function createQueue({
  now,
  leaseMs = 10 * 60_000,
  waitMs = 24 * 60 * 60_000,
  retainMs = 7 * 24 * 60 * 60_000,
  maxAttempts = 3,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue: `now` must be a function");
  }
  for (const [name, v] of Object.entries({ leaseMs, waitMs, retainMs, maxAttempts })) {
    if (!Number.isFinite(v) || v <= 0) {
      throw new TypeError(`createQueue: \`${name}\` must be a positive number`);
    }
  }

  // id -> internal record. Map keeps insertion order, which gives FIFO polling.
  const items = new Map();
  let paused = false;

  const clock = () => {
    const t = now();
    if (typeof t !== "number" || !Number.isFinite(t)) {
      throw new TypeError("createQueue: `now()` must return a finite number");
    }
    return t;
  };

  // Apply time-based transitions. Runs at the start of every method, so the
  // queue needs no timers.
  function sweep(t) {
    for (const [id, it] of items) {
      if (it.status === "taken" && t >= it.leaseUntil) {
        if (it.attempts >= maxAttempts) {
          it.status = "expired";
          it.worker = null;
          it.finishedAt = t;
        } else {
          it.status = "waiting";
          it.worker = null;
          it.leaseUntil = 0;
          it.queuedAt = t;
        }
      } else if (it.status === "waiting" && t - it.queuedAt >= waitMs) {
        it.status = "expired";
        it.finishedAt = t;
      }

      if (TERMINAL.has(it.status) && t - it.finishedAt >= retainMs) {
        items.delete(id);
      }
    }
  }

  // Public copy of an item. Nothing internal leaks out, and the messages
  // array is copied so callers cannot alter stored state.
  const view = (it) => ({
    id: it.id,
    task: it.task,
    prompt: it.prompt,
    status: it.status,
    worker: it.worker,
    messages: it.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  function add(input) {
    const t = clock();
    sweep(t);

    const { task, prompt } = input ?? {};
    if (!nonBlank(task, MAX.task)) return fail("invalid task");
    if (!nonBlank(prompt, MAX.prompt)) return fail("invalid prompt");

    let active = 0;
    for (const it of items.values()) {
      if (it.status === "waiting" || it.status === "taken") active++;
    }
    if (active >= MAX.active) return fail("queue full");

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      attempts: 0,
      queuedAt: t,
      leaseUntil: 0,
      finishedAt: 0,
      keys: new Set(),
    });
    return ok({ id });
  }

  function poll() {
    const t = clock();
    sweep(t);
    if (paused) return [];
    const out = [];
    for (const it of items.values()) {
      if (it.status === "waiting") out.push(view(it));
    }
    return out;
  }

  function take(id, worker) {
    const t = clock();
    sweep(t);

    if (paused) return fail("paused");
    if (!nonBlank(worker, MAX.worker)) return fail("invalid worker");

    const it = items.get(id);
    if (!it) return fail("not found");
    if (it.status !== "waiting") return fail(`not waiting (${it.status})`);

    it.status = "taken";
    it.worker = worker;
    it.attempts += 1;
    it.leaseUntil = t + leaseMs;
    return ok({ item: view(it) });
  }

  function report(id, worker, opts) {
    const t = clock();
    sweep(t);

    const { text, outcome, key } = opts ?? {};

    if (!nonBlank(worker, MAX.worker)) return fail("invalid worker");
    const body = text ?? "";
    if (typeof body !== "string" || body.length > MAX.text) return fail("invalid text");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return fail("invalid outcome");
    }
    if (key !== undefined && (typeof key !== "string" || key.length > MAX.key)) {
      return fail("invalid key");
    }

    const it = items.get(id);
    if (!it) return fail("not found");

    // Only the current holder may report. Waiting items have worker null,
    // so they are refused here too.
    if (it.worker !== worker) return fail("not held by this worker");

    // A retry of a report already recorded is a no-op.
    if (key !== undefined && it.keys.has(key)) return ok();

    if (it.status === "cancelled" || it.status === "expired") {
      return fail(`item ${it.status}`);
    }
    if (it.status === "done" || it.status === "failed") {
      return fail("already finished");
    }
    if (it.messages.length >= MAX.messages) return fail("too many messages");

    it.messages.push({ text: body, at: t });
    if (key !== undefined) it.keys.add(key);

    if (outcome) {
      it.status = outcome;
      it.leaseUntil = 0;
      it.finishedAt = t;
    } else {
      // Progress report: renew the lease.
      it.leaseUntil = t + leaseMs;
    }
    return ok();
  }

  function cancel(id) {
    const t = clock();
    sweep(t);

    const it = items.get(id);
    if (!it) return fail("not found");
    if (TERMINAL.has(it.status)) return fail(`already ${it.status}`);

    it.status = "cancelled";
    it.leaseUntil = 0;
    it.finishedAt = t;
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
    sweep(clock());
    const it = items.get(id);
    return it ? view(it) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```