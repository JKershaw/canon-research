```js
import { randomUUID } from 'node:crypto';

const LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now }) {
  const records = new Map();      // id -> record, oldest first
  const latestByTask = new Map(); // task -> newest record for that task
  let paused = false;

  // Expiry is applied when a record is looked at, so no timers are needed.
  // Once seen as expired, an item stays expired even if the clock steps back.
  function refresh(record, time = now()) {
    if (record.status === 'waiting' && time - record.addedAt >= LIFETIME_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers only ever get copies, so they cannot change the queue's state.
  function snapshot({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse('blank task');
      if (!isFilled(prompt)) return refuse('blank prompt');

      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous);
        if (status === 'waiting' || status === 'taken') return refuse(`task already ${status}`);
      }

      // Random ids, so a worker holding an id from before a restart cannot hit a new item.
      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Map(), // report key -> content first sent with it
      };
      records.set(record.id, record);
      latestByTask.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      const time = now();
      return [...records.values()]
        .filter((record) => refresh(record, time).status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse('blank worker');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: snapshot(record) });
    },

    report(id, worker, body) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      // Only taken and finished items have a worker.
      if (record.worker === null || record.worker !== worker) return refuse('not your item');

      const { text, outcome, key } = body ?? {};
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse('unknown outcome');
      if (key != null && !isFilled(key)) return refuse('invalid key');

      const hasText = isFilled(text);
      if (!hasText && outcome == null) return refuse('empty report');

      if (key != null) {
        const content = JSON.stringify([hasText ? text : null, outcome ?? null]);
        const first = record.keys.get(key);
        if (first === content) return ok(); // a retry: already recorded
        if (first !== undefined) return refuse('key reused with different content');
        record.keys.set(key, content);
      }

      if (hasText) record.messages.push({ text, at: now() });
      if (outcome != null && record.status === 'taken') record.status = outcome;
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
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
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this code.

**Choices where the definition was open**

- **Reports without text:** an outcome alone is accepted and adds no message. A report with neither text nor outcome is refused.
- **Reused keys:** keys are scoped to one item. An identical retry returns `ok` and records nothing. Different content under the same key is refused, so a worker bug doesn't silently lose a report.
- **Cancelling an expired item:** this is refused and the item stays `expired`, so the record shows what actually happened. Cancelling twice is also refused.
- **Pause:** `poll()` returns nothing and `take()` is refused. You can still add and cancel, workers can still report, and the 24-hour expiry keeps running.

**Limits to know about in daily use**

- **A silent worker blocks its task.** A taken item never expires and can't be cancelled, so if a worker dies, you can't add that task again. The only way out through this interface is to report as that worker, using the name shown by `get(id)`. If this happens often, I'd add an explicit owner-only `release(id)`.
- **Worker names aren't authenticated.** Any caller that knows a name and an item id can report as that worker, and `get()` reveals the name. If workers might misbehave, the layer that exposes the queue should set `worker` from each caller's credentials and limit who can call `add`, `cancel` and `pause`.
- **Nothing is persisted or capped.** A restart loses everything, and history and message sizes grow without limit.