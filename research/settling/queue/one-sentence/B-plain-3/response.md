```js
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports. Everything is held in memory.

const HOUR = 60 * 60 * 1000;
const OUTCOMES = [undefined, 'done', 'failed'];

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now, waitingTtl = 24 * HOUR, silenceTtl = HOUR }) {
  const records = new Map(); // insertion order is queue order
  let nextId = 1;
  let pausedAt = null;

  // Expiry is applied lazily, whenever a record is looked at.
  // Waiting items do not age while the queue is paused.
  function refresh(record, at) {
    const { status } = record.item;
    const ageing = status === 'taken' || (status === 'waiting' && pausedAt === null);
    if (ageing && at >= record.expiresAt) record.item.status = 'expired';
    return record;
  }

  function find(id, at) {
    const record = records.get(id);
    return record && refresh(record, at);
  }

  // Callers get copies, so they cannot change the queue's state by accident.
  const copy = ({ item }) => ({
    ...item,
    messages: item.messages.map((message) => ({ ...message })),
  });

  return {
    add({ task, prompt } = {}) {
      if (!isFilled(task)) return refuse('task required');
      if (!isFilled(prompt)) return refuse('prompt required');

      const id = String(nextId++);
      const at = now();
      records.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: at,
        expiresAt: at + waitingTtl,
        keys: new Map(),
      });
      return ok({ id });
    },

    poll() {
      if (pausedAt !== null) return [];
      const at = now();
      return [...records.values()]
        .filter((record) => refresh(record, at).item.status === 'waiting')
        .map(copy);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse('worker required');
      const at = now();
      const record = find(id, at);
      if (!record) return refuse('not found');
      const { item } = record;

      // A repeated take by the owner succeeds, in case the first reply was lost.
      if (item.status === 'taken') {
        return item.worker === worker ? ok({ item: copy(record) }) : refuse('already taken');
      }
      if (item.status !== 'waiting') return refuse(item.status);
      if (pausedAt !== null) return refuse('paused');

      item.status = 'taken';
      item.worker = worker;
      record.expiresAt = at + silenceTtl;
      return ok({ item: copy(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      if (!isFilled(worker)) return refuse('worker required');
      if (typeof text !== 'string') return refuse('text required');
      if (!OUTCOMES.includes(outcome)) return refuse('bad outcome');
      if (key !== undefined && !isFilled(key)) return refuse('bad key');
      if (outcome === undefined && text.trim() === '') return refuse('empty report');

      const at = now();
      const record = find(id, at);
      if (!record) return refuse('not found');
      const { item, keys } = record;
      if (item.worker !== null && item.worker !== worker) return refuse('not your item');

      // A retried report is accepted once, even after it has finished the item.
      if (item.worker === worker && key !== undefined && keys.has(key)) {
        const seen = keys.get(key);
        return seen.text === text && seen.outcome === outcome ? ok() : refuse('key reused');
      }

      // An expired item that had an owner can still be reported on by that owner.
      // It was never offered to anyone else, so the late result is safe to keep.
      const owned = item.worker === worker;
      if (!owned || (item.status !== 'taken' && item.status !== 'expired')) {
        return refuse(item.status === 'waiting' ? 'not taken' : item.status);
      }

      item.messages.push({ text, at });
      item.status = outcome ?? 'taken';
      record.expiresAt = at + silenceTtl;
      if (key !== undefined) keys.set(key, { text, outcome });
      return ok();
    },

    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse('not found');
      const { item } = record;

      if (item.status === 'done' || item.status === 'failed') return refuse(item.status);
      // Expired with no owner is already final. With an owner, cancelling
      // shuts out any late report.
      if (item.status === 'expired' && item.worker === null) return refuse('expired');

      item.status = 'cancelled';
      return ok();
    },

    pause() {
      pausedAt ??= now();
      return ok();
    },

    resume() {
      if (pausedAt === null) return ok();
      const at = now();
      for (const record of records.values()) {
        if (record.item.status !== 'waiting') continue;
        // Give back only the paused time this item was actually queued for.
        record.expiresAt += at - Math.max(pausedAt, record.addedAt);
      }
      pausedAt = null;
      return ok();
    },

    get(id) {
      const record = find(id, now());
      return record ? copy(record) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition was open:

- **Expiry:** a waiting item expires after 24 hours. A taken item expires after 1 hour without a report. You can change both with `waitingTtl` and `silenceTtl`.
- **No automatic requeue:** a silent worker may already have changed code, so its prompt isn't handed to someone else. It can still report late, which revives or finishes the item. To retry the work, `add` it again.
- **Pause:** it stops work being handed out (`poll` returns `[]` and new `take` calls are refused). Adding, reporting and cancelling still work, and waiting items don't age.
- **Retries:** the owner can safely repeat a `take`. A report with a `key` is recorded only once, and reusing that key with different content is refused.
- **Ownership:** only the worker that took an item can report on it. A cancelled item refuses reports with `"cancelled"`, which tells the worker to stop.
- **Memory:** finished items are kept indefinitely as the record, so a long-running process would eventually need pruning or persistence.