```js
import { randomUUID } from 'node:crypto';

const HOUR = 60 * 60 * 1000;

/**
 * An in-memory queue of prompts for coding agents.
 *
 * waitingTtlMs: how long a prompt may wait to be taken (time spent paused is not counted).
 * silenceTtlMs: how long a worker may hold an item without being heard from.
 * Pass Infinity to turn either limit off.
 */
export function createQueue({
  now = Date.now,
  waitingTtlMs = 24 * HOUR,
  silenceTtlMs = 2 * HOUR,
} = {}) {
  const records = new Map(); // insertion order is queue order
  let pausedAt = null;

  const accept = () => ({ ok: true });
  const refuse = (reason) => ({ ok: false, reason });
  const isFilled = (value) => typeof value === 'string' && value.trim() !== '';
  const isFinished = (record) => record.status === 'done' || record.status === 'failed';

  // Callers get copies, so they cannot change the queue by editing a result.
  const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  // Expiry is applied lazily: methods that depend on status call this first.
  function settle() {
    const time = now();
    for (const record of records.values()) {
      if (time < record.expiresAt) continue;
      const running =
        record.status === 'taken' || (record.status === 'waiting' && pausedAt === null);
      if (running) record.status = 'expired';
    }
    return time;
  }

  return {
    add({ task, prompt } = {}) {
      if (!isFilled(task)) return refuse('task must be a non-empty string');
      if (!isFilled(prompt)) return refuse('prompt must be a non-empty string');

      const time = now();
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        expiresAt: time + waitingTtlMs,
        reports: new Map(), // key -> the report first sent with it
      });
      return { ok: true, id };
    },

    // The items available to take, oldest first. Nothing is available while paused.
    poll() {
      settle();
      if (pausedAt !== null) return [];
      return [...records.values()]
        .filter((record) => record.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      const time = settle();
      if (!isFilled(worker)) return refuse('worker must be a non-empty string');
      const record = records.get(id);
      if (!record) return refuse('unknown id');

      // A worker repeating its own take (say, after losing the reply) gets the item again.
      const repeat = record.status === 'taken' && record.worker === worker;
      if (!repeat) {
        if (record.status === 'taken') return refuse('already taken');
        if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
        if (pausedAt !== null) return refuse('queue is paused');
        record.status = 'taken';
        record.worker = worker;
      }
      record.expiresAt = time + silenceTtlMs;
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const time = settle();
      const text = details?.text;
      const outcome = details?.outcome ?? undefined;
      const key = details?.key ?? undefined;

      if (typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && !isFilled(key)) return refuse('key must be a non-empty string');

      const record = records.get(id);
      if (!record) return refuse('unknown id');
      if (record.worker === null) return refuse('item was never taken');
      if (record.worker !== worker) return refuse('item belongs to another worker');

      // A cancelled item keeps what its worker says, but tells the worker to stop.
      const cancelled = record.status === 'cancelled';
      const answer = () =>
        cancelled ? refuse('item is cancelled; report recorded') : accept();

      // Retries are recognised before the finished check, so a repeated "done" succeeds.
      const earlier = key === undefined ? undefined : record.reports.get(key);
      if (earlier) {
        if (earlier.text !== text || earlier.outcome !== outcome) {
          return refuse('key already used for a different report');
        }
        return answer();
      }
      if (isFinished(record)) return refuse(`item is already ${record.status}`);

      record.messages.push({ text, at: time });
      if (key !== undefined) record.reports.set(key, { text, outcome });
      if (!cancelled) {
        // This also revives an expired item: nobody else can have taken it.
        record.status = outcome ?? 'taken';
        record.expiresAt = time + silenceTtlMs;
      }
      return answer();
    },

    cancel(id) {
      settle();
      const record = records.get(id);
      if (!record) return refuse('unknown id');
      if (isFinished(record)) return refuse(`item is already ${record.status}`);
      record.status = 'cancelled';
      return accept();
    },

    pause() {
      const time = settle();
      pausedAt ??= time;
      return accept();
    },

    resume() {
      if (pausedAt === null) return accept();
      const time = now();
      for (const record of records.values()) {
        if (record.status === 'waiting') {
          record.expiresAt += time - Math.max(pausedAt, record.addedAt);
        }
      }
      pausedAt = null;
      return accept();
    },

    get(id) {
      settle();
      const record = records.get(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition was open:

- **Expiry:** a prompt expires after 24 hours of waiting, or when its worker has been silent for 2 hours. Both limits can be changed in `createQueue`.
- **No automatic requeue:** an expired item isn't handed to a second worker, because the first may already have changed code. If the first worker reports late, the report is accepted.
- **Pause:** it stops new work being handed out, and waiting prompts don't age during it. Workers can still report.
- **Retries:** repeating your own `take` is safe, and so is repeating a `report` with the same `key`. Reusing a key for different content is refused.
- **Cancellation:** a later report from the worker is saved in `messages`, but returns `ok: false` so the worker knows to stop. This is the one refusal that changes stored data.
- **Finished items:** `done` and `failed` are final, so new reports and cancellation are refused.
- **Input checks:** `add` can also return `{ ok: false, reason }`, for an empty `task` or `prompt`.