```js
// Work queue: holds prompts for coding agents until a worker takes them, and
// keeps a record of what each worker reported.
//
// Choices made where the definition was open or silent:
//
// - Reports without text: the outcome (if any) is applied and no message is
//   recorded. Whitespace-only text counts as no text. A report with neither
//   text nor outcome is refused, because it would do nothing.
// - A key used again: same text and outcome is a retry, so it returns ok
//   without recording anything twice. Different content is refused. Keys are
//   scoped to one item and one holding; they are forgotten on release.
// - Cancelling an expired item is refused ("expired"), so the record keeps
//   saying what really happened. Cancelling an already cancelled item is ok.
// - Expiry is measured from when the item was added, always. Pausing does not
//   stop the clock, and an item handed back after its 24 hours expires at once.
// - While paused, poll() returns nothing and take() is refused. Adding,
//   reporting, releasing, cancelling and get() keep working.
// - Blank task names, worker names and keys are refused.
// - Sizes are capped (see the constants) so one caller cannot grow the queue
//   without bound through a single item.
// - Everything returned is a copy; changing it does not change the queue.

import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_TEXT_CHARS = 1_000_000; // prompt or message text
const MAX_NAME_CHARS = 1_000; // task, worker, key
const MAX_MESSAGES = 10_000; // per item

const OK = () => ({ ok: true });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => s.trim() === '';
const validName = (s) =>
  typeof s === 'string' && s.length <= MAX_NAME_CHARS && !isBlank(s);

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  const items = new Map(); // id -> record
  const activeByTask = new Map(); // task -> id of its waiting/taken item
  const waiting = new Set(); // ids with status "waiting"
  let paused = false;
  let seq = 0;
  let lastTime = 0;

  // A clock that throws or returns garbage must not break the queue or make
  // items immortal: fall back to the last good reading.
  function clock() {
    let t;
    try {
      t = now();
    } catch {
      t = undefined;
    }
    if (Number.isFinite(t)) lastTime = t;
    return lastTime;
  }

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

  // Move a record to a status that no longer occupies its task.
  function retire(rec, status) {
    rec.status = status;
    waiting.delete(rec.id);
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expiry is applied lazily and then sticks, even if the clock goes backwards.
  function settle(rec, t) {
    if (rec.status === 'waiting' && t >= rec.addedAt + TTL_MS) {
      retire(rec, 'expired');
    }
    return rec;
  }

  function lookup(id, t) {
    if (typeof id !== 'string') return undefined;
    const rec = items.get(id);
    return rec && settle(rec, t);
  }

  const isFinished = (rec) => rec.status === 'done' || rec.status === 'failed';

  return {
    add(input) {
      if (input === null || typeof input !== 'object') {
        return refuse('invalid input');
      }
      const { task, prompt } = input;
      if (!validName(task)) return refuse('invalid task');
      if (typeof prompt !== 'string') return refuse('invalid prompt');
      if (isBlank(prompt)) return refuse('blank prompt');
      if (prompt.length > MAX_TEXT_CHARS) return refuse('prompt too long');

      const t = clock();
      const activeId = activeByTask.get(task);
      if (activeId !== undefined) {
        settle(items.get(activeId), t); // an expired item frees its task
        if (activeByTask.has(task)) return refuse('task already queued');
      }

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        seq: seq++,
        keys: new Map(), // key -> { text, outcome }
      });
      activeByTask.set(task, id);
      waiting.add(id);
      return { ok: true, id };
    },

    poll() {
      if (paused) return [];
      const t = clock();
      const out = [];
      for (const id of [...waiting]) {
        const rec = settle(items.get(id), t);
        if (rec.status === 'waiting') out.push(rec);
      }
      out.sort((a, b) => a.seq - b.seq); // oldest first
      return out.map(view);
    },

    take(id, worker) {
      if (!validName(worker)) return refuse('invalid worker');
      const rec = lookup(id, clock());
      if (!rec) return refuse('not found');
      if (rec.status === 'taken') return refuse('already taken');
      if (rec.status !== 'waiting') return refuse(rec.status);
      if (paused) return refuse('paused');
      rec.status = 'taken';
      rec.worker = worker;
      waiting.delete(rec.id);
      return { ok: true, item: view(rec) };
    },

    report(id, worker, body) {
      if (!validName(worker)) return refuse('invalid worker');
      if (body === undefined || body === null) body = {};
      if (typeof body !== 'object') return refuse('invalid report');

      const text = body.text ?? null;
      const outcome = body.outcome ?? null;
      const key = body.key ?? null;
      if (text !== null && typeof text !== 'string') return refuse('invalid text');
      if (text !== null && text.length > MAX_TEXT_CHARS) return refuse('text too long');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (key !== null && !validName(key)) return refuse('invalid key');

      const t = clock();
      const rec = lookup(id, t);
      if (!rec) return refuse('not found');
      const finished = isFinished(rec);
      if (rec.status !== 'taken' && !finished) return refuse('not taken');
      if (rec.worker !== worker) return refuse('wrong worker');

      if (key !== null) {
        const prev = rec.keys.get(key);
        if (prev) {
          return prev.text === text && prev.outcome === outcome
            ? OK() // a retry: already recorded
            : refuse('key reused with different content');
        }
      }

      const hasText = text !== null && !isBlank(text);
      if (!hasText && outcome === null) return refuse('empty report');
      if (hasText && rec.messages.length >= MAX_MESSAGES) {
        return refuse('too many messages');
      }

      const setsOutcome = outcome !== null && !finished; // first outcome stands
      if (hasText) rec.messages.push({ text, at: t });
      if (setsOutcome) retire(rec, outcome);
      // Only remember keys for reports that changed something, so the key
      // store cannot outgrow the message cap.
      if (key !== null && (hasText || setsOutcome)) {
        rec.keys.set(key, { text, outcome });
      }
      return OK();
    },

    release(id, worker) {
      if (!validName(worker)) return refuse('invalid worker');
      const t = clock();
      const rec = lookup(id, t);
      if (!rec) return refuse('not found');
      if (isFinished(rec)) return refuse('already finished');
      if (rec.status !== 'taken') return refuse('not taken');
      if (rec.worker !== worker) return refuse('wrong worker');
      rec.status = 'waiting';
      rec.worker = null;
      rec.keys.clear();
      waiting.add(rec.id);
      settle(rec, t); // handed back after its 24 hours: expires at once
      return OK();
    },

    cancel(id) {
      const rec = lookup(id, clock());
      if (!rec) return refuse('not found');
      if (rec.status === 'cancelled') return OK();
      if (rec.status === 'taken') return refuse('taken');
      if (isFinished(rec)) return refuse('already finished');
      if (rec.status !== 'waiting') return refuse(rec.status); // "expired"
      retire(rec, 'cancelled');
      return OK();
    },

    pause() {
      paused = true;
      return OK();
    },

    resume() {
      paused = false;
      return OK();
    },

    get(id) {
      const rec = lookup(id, clock());
      return rec ? view(rec) : null;
    },
  };
}
```

The module is above; I could not run it here, so it is untested. The comment at the top of the file lists every choice I made where the definition was open or silent.

The choices most likely to surprise you:

- **Pause:** while paused, `poll()` returns an empty array and `take()` is refused with `"paused"`. Everything else keeps working, and the 24-hour clock keeps running, so a long pause can expire waiting items.
- **Hand-back after 24 hours:** `release` succeeds, but the item expires immediately, because expiry is counted from when it was added. That also frees the task for a new `add`.
- **Reports without text:** an outcome alone is applied with no message recorded. A report with neither text nor outcome is refused as `"empty report"`.
- **Reused key:** the same key with the same text and outcome is treated as a retry and returns ok without recording twice. The same key with different content is refused.
- **Cancelling an expired item:** refused with `"expired"`, so the record keeps showing what actually happened. Cancelling an already cancelled item returns ok.

Things I added that the definition did not ask for:

- **Size caps:** prompts and message text are limited to 1,000,000 characters, names and keys to 1,000, and each item to 10,000 messages. Once an item hits the message cap, a report with text is refused, but an outcome-only report still goes through.
- **Blank names:** blank task names, worker names and keys are refused.
- **Bad clock:** if `now()` throws or returns something that is not a finite number, the queue uses the last good reading.

Two things the module does not solve:

- **Worker identity:** worker names are taken on trust, so any caller that knows an item's id and its worker's name can report or release as that worker. `cancel` takes no worker at all.
- **Memory:** finished, cancelled and expired items are kept forever, so a long-lived process will need a pruning step.