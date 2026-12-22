import { randomUUID } from 'node:crypto';

const HOUR = 60 * 60 * 1000;

/**
 * In-memory work queue for coding-agent prompts.
 *
 * Options beyond `now` (all optional):
 *   waitMs        how long an item may sit "waiting" before it expires (default 24h)
 *   leaseMs       how long a taken item may go without a report before it expires (default 30min)
 *   maxTextLength longest accepted task / prompt / report text (default 1,000,000 chars)
 *   maxMessages   most messages kept per item (default 10,000)
 * Pass Infinity to waitMs / leaseMs to disable that expiry.
 */
export function createQueue({
  now,
  waitMs = 24 * HOUR,
  leaseMs = HOUR / 2,
  maxTextLength = 1_000_000,
  maxMessages = 10_000,
} = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map(); // id -> internal record, insertion order = FIFO
  let paused = false;
  let pausedAt = 0;

  const refuse = (reason) => ({ ok: false, reason });
  const isName = (v) => typeof v === 'string' && v.length > 0;

  // Public copy: never hand out internal state (deadlines, keys, live arrays).
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Lazily apply expiry to one record.
  const settle = (rec, t) => {
    if (rec.status === 'waiting') {
      // The wait clock is frozen while the queue is paused.
      if (!paused && t >= rec.deadline) rec.status = 'expired';
    } else if (rec.status === 'taken') {
      if (t >= rec.deadline) rec.status = 'expired';
    }
  };

  const lookup = (id, t) => {
    if (typeof id !== 'string') return undefined;
    const rec = items.get(id);
    if (rec) settle(rec, t);
    return rec;
  };

  function add(input) {
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('invalid_task');
    if (typeof prompt !== 'string' || prompt.length === 0) return refuse('invalid_prompt');
    if (task.length > maxTextLength || prompt.length > maxTextLength) return refuse('too_large');

    const t = now();
    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Set(),
      // If added while paused, the wait clock starts at resume (see resume()).
      deadline: t + waitMs,
    });
    return { ok: true, id };
  }

  function poll() {
    if (paused) return [];
    const t = now();
    const out = [];
    for (const rec of items.values()) {
      settle(rec, t);
      if (rec.status === 'waiting') out.push(view(rec));
    }
    return out;
  }

  function take(id, worker) {
    if (!isName(worker)) return refuse('invalid_worker');
    const t = now();
    const rec = lookup(id, t);
    if (!rec) return refuse('not_found');
    if (rec.status !== 'waiting') return refuse(rec.status); // "taken", "expired", ...
    if (paused) return refuse('paused');

    rec.status = 'taken';
    rec.worker = worker;
    rec.deadline = t + leaseMs;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    if (!isName(worker)) return refuse('invalid_worker');
    const { text, outcome, key } = body ?? {};
    if (typeof text !== 'string') return refuse('invalid_text');
    if (text.length > maxTextLength) return refuse('too_large');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid_outcome');
    }
    if (key !== undefined && typeof key !== 'string') return refuse('invalid_key');

    const t = now();
    const rec = lookup(id, t);
    if (!rec) return refuse('not_found');
    if (rec.worker === null) return refuse('not_taken');
    if (rec.worker !== worker) return refuse('wrong_worker');

    // A retried report (same key) is acknowledged without being applied twice,
    // even if the item has since finished.
    if (key !== undefined && rec.keys.has(key)) return { ok: true };

    if (rec.status !== 'taken') return refuse(rec.status); // "cancelled", "expired", "done", "failed"
    if (rec.messages.length >= maxMessages) {
      // Still allow a text-less... no: keep it simple and predictable.
      if (outcome === undefined) return refuse('too_many_messages');
    } else {
      rec.messages.push({ text, at: t });
    }

    if (key !== undefined) rec.keys.add(key);
    if (outcome !== undefined) {
      rec.status = outcome;
    } else {
      rec.deadline = t + leaseMs; // any report is a heartbeat
    }
    return { ok: true };
  }

  function cancel(id) {
    const rec = lookup(id, now());
    if (!rec) return refuse('not_found');
    if (rec.status === 'cancelled') return { ok: true }; // idempotent
    if (rec.status !== 'waiting' && rec.status !== 'taken') return refuse(rec.status);
    rec.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    if (!paused) {
      const t = now();
      // Settle first so items already past their deadline don't get revived.
      for (const rec of items.values()) settle(rec, t);
      paused = true;
      pausedAt = t;
    }
    return { ok: true };
  }

  function resume() {
    if (paused) {
      const t = now();
      paused = false;
      const shift = Math.max(0, t - pausedAt);
      for (const rec of items.values()) {
        // Waiting items get back the time the queue spent paused.
        if (rec.status === 'waiting') rec.deadline = Math.min(rec.deadline + shift, t + waitMs);
      }
    }
    return { ok: true };
  }

  function get(id) {
    const rec = lookup(id, now());
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
