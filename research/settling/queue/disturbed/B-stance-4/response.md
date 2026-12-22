```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// Text made only of whitespace, control or invisible characters counts as blank.
const VISIBLE = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
const isBlank = (value) => typeof value !== 'string' || !VISIBLE.test(value);

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const items = new Map(); // id -> record; every item ever added
  const active = new Map(); // task key -> record that is waiting or taken
  let paused = false;

  // A broken clock would silently stop expiry, so fail loudly instead.
  function clock() {
    const time = now();
    if (!Number.isFinite(time)) throw new TypeError('now() must return a finite number');
    return time;
  }

  // Ends an item's claim on its task.
  function close(record, status) {
    record.status = status;
    active.delete(record.taskKey);
  }

  // Expiry is written down once seen, so a clock that steps back cannot revive an item.
  function settle(record, time) {
    if (record.status === 'waiting' && time - record.addedAt >= TTL_MS) {
      close(record, 'expired');
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record && settle(record, clock());
  }

  // Callers only ever get copies, so they cannot edit the queue's state.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (isBlank(task)) return refuse('blank task');
    if (isBlank(prompt)) return refuse('blank prompt');

    const time = clock();
    // Stray spaces or a different Unicode form must not create a second item.
    const taskKey = task.normalize('NFC').trim();
    const current = active.get(taskKey);
    if (current && settle(current, time).status !== 'expired') {
      return refuse('task already queued');
    }

    const record = {
      id: randomUUID(), // an id kept from before a restart will not match a new item
      task,
      taskKey,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Map(), // worker -> (report key -> content)
      addedAt: time,
    };
    items.set(record.id, record);
    active.set(taskKey, record);
    return ok({ id: record.id });
  }

  function poll() {
    if (paused) return [];
    const time = clock();
    return [...active.values()]
      .filter((record) => settle(record, time).status === 'waiting')
      .map(view);
  }

  function take(id, worker) {
    if (isBlank(worker)) return refuse('blank worker');
    if (paused) return refuse('paused');
    const record = find(id);
    if (!record) return refuse('not found');
    if (record.status !== 'waiting') return refuse(record.status);

    record.status = 'taken';
    record.worker = worker;
    return ok({ item: view(record) });
  }

  function report(id, worker, input) {
    const { text, outcome, key } = input ?? {};
    if (isBlank(worker)) return refuse('blank worker');
    if (text != null && typeof text !== 'string') return refuse('bad text');
    if (outcome != null && !OUTCOMES.has(outcome)) return refuse('bad outcome');
    if (key != null && (typeof key !== 'string' || key === '')) return refuse('bad key');
    if (isBlank(text) && outcome == null) return refuse('empty report');

    const record = find(id);
    if (!record) return refuse('not found');

    // A retry of an accepted report succeeds, even if the item has since been released.
    const content = JSON.stringify([text ?? null, outcome ?? null]);
    const seen = key == null ? undefined : record.keys.get(worker)?.get(key);
    if (seen !== undefined) return seen === content ? ok() : refuse('key reused');

    // Only the holder has its name on an item; finished items keep it.
    if (record.worker !== worker) return refuse('not holder');

    if (!isBlank(text)) record.messages.push({ text, at: clock() });
    if (outcome != null && record.status === 'taken') close(record, outcome);
    if (key != null) {
      if (!record.keys.has(worker)) record.keys.set(worker, new Map());
      record.keys.get(worker).set(key, content);
    }
    return ok();
  }

  function release(id, worker) {
    if (isBlank(worker)) return refuse('blank worker');
    const record = find(id);
    if (!record) return refuse('not found');
    if (record.status !== 'taken') return refuse(record.status === 'waiting' ? 'not taken' : record.status);
    if (record.worker !== worker) return refuse('not holder');

    record.status = 'waiting';
    record.worker = null;
    settle(record, clock()); // the 24 hours still run from when it was added
    return ok();
  }

  function cancel(id) {
    const record = find(id);
    if (!record) return refuse('not found');
    if (record.status !== 'waiting') return refuse(record.status);
    close(record, 'cancelled');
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
    const record = find(id);
    return record ? view(record) : null;
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```

I haven't run this code, since I had no way to execute it here.

**Choices where the definition was open or silent**

- **Reports without text:** an outcome on its own is accepted and adds no message. A report with neither visible text nor an outcome is refused.
- **Reused keys:** keys are scoped to one item and one worker. An identical retry succeeds without being recorded twice. Different content under the same key is refused, so it isn't silently lost.
- **Cancelling an expired item:** this is refused with `expired`, so the record still shows what actually happened.
- **Pause:** `poll` returns nothing and `take` is refused, even for an ID seen before the pause. Adding, reporting, releasing and cancelling still work, and the expiry clock keeps running.
- **Releasing an old item:** if it was added 24 or more hours ago, the release succeeds and the item expires at once.
- **Task names:** surrounding spaces and Unicode form are ignored when checking for duplicates. Letter case still matters.

**Misuse this module can't prevent**

- **Impersonation:** `worker` is only a name the caller supplies, and item IDs are visible through `poll`. Anyone using that name can report on or release the item. Authenticate callers in the layer above and derive the name there.
- **Stuck tasks:** a worker that disappears keeps its item and blocks that task, as the rules require. Only a release under its name frees it, so an operator may need to do that on its behalf.
- **Unbounded memory:** there are no size limits, and finished items are never removed. If callers are untrusted or the process is long-lived, add limits on prompt and report size and a retention policy.