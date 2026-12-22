```js
// Work queue: holds prompts for coding agents until a worker takes them, and
// keeps a record of what each worker reported.
//
// Choices made where the definition was open:
//
// - Lifecycle: waiting -> taken -> done | failed. Every status other than
//   "waiting" and "taken" is final, and items are never deleted.
// - Lease: a taken item must show signs of life. Taking it and every accepted
//   report restart a lease (`leaseMs`, default 30 minutes). If the lease runs
//   out the item becomes "expired" and later reports are refused. It is not
//   handed to another worker automatically, because the first worker may have
//   half-finished the job; add it again if you want it re-run.
// - Ownership: only the worker that took an item may report on it.
// - Retries are safe: taking an item you already hold succeeds again, and a
//   report repeated with the same `key` is accepted once and acknowledged
//   thereafter (even after the item has finished). Reusing a key for a
//   different report is refused so that nothing is dropped silently.
// - pause() stops handing out work: poll() returns [] and take() refuses.
//   add(), cancel(), get() and reports on work already taken keep working.
// - cancel() works on waiting and taken items; the worker holding a cancelled
//   item finds out when its next report is refused.
// - Workers are not trusted: arguments are validated, report sizes and counts
//   are bounded, and everything returned is a copy.

const DEFAULT_LEASE_MS = 30 * 60 * 1000;
const DEFAULT_MAX_MESSAGES = 1000;
const DEFAULT_MAX_TEXT_LENGTH = 100_000;
const MAX_NAME_LENGTH = 200;

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const isName = (v) => isNonEmptyString(v) && v.length <= MAX_NAME_LENGTH;

export function createQueue({
  now,
  leaseMs = DEFAULT_LEASE_MS,
  maxMessages = DEFAULT_MAX_MESSAGES,
  maxTextLength = DEFAULT_MAX_TEXT_LENGTH,
} = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }
  if (typeof leaseMs !== 'number' || !(leaseMs > 0)) {
    throw new TypeError('createQueue: leaseMs must be a positive number');
  }
  if (!Number.isInteger(maxMessages) || maxMessages < 1) {
    throw new TypeError('createQueue: maxMessages must be a positive integer');
  }
  if (!Number.isInteger(maxTextLength) || maxTextLength < 1) {
    throw new TypeError('createQueue: maxTextLength must be a positive integer');
  }

  const items = new Map(); // id -> record, everything ever added
  const waiting = new Set(); // ids, oldest first
  const taken = new Set(); // ids currently under lease
  let seq = 0;
  let paused = false;

  // A broken clock is a fault in the host, not something a caller can fix,
  // so it is the one thing that throws.
  function clock() {
    const t = now();
    if (typeof t !== 'number' || !Number.isFinite(t)) {
      throw new TypeError('createQueue: now() must return a finite number');
    }
    return t;
  }

  function expireLapsed(t) {
    for (const id of taken) {
      const rec = items.get(id);
      if (t >= rec.deadline) {
        rec.status = 'expired';
        taken.delete(id);
      }
    }
  }

  function settle(rec, status) {
    rec.status = status;
    waiting.delete(rec.id);
    taken.delete(rec.id);
  }

  function snapshot(rec) {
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
    const { task, prompt } = input ?? {};
    if (!isNonEmptyString(task)) return refuse('task must be a non-empty string');
    if (!isNonEmptyString(prompt)) return refuse('prompt must be a non-empty string');
    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      deadline: null,
      keys: new Map(), // report key -> { text, outcome }
    });
    waiting.add(id);
    return ok({ id });
  }

  function poll() {
    if (paused) return [];
    return [...waiting].map((id) => snapshot(items.get(id)));
  }

  function take(id, worker) {
    if (!isName(worker)) return refuse('invalid worker');
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    const t = clock();
    expireLapsed(t);

    if (rec.status === 'taken') {
      if (rec.worker !== worker) return refuse('already taken');
      // Same worker asking again (e.g. it never saw the first answer).
      rec.deadline = t + leaseMs;
      return ok({ item: snapshot(rec) });
    }
    if (rec.status !== 'waiting') return refuse(`already ${rec.status}`);
    if (paused) return refuse('paused');

    rec.status = 'taken';
    rec.worker = worker;
    rec.deadline = t + leaseMs;
    waiting.delete(rec.id);
    taken.add(rec.id);
    return ok({ item: snapshot(rec) });
  }

  function report(id, worker, body) {
    if (!isName(worker)) return refuse('invalid worker');
    const fields = body ?? {};
    const text = fields.text;
    const outcome = fields.outcome ?? null;
    const key = fields.key ?? null;

    if (typeof text !== 'string') return refuse('text must be a string');
    if (text.length > maxTextLength) return refuse('text too long');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (key !== null && !isName(key)) return refuse('invalid key');
    if (text === '' && outcome === null) return refuse('nothing to report');

    const rec = items.get(id);
    if (!rec) return refuse('not found');
    const t = clock();
    expireLapsed(t);

    if (rec.worker !== null && rec.worker !== worker) return refuse('wrong worker');

    // A repeat of a report we already accepted: acknowledge, change nothing.
    if (key !== null) {
      const prior = rec.keys.get(key);
      if (prior) {
        return prior.text === text && prior.outcome === outcome
          ? ok()
          : refuse('key reused');
      }
    }

    if (rec.status === 'waiting') return refuse('not taken');
    if (rec.status !== 'taken') return refuse(`already ${rec.status}`);

    // Progress chatter is bounded; a final outcome always gets through.
    if (outcome === null && rec.messages.length >= maxMessages) {
      return refuse('too many messages');
    }

    if (text !== '') rec.messages.push({ text, at: t });
    if (key !== null) rec.keys.set(key, { text, outcome });

    if (outcome !== null) {
      settle(rec, outcome);
    } else {
      rec.deadline = t + leaseMs;
    }
    return ok();
  }

  function cancel(id) {
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    expireLapsed(clock());
    if (rec.status === 'cancelled') return ok();
    if (rec.status !== 'waiting' && rec.status !== 'taken') {
      return refuse(`already ${rec.status}`);
    }
    settle(rec, 'cancelled');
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
    const rec = items.get(id);
    if (!rec) return null;
    expireLapsed(clock());
    return snapshot(rec);
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is written but not run or tested, since this session had no way to execute code. The comment at the top lists the choices I made where the definition was open; these are the ones most likely to surprise you:

- **Expiry:** a taken item whose worker goes silent for 30 minutes becomes `"expired"`, and a later report from that worker is refused. Each accepted report restarts the clock. Expired work is not re-queued automatically, so you would add it again yourself.
- **Extra options:** `createQueue` also accepts optional `leaseMs`, `maxMessages` (default 1000 per item) and `maxTextLength` (default 100,000 characters per report). Past the message cap, progress reports are refused but a final `"done"` or `"failed"` still goes through.
- **Throwing:** the only throws are for a bad setup: invalid options to `createQueue`, or a `now()` that returns something other than a finite number. Everything a caller can get wrong comes back as `{ ok: false, reason }`.
- **No eviction:** finished items are kept forever, so memory grows with use. If the process runs for months, you may want a retention rule.