```js
import { randomUUID, createHash } from 'node:crypto';

const DEFAULTS = {
  leaseMs: 10 * 60 * 1000, // a taken item must be reported on within this window
  maxAttempts: 3, // takes allowed before a lapsed lease expires the item
  waitingTtlMs: 24 * 60 * 60 * 1000, // untaken items expire after this
  retentionMs: 24 * 60 * 60 * 1000, // finished items are kept this long
  maxPending: 1000, // waiting + taken items
  maxFinished: 1000, // finished items kept; oldest dropped first
  maxTaskLength: 200,
  maxPromptLength: 64 * 1024,
  maxTextLength: 4000,
  maxMessages: 50, // per item; a final outcome report may add one more
  maxTotalChars: 64 * 1024 * 1024, // all stored tasks, prompts and message texts
  maxNameLength: 200, // worker names and report keys
  pollLimit: 50, // items returned by one poll()
};

const refuse = (reason) => ({ ok: false, reason });

export function createQueue(options = {}) {
  const { now } = options;
  if (typeof now !== 'function') throw new TypeError('createQueue: now must be a function');

  const cfg = { ...DEFAULTS };
  for (const name of Object.keys(DEFAULTS)) {
    if (options[name] === undefined) continue;
    const v = options[name];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new TypeError(`createQueue: ${name} must be a positive finite number`);
    }
    cfg[name] = v;
  }

  const items = new Map(); // id -> record, in insertion (FIFO) order
  const finished = new Set(); // ids of terminal records, in finish order
  let totalChars = 0;
  let pausedAt = null;
  let lastTime = 0;
  let nextDeadline = Infinity; // earliest time at which sweep() has work to do

  // Never let a throwing, non-finite or backwards clock corrupt deadlines.
  function clock() {
    let t;
    try {
      t = now();
    } catch {
      t = lastTime;
    }
    if (typeof t !== 'number' || !Number.isFinite(t) || t < lastTime) t = lastTime;
    lastTime = t;
    return t;
  }

  function setDeadline(rec, at) {
    rec.deadline = at;
    if (at < nextDeadline) nextDeadline = at;
  }

  function purge(rec) {
    items.delete(rec.id);
    finished.delete(rec.id);
    totalChars -= rec.chars;
  }

  function finish(rec, status, t) {
    rec.status = status;
    setDeadline(rec, t + cfg.retentionMs);
    finished.add(rec.id);
    while (finished.size > cfg.maxFinished) {
      const oldest = items.get(finished.values().next().value);
      purge(oldest);
    }
  }

  function sweep(t) {
    if (t < nextDeadline) return;
    let next = Infinity;
    for (const rec of items.values()) {
      if (rec.status === 'waiting') {
        if (pausedAt !== null) continue; // waiting clock is frozen while paused
        if (t >= rec.deadline) finish(rec, 'expired', t);
      } else if (rec.status === 'taken') {
        if (t >= rec.deadline) {
          if (rec.attempts >= cfg.maxAttempts) {
            finish(rec, 'expired', t);
          } else {
            // Worker went quiet: hand the item back so it isn't stuck forever.
            rec.status = 'waiting';
            rec.worker = null;
            rec.deadline = t + cfg.waitingTtlMs;
            if (pausedAt !== null) continue;
          }
        }
      } else if (t >= rec.deadline) {
        purge(rec);
        continue;
      }
      if (rec.deadline < next) next = rec.deadline;
    }
    nextDeadline = next;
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

  const validName = (s) => typeof s === 'string' && s.length > 0 && s.length <= cfg.maxNameLength;

  function add(input) {
    const t = clock();
    sweep(t);
    if (input === null || typeof input !== 'object') return refuse('bad_input');
    const { task, prompt } = input;
    if (typeof task !== 'string' || task.length === 0) return refuse('bad_task');
    if (task.length > cfg.maxTaskLength) return refuse('task_too_long');
    if (typeof prompt !== 'string' || prompt.length === 0) return refuse('bad_prompt');
    if (prompt.length > cfg.maxPromptLength) return refuse('prompt_too_long');
    const chars = task.length + prompt.length;
    if (items.size - finished.size >= cfg.maxPending) return refuse('full');
    if (totalChars + chars > cfg.maxTotalChars) return refuse('full');

    const rec = {
      id: randomUUID(),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Map(), // report key -> { worker, digest }
      attempts: 0,
      chars,
      deadline: 0,
    };
    items.set(rec.id, rec);
    totalChars += chars;
    setDeadline(rec, t + cfg.waitingTtlMs);
    return { ok: true, id: rec.id };
  }

  function poll() {
    const t = clock();
    sweep(t);
    const out = [];
    if (pausedAt !== null) return out;
    for (const rec of items.values()) {
      if (rec.status !== 'waiting') continue;
      out.push(snapshot(rec));
      if (out.length >= cfg.pollLimit) break;
    }
    return out;
  }

  function take(id, worker) {
    const t = clock();
    sweep(t);
    if (!validName(worker)) return refuse('bad_worker');
    const rec = typeof id === 'string' ? items.get(id) : undefined;
    if (!rec) return refuse('not_found');
    if (rec.status === 'taken') {
      // A retried take by the holder (lost response) succeeds without a new attempt.
      if (rec.worker === worker) return { ok: true, item: snapshot(rec) };
      return refuse('already_taken');
    }
    if (rec.status !== 'waiting') return refuse(rec.status);
    if (pausedAt !== null) return refuse('paused');
    rec.status = 'taken';
    rec.worker = worker;
    rec.attempts += 1;
    setDeadline(rec, t + cfg.leaseMs);
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, body) {
    const t = clock();
    sweep(t);
    if (!validName(worker)) return refuse('bad_worker');
    if (body === undefined) body = {};
    if (body === null || typeof body !== 'object') return refuse('bad_report');
    let { text, outcome, key } = body;
    if (text === undefined || text === null) text = '';
    if (outcome === null) outcome = undefined;
    if (key === null) key = undefined;
    if (typeof text !== 'string') return refuse('bad_text');
    if (text.length > cfg.maxTextLength) return refuse('text_too_long');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') return refuse('bad_outcome');
    if (key !== undefined && !validName(key)) return refuse('bad_key');

    const rec = typeof id === 'string' ? items.get(id) : undefined;
    if (!rec) return refuse('not_found');

    let digest;
    if (key !== undefined) {
      digest = createHash('sha256').update(`${outcome ?? ''}\0${text}`).digest('base64');
      const seen = rec.keys.get(key);
      if (seen) {
        // Retry of a report we already recorded: succeed without recording twice.
        if (seen.worker === worker && seen.digest === digest) return { ok: true };
        return refuse('key_reused');
      }
    }

    if (rec.status === 'cancelled') return refuse('cancelled');
    if (rec.status === 'expired') return refuse('expired');
    if (rec.status === 'done' || rec.status === 'failed') return refuse('already_finished');
    if (rec.status === 'waiting') return refuse('not_taken');
    if (rec.worker !== worker) return refuse('wrong_worker');

    if (text.length > 0) {
      // Progress messages are capped; a final outcome is never refused for space.
      if (outcome === undefined) {
        if (rec.messages.length >= cfg.maxMessages) return refuse('too_many_messages');
        if (totalChars + text.length > cfg.maxTotalChars) return refuse('full');
      }
      rec.messages.push({ text, at: t });
      rec.chars += text.length;
      totalChars += text.length;
    }
    if (key !== undefined && rec.keys.size <= cfg.maxMessages) {
      rec.keys.set(key, { worker, digest });
    }

    if (outcome !== undefined) finish(rec, outcome, t);
    else setDeadline(rec, t + cfg.leaseMs); // any accepted report renews the lease
    return { ok: true };
  }

  function cancel(id) {
    const t = clock();
    sweep(t);
    const rec = typeof id === 'string' ? items.get(id) : undefined;
    if (!rec) return refuse('not_found');
    if (rec.status === 'cancelled') return { ok: true };
    if (rec.status !== 'waiting' && rec.status !== 'taken') return refuse('already_finished');
    finish(rec, 'cancelled', t);
    return { ok: true };
  }

  function pause() {
    const t = clock();
    sweep(t);
    if (pausedAt === null) pausedAt = t;
    return { ok: true };
  }

  function resume() {
    const t = clock();
    if (pausedAt !== null) {
      // Time spent paused does not count against waiting items.
      const delta = t - pausedAt;
      for (const rec of items.values()) {
        if (rec.status === 'waiting') rec.deadline += delta;
      }
      pausedAt = null;
      nextDeadline = -Infinity;
    }
    sweep(t);
    return { ok: true };
  }

  function get(id) {
    const t = clock();
    sweep(t);
    const rec = typeof id === 'string' ? items.get(id) : undefined;
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is above; I have not run it, since this environment has no way to execute code. Where the definition left things open, I chose as follows:

- **Leases:** a taken item must be reported on within 10 minutes, and any accepted report renews that. If the worker goes quiet the item returns to `waiting`. After three takes it becomes `expired`.
- **Expiry and retention:** an item nobody takes within 24 hours becomes `expired`. Finished items are kept for 24 hours, up to 1000 of them, and then `get` returns `null`.
- **Pause:** `poll()` returns `[]` and `take` refuses with `paused`. `add`, `cancel` and reports from workers already running still work. Paused time does not count toward the 24-hour waiting limit.
- **Report `key`:** a repeated report with the same key, worker and content returns `{ ok: true }` without being recorded twice, even after the item has finished. The same key with different content is refused as `key_reused`.
- **Limits:** everything is bounded (queue size, prompt and message lengths, messages per item, total stored text), and `add` refuses with `full` rather than growing. A final `done` or `failed` report is never refused for space. All limits can be overridden through extra `createQueue` options.
- **Cancel:** a worker reporting on a cancelled item gets `cancelled` back, which is its signal to stop. Cancelling twice is fine; cancelling a finished item is refused.
- **Poll:** returns the oldest 50 waiting items, not the whole queue.
- **Ids:** random UUIDs, so they cannot be guessed from one another.

`createQueue` itself throws on a missing `now` or a bad limit, since that is a wiring mistake. A lapsed lease means a prompt can run more than once, so set `maxAttempts: 1` if you would rather it expire than rerun.