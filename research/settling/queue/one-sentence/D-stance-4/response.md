```js
import { randomUUID } from 'node:crypto';

const DEFAULTS = {
  waitTtlMs: 24 * 60 * 60 * 1000, // a waiting item nobody takes expires after this
  leaseMs: 15 * 60 * 1000, // a taken item expires this long after its last report
  maxItems: 10_000, // total items held, finished ones included
  maxMessages: 1_000, // messages kept per item
  maxTaskLength: 1_000,
  maxPromptLength: 200_000,
  maxTextLength: 20_000,
  maxNameLength: 200, // worker names and report keys
};

const TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);

const refuse = (reason) => ({ ok: false, reason });

// Read each named field exactly once, so getters or proxies cannot hand back
// one value for validation and another for use, and cannot make a method throw.
function fields(obj, names) {
  if (obj === null || typeof obj !== 'object') return null;
  try {
    return names.map((n) => obj[n]);
  } catch {
    return null;
  }
}

const isText = (v, max) => typeof v === 'string' && v.length <= max;
const isName = (v, max) => isText(v, max) && v.length > 0;

export function createQueue(options) {
  const { now } = options ?? {};
  if (typeof now !== 'function') throw new TypeError('createQueue needs a now() function');

  const limits = {};
  for (const [name, fallback] of Object.entries(DEFAULTS)) {
    const v = options[name];
    limits[name] = typeof v === 'number' && v > 0 ? v : fallback;
  }

  const items = new Map(); // id -> internal record, in insertion order
  let paused = false;
  let pausedAt = 0;

  // The clock never runs backwards and never yields a non-number; a bad
  // reading falls back to the last good one.
  let lastTime = now();
  if (!Number.isFinite(lastTime)) throw new TypeError('now() must return a finite number');
  function clock() {
    let t;
    try {
      t = now();
    } catch {
      t = NaN;
    }
    if (Number.isFinite(t) && t > lastTime) lastTime = t;
    return lastTime;
  }

  // Expiry is applied lazily, whenever an item is looked at.
  function settle(item, t) {
    if (item.status === 'waiting') {
      // Nobody can take while paused, so waiting items do not expire then.
      if (!paused && t >= item.deadline) item.status = 'expired';
    } else if (item.status === 'taken') {
      if (t >= item.deadline) item.status = 'expired';
    }
  }

  // Callers only ever get copies; internal state cannot be mutated from outside.
  function snapshot(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function lookup(id, t) {
    if (typeof id !== 'string') return null;
    const item = items.get(id);
    if (!item) return null;
    settle(item, t);
    return item;
  }

  function makeRoom(t) {
    if (items.size < limits.maxItems) return true;
    for (const item of items.values()) {
      settle(item, t);
      if (TERMINAL.has(item.status)) {
        items.delete(item.id); // oldest finished item goes first
        return true;
      }
    }
    return false;
  }

  function add(input) {
    const f = fields(input, ['task', 'prompt']);
    if (!f) return refuse('invalid_input');
    const [task, prompt] = f;
    if (!isName(task, limits.maxTaskLength)) return refuse('invalid_task');
    if (!isName(prompt, limits.maxPromptLength)) return refuse('invalid_prompt');

    const t = clock();
    if (!makeRoom(t)) return refuse('full');

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Map(), // report key -> { text, outcome } already recorded
      addedAt: t,
      deadline: t + limits.waitTtlMs,
    });
    return { ok: true, id };
  }

  function poll() {
    if (paused) return [];
    const t = clock();
    const out = [];
    for (const item of items.values()) {
      settle(item, t);
      if (item.status === 'waiting') out.push(snapshot(item));
    }
    return out;
  }

  function take(id, worker) {
    if (!isName(worker, limits.maxNameLength)) return refuse('invalid_worker');
    const t = clock();
    const item = lookup(id, t);
    if (!item) return refuse('not_found');

    // A worker retrying a take it already won gets the same answer again.
    if (item.status === 'taken' && item.worker === worker) {
      return { ok: true, item: snapshot(item) };
    }
    if (paused) return refuse('paused');
    if (item.status !== 'waiting') return refuse(item.status);

    item.status = 'taken';
    item.worker = worker;
    item.deadline = t + limits.leaseMs;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, input) {
    if (!isName(worker, limits.maxNameLength)) return refuse('invalid_worker');
    const f = fields(input, ['text', 'outcome', 'key']);
    if (!f) return refuse('invalid_input');
    const text = f[0] ?? undefined;
    const outcome = f[1] ?? undefined;
    const key = f[2] ?? undefined;

    if (text !== undefined && !isText(text, limits.maxTextLength)) return refuse('invalid_text');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid_outcome');
    }
    if (key !== undefined && !isName(key, limits.maxNameLength)) return refuse('invalid_key');
    if (text === undefined && outcome === undefined) return refuse('empty_report');

    const t = clock();
    const item = lookup(id, t);
    if (!item) return refuse('not_found');
    if (item.worker !== worker) {
      return refuse(item.status === 'waiting' ? 'waiting' : 'not_worker');
    }

    // A retried report (same key) succeeds without being recorded twice, even
    // if the item has since finished. Reusing a key for something else is refused.
    if (key !== undefined && item.keys.has(key)) {
      const prior = item.keys.get(key);
      return prior.text === text && prior.outcome === outcome
        ? { ok: true }
        : refuse('key_conflict');
    }

    if (item.status !== 'taken') return refuse(item.status);

    // The last message slot is reserved for the final report, so a chatty
    // worker cannot lock itself out of finishing.
    if (text !== undefined) {
      const cap = outcome === undefined ? limits.maxMessages - 1 : limits.maxMessages;
      if (item.messages.length >= cap) return refuse('too_many_messages');
      item.messages.push({ text, at: t });
    }
    if (key !== undefined) item.keys.set(key, { text, outcome });

    if (outcome === undefined) {
      item.deadline = t + limits.leaseMs; // progress keeps the lease alive
    } else {
      item.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    const t = clock();
    const item = lookup(id, t);
    if (!item) return refuse('not_found');
    if (item.status === 'cancelled') return { ok: true };
    if (TERMINAL.has(item.status)) return refuse(item.status);
    item.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    if (!paused) {
      paused = true;
      pausedAt = clock();
    }
    return { ok: true };
  }

  function resume() {
    if (paused) {
      const t = clock();
      paused = false;
      // Time spent paused does not count against a waiting item's lifetime.
      for (const item of items.values()) {
        if (item.status === 'waiting') {
          item.deadline += t - Math.max(pausedAt, item.addedAt);
        }
      }
    }
    return { ok: true };
  }

  function get(id) {
    const item = lookup(id, clock());
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is above; I have not run it, since this environment has no way to execute code. One thing it can't fix: the `worker` name is the only check on who may report, so any caller that knows an item's id and its worker's name can report as that worker.

Where the definition was open, I chose the following:

- **Expiry:** a waiting item expires after 24 hours untaken, and a taken item expires 15 minutes after its last report. Expired items are final and are not handed to another worker, so a prompt never runs twice.
- **Pause:** `poll()` returns nothing and `take` is refused, while `add`, `report` and `cancel` still work. Paused time does not count against waiting items.
- **Report keys:** repeating a report with the same `key` returns `ok` without recording it twice, even after the item has finished. The same key with different content is refused as `key_conflict`.
- **Ownership:** only the worker that took an item can report on it. Refusals name the blocking status, such as `cancelled` or `expired`, so a worker learns why.
- **Cancel:** works on waiting or taken items and is safe to repeat; finished items refuse.
- **Limits:** string lengths, messages per item and total items are capped, with defaults overridable through `createQueue` options. At the item cap, the oldest finished item is dropped; if none is finished, `add` returns `full`.
- **Clock and copies:** a `now()` that goes backwards or returns garbage falls back to the last good reading. Everything returned is a copy, so callers cannot alter queue state.