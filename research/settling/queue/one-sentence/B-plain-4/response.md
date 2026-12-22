```js
const HOUR = 60 * 60 * 1000;
const OUTCOMES = [undefined, 'done', 'failed'];

/**
 * In-memory work queue for coding agents.
 *
 * waitingTtlMs: how long a prompt may wait to be taken. Paused time does not count.
 * leaseMs: how long a worker may stay silent after taking or reporting.
 */
export function createQueue({ now, waitingTtlMs = 24 * HOUR, leaseMs = HOUR }) {
  const records = new Map(); // id -> record, in insertion order
  let nextId = 1;
  let pausedAt = null;

  const ok = (extra) => ({ ok: true, ...extra });
  const refuse = (reason) => ({ ok: false, reason });
  const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

  const view = ({ item }) => ({
    ...item,
    messages: item.messages.map((message) => ({ ...message })),
  });

  // Expiry is applied lazily, at the start of every operation that depends on it.
  function sweep() {
    const at = now();
    for (const record of records.values()) {
      const { status } = record.item;
      const stale =
        (status === 'waiting' && pausedAt === null && at - record.since >= waitingTtlMs) ||
        (status === 'taken' && at - record.since >= leaseMs);
      // An expired taken item is not requeued: its worker may have half-done the work.
      if (stale) record.item.status = 'expired';
    }
    return at;
  }

  // Prompts for one task run one at a time, so agents don't work over each other.
  function busyTasks() {
    const busy = new Set();
    for (const { item } of records.values()) {
      if (item.status === 'taken') busy.add(item.task);
    }
    return busy;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse('task required');
      if (!isFilled(prompt)) return refuse('prompt required');

      const at = sweep();
      const id = `q${nextId++}`;
      records.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        since: at, // start of the current waiting or lease period
        reports: new Map(), // key -> { text, outcome, result }
      });
      return ok({ id });
    },

    // Items that can be taken now: the oldest waiting one of each idle task.
    poll() {
      sweep();
      if (pausedAt !== null) return [];

      const unavailable = busyTasks();
      const available = [];
      for (const record of records.values()) {
        const { status, task } = record.item;
        if (status !== 'waiting' || unavailable.has(task)) continue;
        unavailable.add(task);
        available.push(view(record));
      }
      return available;
    },

    take(id, worker) {
      if (!isFilled(worker)) return refuse('worker required');
      const at = sweep();
      const record = records.get(id);
      if (!record) return refuse('unknown id');
      const { item } = record;

      // A repeat from the current holder is a retry after a lost reply.
      if (item.status === 'taken' && item.worker === worker) return ok({ item: view(record) });
      if (item.status !== 'waiting') return refuse(item.status);
      if (pausedAt !== null) return refuse('paused');
      if (busyTasks().has(item.task)) return refuse('task busy');
      for (const { item: earlier } of records.values()) {
        if (earlier === item) break;
        if (earlier.task === item.task && earlier.status === 'waiting') {
          return refuse('earlier prompt waiting');
        }
      }

      item.status = 'taken';
      item.worker = worker;
      record.since = at;
      return ok({ item: view(record) });
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      if (!isFilled(worker)) return refuse('worker required');
      if (typeof text !== 'string') return refuse('text required');
      if (!OUTCOMES.includes(outcome)) return refuse('bad outcome');
      if (key !== undefined && typeof key !== 'string') return refuse('bad key');
      if (outcome === undefined && !isFilled(text)) return refuse('empty report');

      const at = sweep();
      const record = records.get(id);
      if (!record) return refuse('unknown id');
      const { item } = record;
      if (item.worker !== worker) return refuse('not your item');

      // A repeated key gets the original answer and changes nothing.
      const previous = key === undefined ? undefined : record.reports.get(key);
      if (previous) {
        if (previous.text !== text || previous.outcome !== outcome) return refuse('key reused');
        return { ...previous.result };
      }

      if (item.status === 'done' || item.status === 'failed') return refuse(item.status);

      // Late reports on cancelled or expired items are kept, but the worker
      // is still refused so that it knows to stop.
      item.messages.push({ text, at });
      let result;
      if (item.status === 'taken') {
        item.status = outcome ?? 'taken';
        record.since = at;
        result = ok();
      } else {
        result = refuse(item.status);
      }
      if (key !== undefined) record.reports.set(key, { text, outcome, result });
      return { ...result };
    },

    cancel(id) {
      sweep();
      const record = records.get(id);
      if (!record) return refuse('unknown id');
      const { status } = record.item;
      if (status === 'cancelled') return ok();
      if (status !== 'waiting' && status !== 'taken') return refuse(status);
      record.item.status = 'cancelled';
      return ok();
    },

    pause() {
      const at = sweep();
      pausedAt ??= at;
      return ok();
    },

    resume() {
      if (pausedAt === null) return ok();
      const at = now();
      for (const record of records.values()) {
        if (record.item.status === 'waiting') {
          record.since += at - Math.max(pausedAt, record.since);
        }
      }
      pausedAt = null;
      return ok();
    },

    get(id) {
      sweep();
      const record = records.get(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this code. These are the choices I made where the definition left things open:

- **Task ordering:** `task` is treated as a grouping key. Each task has at most one prompt in progress, taken oldest first. If `task` is only a descriptive label, remove that restriction.
- **Expiry:** an untaken prompt expires after 24 hours, not counting paused time. Time spent queued behind another prompt for the same task does count. A taken prompt expires after 1 hour without a report. Both limits are configurable.
- **No requeueing:** expired work is never handed out again automatically, to avoid running a prompt twice.
- **Pause:** it stops new takes. Adding, reporting and cancelling still work, and leases on taken items keep running.
- **Late reports:** a report from the assigned worker on a cancelled or expired item is saved in `messages`, but returns `{ ok: false }`.
- **Retries:** a repeated `take` by the same worker succeeds while it holds the item. A repeated report with the same `key` isn't recorded twice.