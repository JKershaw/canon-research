```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  const openTasks = new Map(); // task -> id of its latest waiting or taken item
  let paused = false;

  // Every access to a record goes through here, so expiry is applied before
  // anything reads its status. Once expired, an item stays expired.
  function find(id) {
    const record = records.get(id);
    if (record?.status === 'waiting' && now() >= record.expiresAt) {
      close(record, 'expired');
    }
    return record;
  }

  // Moves a record to a final status and frees its task.
  function close(record, status) {
    record.status = status;
    if (openTasks.get(record.task) === record.id) openTasks.delete(record.task);
  }

  // Callers get copies, so they cannot change what the queue holds.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank task');
      if (isBlank(prompt)) return refuse('blank prompt');

      // find() may expire the earlier item, which frees the task.
      find(openTasks.get(task));
      if (openTasks.has(task)) return refuse('task already queued');

      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        expiresAt: now() + TTL_MS,
        keys: new Map(), // report key -> fingerprint of its content
      });
      openTasks.set(task, id);
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...records.keys()]
        .map(find)
        .filter((record) => record.status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('blank worker');
      const record = find(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse(record.status);
      if (paused) return refuse('paused');

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('not found');
      if (record.worker === null) return refuse('not taken');
      if (record.worker !== worker) return refuse('not your item');

      if (text != null && typeof text !== 'string') return refuse('invalid text');
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse('invalid outcome');
      if (key != null && typeof key !== 'string') return refuse('invalid key');

      const message = isBlank(text) ? null : text;
      if (message === null && outcome == null) return refuse('empty report');

      if (key != null) {
        const fingerprint = JSON.stringify([message, outcome ?? null]);
        if (record.keys.has(key)) {
          // A retry succeeds without being recorded twice.
          return record.keys.get(key) === fingerprint ? ok() : refuse('key reused');
        }
        record.keys.set(key, fingerprint);
      }

      if (message !== null) record.messages.push({ text: message, at: now() });
      if (outcome != null && record.status === 'taken') close(record, outcome);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse(record.status);

      close(record, 'cancelled');
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition was open or silent:

**The points you left open**
- **Reports without text:** an outcome alone is accepted and adds no message. A report with neither text nor outcome is refused. Blank text counts as no text.
- **Reused keys:** keys are scoped to one item. An exact retry returns `ok` and records nothing. The same key with different content is refused, so a worker bug doesn't silently lose a report.
- **Cancelling an expired item:** it's refused with `expired`, and the record keeps showing what actually happened. Cancelling a cancelled or finished item is refused too.

**Other behaviour**
- **Pause:** it stops work being handed out, so `poll()` returns `[]` and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- **Expiry boundary:** an item expires at exactly 24 hours. An expired item no longer blocks a new one for the same task.
- **Who can report:** only the worker who took the item.
- **Extra refusals:** blank task and worker names are refused, as are blank prompts.
- **Ordering:** `poll()` lists the oldest item first.