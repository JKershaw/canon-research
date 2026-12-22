```js
const WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;
const SILENCE_LIMIT_MS = 2 * 60 * 60 * 1000;

const OUTCOMES = new Set([undefined, 'done', 'failed']);

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now, waitLimitMs = WAIT_LIMIT_MS, silenceLimitMs = SILENCE_LIMIT_MS }) {
  // id -> { item, deadline, addedAt, keys }. Insertion order is queue order.
  const entries = new Map();
  let nextId = 1;
  let pausedAt = null;

  const copy = ({ item }) => ({ ...item, messages: item.messages.map((m) => ({ ...m })) });

  // Expiry is applied lazily, before anything reads or changes state.
  function sweep() {
    const time = now();
    for (const { item, deadline } of entries.values()) {
      const ticking = item.status === 'taken' || (item.status === 'waiting' && pausedAt === null);
      if (ticking && time >= deadline) item.status = 'expired';
    }
    return time;
  }

  function lookup(id) {
    sweep();
    return entries.get(id);
  }

  const isBusy = (task) =>
    [...entries.values()].some(({ item }) => item.task === task && item.status === 'taken');

  // The oldest waiting entry of each task that nobody is working on.
  function available() {
    const seen = new Set();
    const result = [];
    for (const entry of entries.values()) {
      const { task, status } = entry.item;
      if (status !== 'waiting' || seen.has(task)) continue;
      seen.add(task);
      if (!isBusy(task)) result.push(entry);
    }
    return result;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse('task required');
      if (!isFilled(prompt)) return refuse('prompt required');

      const time = sweep();
      const id = String(nextId++);
      entries.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: time,
        deadline: time + waitLimitMs,
        keys: new Map(),
      });
      return ok({ id });
    },

    poll() {
      sweep();
      return pausedAt === null ? available().map(copy) : [];
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse('worker required');
      const entry = lookup(id);
      if (!entry) return refuse('not found');
      const { item } = entry;

      // A retried take by the current holder succeeds, even while paused.
      if (item.status === 'taken' && item.worker === worker) return ok({ item: copy(entry) });
      if (item.status !== 'waiting') return refuse(item.status);
      if (pausedAt !== null) return refuse('paused');
      if (isBusy(item.task)) return refuse('task busy');
      if (!available().includes(entry)) return refuse('earlier prompt waiting');

      item.status = 'taken';
      item.worker = worker;
      entry.deadline = now() + silenceLimitMs;
      return ok({ item: copy(entry) });
    },

    report(id, worker, update) {
      const { text, outcome, key } = update ?? {};
      if (!isFilled(worker)) return refuse('worker required');
      if (typeof text !== 'string') return refuse('text required');
      if (!OUTCOMES.has(outcome)) return refuse('bad outcome');
      if (key !== undefined && typeof key !== 'string') return refuse('bad key');

      const entry = lookup(id);
      if (!entry) return refuse('not found');
      const { item, keys } = entry;
      if (item.worker !== worker) return refuse('not your item');

      // Checked before status, so that retrying a final report still succeeds.
      if (key !== undefined && keys.has(key)) {
        const earlier = keys.get(key);
        return earlier.text === text && earlier.outcome === outcome ? ok() : refuse('key reused');
      }

      if (item.status !== 'taken' && item.status !== 'expired') return refuse(item.status);
      // A late progress report revives the item, unless its task has moved on.
      // A late final report is always recorded.
      if (item.status === 'expired' && outcome === undefined && isBusy(item.task)) {
        return refuse('expired');
      }

      const time = now();
      item.messages.push({ text, at: time });
      item.status = outcome ?? 'taken';
      entry.deadline = time + silenceLimitMs;
      if (key !== undefined) keys.set(key, { text, outcome });
      return ok();
    },

    cancel(id) {
      const entry = lookup(id);
      if (!entry) return refuse('not found');
      const { item } = entry;
      if (item.status === 'done' || item.status === 'failed') return refuse(item.status);
      item.status = 'cancelled';
      return ok();
    },

    pause() {
      const time = sweep();
      pausedAt ??= time;
      return ok();
    },

    resume() {
      if (pausedAt === null) return ok();
      const time = now();
      // Time spent paused does not count towards the waiting limit.
      for (const entry of entries.values()) {
        if (entry.item.status === 'waiting') {
          entry.deadline += time - Math.max(pausedAt, entry.addedAt);
        }
      }
      pausedAt = null;
      return ok();
    },

    get(id) {
      const entry = lookup(id);
      return entry ? copy(entry) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition was open:

- **Tasks run one prompt at a time, in order.** This stops two agents working on the same task at once. `poll` shows only the oldest waiting prompt of each idle task.
- **Expiry:** a prompt expires after 24 hours waiting, or after 2 hours taken with no report. You can change both with the optional `waitLimitMs` and `silenceLimitMs`.
- **Late reports:** the original worker can still report on an expired item. A final outcome is always recorded. A progress report revives the item only if no other prompt for that task is taken.
- **Pause:** it stops new work being handed out. Reports still work, and the silence limit keeps running.
- **Retries:** repeating a `take` by the same worker succeeds. Repeating a `report` with the same `key` doesn't add a second message.
- **Cancel:** you can cancel waiting, taken or expired items. The worker finds out when its next report is refused with `cancelled`, and that report isn't recorded.
- **Memory:** finished items are kept for as long as the queue exists, so a long-running process would eventually need pruning.