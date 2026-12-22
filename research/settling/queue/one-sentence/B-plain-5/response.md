```js
const DEFAULT_WAIT_MS = 24 * 60 * 60 * 1000;
const DEFAULT_SILENT_MS = 60 * 60 * 1000;
const OUTCOMES = [undefined, 'done', 'failed'];

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * In-memory work queue for coding agents.
 *
 * waitMs:   how long a prompt may wait to be taken (paused time is not counted).
 * silentMs: how long a worker may hold an item without reporting.
 */
export function createQueue({ now, waitMs = DEFAULT_WAIT_MS, silentMs = DEFAULT_SILENT_MS }) {
  const records = new Map(); // id -> record, in the order added
  let nextId = 1;
  let pausedAt = null;

  // Expiry is applied lazily, whenever a record is looked at.
  function expireIfDue(record, time) {
    const { status } = record.item;
    const stale = status === 'waiting' && pausedAt === null && time - record.since >= waitMs;
    const silent = status === 'taken' && time - record.since >= silentMs;
    if (stale || silent) record.item.status = 'expired';
    return record;
  }

  function find(id, time) {
    const record = records.get(id);
    return record && expireIfDue(record, time);
  }

  function expireAll(time) {
    for (const record of records.values()) expireIfDue(record, time);
  }

  // Callers get copies, so they cannot change the queue's state.
  const copy = ({ item }) => ({ ...item, messages: item.messages.map((m) => ({ ...m })) });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse('task required');
      if (!isFilled(prompt)) return refuse('prompt required');

      const id = String(nextId++);
      records.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        since: now(), // start of the current expiry window
        keys: new Map(), // report key -> what was reported under it
      });
      return ok({ id });
    },

    poll() {
      expireAll(now());
      if (pausedAt !== null) return [];
      return [...records.values()].filter((r) => r.item.status === 'waiting').map(copy);
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse('worker required');
      const time = now();
      const record = find(id, time);
      if (!record) return refuse('not found');
      const { item } = record;

      // A repeat take by the holder succeeds, in case the first reply was lost.
      const alreadyHeld = item.status === 'taken' && item.worker === worker;
      if (!alreadyHeld) {
        if (item.status !== 'waiting') return refuse(item.status);
        if (pausedAt !== null) return refuse('paused');
        item.status = 'taken';
        item.worker = worker;
      }
      record.since = time;
      return ok({ item: copy(record) });
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (!isFilled(worker)) return refuse('worker required');
      if (typeof text !== 'string') return refuse('text required');
      if (!OUTCOMES.includes(outcome)) return refuse('bad outcome');
      if (key !== undefined && typeof key !== 'string') return refuse('bad key');

      const time = now();
      const record = find(id, time);
      if (!record) return refuse('not found');
      const { item, keys } = record;

      if (item.worker === null) {
        return refuse(item.status === 'waiting' ? 'not taken' : item.status);
      }
      if (item.worker !== worker) return refuse('not yours');

      // Checked before status, so that retrying a final report still succeeds.
      if (key !== undefined && keys.has(key)) {
        const seen = keys.get(key);
        return seen.text === text && seen.outcome === outcome ? ok() : refuse('key reused');
      }

      // An expired item still accepts its worker's late report: nobody else
      // can have taken it, and the record of what happened is worth keeping.
      if (item.status !== 'taken' && item.status !== 'expired') return refuse(item.status);

      item.messages.push({ text, at: time });
      item.status = outcome ?? 'taken';
      record.since = time;
      if (key !== undefined) keys.set(key, { text, outcome });
      return ok();
    },

    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse('not found');
      const { item } = record;
      if (item.status === 'done' || item.status === 'failed') return refuse(item.status);
      item.status = 'cancelled';
      return ok();
    },

    pause() {
      if (pausedAt === null) {
        const time = now();
        expireAll(time); // anything already overdue stays expired
        pausedAt = time;
      }
      return ok();
    },

    resume() {
      if (pausedAt !== null) {
        const time = now();
        for (const record of records.values()) {
          if (record.item.status !== 'waiting') continue;
          // Skip only the part of the pause during which the item existed.
          record.since += time - Math.max(pausedAt, record.since);
        }
        pausedAt = null;
      }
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

- **Expiry:** a prompt expires after 24 hours of waiting, or after 1 hour with a worker that sends no report. Both limits are optional settings on `createQueue`. Any report restarts the 1-hour window.
- **No automatic requeue:** a silent worker may have already changed code, so handing the same prompt to another worker could repeat the work. Add it again if you want it rerun.
- **Late reports:** the original worker can still report on an expired item. A progress report sets it back to `taken`, and an outcome finishes it.
- **Pause:** `poll` returns nothing and new takes are refused. Adding, reporting and cancelling still work. Paused time doesn't count toward the waiting limit, but a worker's silence limit keeps running.
- **Cancel:** works on waiting, taken and expired items. Later reports are refused with `"cancelled"`, which is how a worker finds out. Finished items can't be cancelled.
- **Retries:** repeating a `take`, or a `report` with the same `key`, succeeds without duplicating anything. Reusing a key with different content is refused.