```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  const items = new Map(); // id -> internal record
  const active = new Map(); // task -> record that is waiting or taken
  let paused = false;

  // Callers only ever get copies, so nothing outside can alter the record.
  const view = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expiry is applied lazily, whenever an item is looked at.
  const refresh = (item) => {
    if (item.status === 'waiting' && now() - item.addedAt >= TTL_MS) {
      item.status = 'expired';
      active.delete(item.task);
    }
    return item;
  };

  const lookup = (id) => {
    const item = items.get(id);
    return item ? refresh(item) : null;
  };

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank task');
      if (isBlank(prompt)) return refuse('blank prompt');

      const existing = active.get(task);
      if (existing) {
        refresh(existing);
        if (active.has(task)) return refuse('duplicate task');
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Map(), // worker + key -> content already recorded
      };
      items.set(item.id, item);
      active.set(task, item);
      return { ok: true, id: item.id };
    },

    // Items that can be taken right now, oldest first.
    poll() {
      if (paused) return [];
      const available = [];
      for (const item of [...active.values()]) {
        if (refresh(item).status === 'waiting') available.push(view(item));
      }
      return available;
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('invalid worker');
      const item = lookup(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse(item.status);
      if (paused) return refuse('paused');

      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, report) {
      if (isBlank(worker)) return refuse('invalid worker');
      const item = lookup(id);
      if (!item) return refuse('not found');

      const { text, outcome, key } = report ?? {};
      if (text != null && typeof text !== 'string') return refuse('invalid text');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (key != null && typeof key !== 'string') return refuse('invalid key');

      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse('empty report');

      const content = JSON.stringify([hasText ? text : null, outcome ?? null]);
      const keyId = key != null ? JSON.stringify([worker, key]) : null;

      // A retry of something already recorded succeeds without recording twice.
      if (keyId !== null && item.keys.has(keyId)) {
        return item.keys.get(keyId) === content ? { ok: true } : refuse('key reused');
      }

      const reportable =
        item.status === 'taken' || item.status === 'done' || item.status === 'failed';
      if (!reportable) return refuse('not taken');
      if (item.worker !== worker) return refuse('not holder');

      if (hasText) item.messages.push({ text, at: now() });
      if (outcome != null && item.status === 'taken') {
        item.status = outcome; // the first outcome stands
        active.delete(item.task);
      }
      if (keyId !== null) item.keys.set(keyId, content);
      return { ok: true };
    },

    release(id, worker) {
      if (isBlank(worker)) return refuse('invalid worker');
      const item = lookup(id);
      if (!item) return refuse('not found');
      if (item.status !== 'taken') return refuse('not taken');
      if (item.worker !== worker) return refuse('not holder');

      item.status = 'waiting';
      item.worker = null;
      return { ok: true };
    },

    cancel(id) {
      const item = lookup(id);
      if (!item) return refuse('not found');
      if (item.status === 'cancelled') return { ok: true };
      if (item.status !== 'waiting') return refuse(item.status);

      item.status = 'cancelled';
      active.delete(item.task);
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      const item = lookup(id);
      return item ? view(item) : null;
    },
  };
}
```

The module is above; I had no way to run it here, so it is untested.

**Decisions on the open points**
- **Reports without text:** a report with an outcome but no text sets the outcome and adds no message. A report with neither is refused as `empty report`. Whitespace-only text counts as no text.
- **Key reused:** the same key from the same worker with identical text and outcome returns `ok` without recording twice, so retries are safe. The same key with different content is refused as `key reused`.
- **Cancelling an expired item:** refused with reason `expired`, and the item stays `expired` so the record shows what actually happened. Cancelling an already cancelled item returns `ok`.

**Other choices**
- **Expiry clock:** it runs from when the item was added and is not reset by a hand-back. An item released more than 24 hours after it was added therefore expires straight away, and its task can be added again.
- **Pause:** while paused, `poll()` returns an empty array and `take` is refused with `paused`. Adding, reporting, releasing and cancelling still work, and the expiry clock keeps running.
- **Poll:** it returns only items that can be taken now, oldest first.
- **Who can report:** only the worker currently holding the item, or the one who finished it. After a hand-back, the former worker's new reports are refused.
- **Copies:** `poll`, `take` and `get` return copies, so a worker cannot alter the queue's records by changing what it was given.
- **Blank task or worker name:** refused, like a blank prompt.
- **Worker names:** they are taken on trust; nothing stops one worker from passing another's name.