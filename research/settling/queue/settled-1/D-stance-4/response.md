```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;

const isBlank = (s) => s.trim() === '';
const refuse = (reason) => ({ ok: false, reason });

/**
 * In-memory work queue.
 *
 * Refusal reasons:
 *   add:    invalid_input | invalid_task | blank_prompt | task_active
 *   take:   invalid_worker | not_found | already_taken | finished | cancelled | expired | paused
 *   report: invalid_worker | invalid_report | invalid_text | invalid_outcome | invalid_key
 *           | not_found | not_taken | cancelled | expired | not_holder | empty_report | key_conflict
 *   cancel: not_found | taken | finished | expired
 *
 * A missing or broken clock is a wiring error, not a refusal, so it throws.
 */
export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map(); // id -> record (kept forever: this is the record of work)
  const waiting = new Set(); // records with status "waiting", oldest first
  const activeByTask = new Map(); // task -> the one record that is waiting or taken
  let paused = false;

  // Read once at the top of every method, before anything is changed.
  function clock() {
    const t = now();
    if (typeof t !== 'number' || !Number.isFinite(t)) {
      throw new TypeError('now() must return a finite number of milliseconds');
    }
    return t;
  }

  function release(rec) {
    if (activeByTask.get(rec.task) === rec) activeByTask.delete(rec.task);
    waiting.delete(rec);
  }

  // Expiry is applied when an item is looked at, and it is permanent: a clock
  // that steps backwards cannot bring an expired item back to life.
  function settle(rec, t) {
    if (rec.status === 'waiting' && t - rec.addedAt >= TTL_MS) {
      rec.status = 'expired';
      release(rec);
    }
    return rec;
  }

  // Callers only ever get copies, so they cannot edit the queue's state.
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
    const t = clock();
    if (input === null || typeof input !== 'object') return refuse('invalid_input');
    const task = input.task;
    const prompt = input.prompt;
    if (typeof task !== 'string' || isBlank(task)) return refuse('invalid_task');
    if (typeof prompt !== 'string' || isBlank(prompt)) return refuse('blank_prompt');

    const current = activeByTask.get(task);
    if (current) {
      settle(current, t); // an expired item no longer blocks its task
      if (activeByTask.has(task)) return refuse('task_active');
    }

    const rec = {
      id: randomUUID(),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Map(), // report key -> { text, outcome } it was first used with
    };
    items.set(rec.id, rec);
    waiting.add(rec);
    activeByTask.set(task, rec);
    return { ok: true, id: rec.id };
  }

  // Items a worker could take right now, oldest first. Empty while paused.
  function poll() {
    const t = clock();
    const out = [];
    for (const rec of [...waiting]) {
      settle(rec, t);
      if (rec.status === 'waiting' && !paused) out.push(view(rec));
    }
    return out;
  }

  function take(id, worker) {
    const t = clock();
    if (typeof worker !== 'string' || isBlank(worker)) return refuse('invalid_worker');
    const rec = items.get(id);
    if (!rec) return refuse('not_found');
    settle(rec, t);
    switch (rec.status) {
      case 'taken':
        return refuse('already_taken'); // even for the worker who holds it
      case 'done':
      case 'failed':
        return refuse('finished');
      case 'cancelled':
        return refuse('cancelled');
      case 'expired':
        return refuse('expired');
      default:
        break;
    }
    // Checked last so the reason is only "paused" when resuming would help.
    if (paused) return refuse('paused');

    rec.status = 'taken';
    rec.worker = worker;
    waiting.delete(rec); // the task slot stays occupied until an outcome is reported
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    const t = clock();
    if (typeof worker !== 'string' || isBlank(worker)) return refuse('invalid_worker');
    if (body === undefined || body === null) body = {};
    if (typeof body !== 'object') return refuse('invalid_report');

    // Each field is read once and fully checked before anything is recorded.
    let text = body.text;
    let outcome = body.outcome;
    let key = body.key;

    if (text === undefined || text === null) text = null;
    else if (typeof text !== 'string') return refuse('invalid_text');
    else if (isBlank(text)) text = null;

    if (outcome === undefined || outcome === null) outcome = null;
    else if (outcome !== 'done' && outcome !== 'failed') return refuse('invalid_outcome');

    if (key === undefined || key === null) key = null;
    else if (typeof key !== 'string' || key === '') return refuse('invalid_key');

    const rec = items.get(id);
    if (!rec) return refuse('not_found');
    settle(rec, t);
    if (rec.status === 'waiting') return refuse('not_taken');
    if (rec.status === 'cancelled') return refuse('cancelled');
    if (rec.status === 'expired') return refuse('expired');
    if (rec.worker !== worker) return refuse('not_holder');

    if (text === null && outcome === null) return refuse('empty_report');

    if (key !== null) {
      const seen = rec.keys.get(key);
      if (seen) {
        // Same key, same content: a retry, already recorded, nothing to do.
        // Same key, different content: refused, nothing is recorded.
        if (seen.text === text && seen.outcome === outcome) return { ok: true };
        return refuse('key_conflict');
      }
    }

    if (text !== null) rec.messages.push({ text, at: t });
    if (outcome !== null && rec.status === 'taken') {
      rec.status = outcome; // the first outcome stands; later ones are ignored
      release(rec);
    }
    if (key !== null) rec.keys.set(key, { text, outcome });
    return { ok: true };
  }

  function cancel(id) {
    const t = clock();
    const rec = items.get(id);
    if (!rec) return refuse('not_found');
    settle(rec, t);
    switch (rec.status) {
      case 'waiting':
        rec.status = 'cancelled';
        release(rec);
        return { ok: true };
      case 'cancelled':
        return { ok: true }; // repeating a cancel is harmless
      case 'taken':
        return refuse('taken');
      case 'expired':
        return refuse('expired');
      default:
        return refuse('finished');
    }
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
    const t = clock();
    const rec = items.get(id);
    return rec ? view(settle(rec, t)) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I have not run this module, since this environment has no way to execute code. Where the spec was silent I chose as follows:

- **Pausing:** while paused, `poll()` returns `[]` and `take` is refused with `paused`. Adding, reporting, cancelling and reading still work, so workers already holding items can finish.
- **Expiry during a pause:** the 24-hour clock keeps running, as the rule is written. A long pause can therefore expire waiting items.
- **Reports without text:** one with an outcome is accepted and records the outcome with no message. One with neither text nor outcome is refused as `empty_report`. Whitespace-only text counts as no text.
- **Reused keys:** keys are scoped to the item. The same key with the same text and outcome is treated as a retry and returns `ok` without recording anything twice. The same key with different content is refused as `key_conflict`.
- **Cancelling an expired item:** refused with `expired`, and the status stays `expired` so the record stays truthful. Cancelling an already cancelled item returns `ok`.
- **Extra refusals:** a blank `task`, a blank `worker`, an empty-string `key` and an unknown `outcome` are all refused. Nothing is recorded when a report is refused.
- **Clock:** a missing `now`, or one that returns a non-finite value, throws rather than refuses. Once an item has been seen as expired it stays expired, even if the clock steps backwards.
- **Freed tasks:** an expired, cancelled or finished item frees its task, so a new item can be added for it.

Two things the module does not guard against. The worker name is only a claim, so anyone who knows an id and the holder's name can report as that worker. Items and messages are kept forever, including messages sent to finished items, so a chatty worker can grow memory without bound.