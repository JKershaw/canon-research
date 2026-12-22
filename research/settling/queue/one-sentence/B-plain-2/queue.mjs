const DEFAULT_LEASE_MS = 30 * 60 * 1000;
const OUTCOMES = new Set([undefined, 'done', 'failed']);

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now, leaseMs = DEFAULT_LEASE_MS }) {
  const items = new Map(); // id -> record, in the order added
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, before anything reads or changes a status.
  function expireSilent() {
    const time = now();
    for (const record of items.values()) {
      if (record.status === 'taken' && time - record.heardAt >= leaseMs) {
        record.status = 'expired';
      }
    }
  }

  // Copies, so callers cannot change the queue's state from outside.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  // The items that may be taken now: the oldest waiting item of each task
  // that nobody is currently working on.
  function available() {
    const all = [...items.values()];
    const claimed = new Set(all.filter((r) => r.status === 'taken').map((r) => r.task));
    return all.filter((record) => {
      if (record.status !== 'waiting' || claimed.has(record.task)) return false;
      claimed.add(record.task);
      return true;
    });
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return refuse('task required');
      if (!isFilled(prompt)) return refuse('prompt required');

      const id = String(nextId++);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        heardAt: null,
        reports: new Map(), // key -> the report made with it and its result
      });
      return ok({ id });
    },

    poll() {
      expireSilent();
      return paused ? [] : available().map(view);
    },

    take(id, worker) {
      expireSilent();
      if (!isFilled(worker)) return refuse('worker required');
      const record = items.get(id);
      if (!record) return refuse('not found');

      // A repeated take by the holder succeeds, in case the first reply was lost.
      if (record.status === 'taken' && record.worker === worker) {
        return ok({ item: view(record) });
      }
      if (record.status !== 'waiting') return refuse(record.status);
      if (paused) return refuse('paused');
      if (!available().includes(record)) return refuse('task busy');

      record.status = 'taken';
      record.worker = worker;
      record.heardAt = now();
      return ok({ item: view(record) });
    },

    report(id, worker, input) {
      expireSilent();
      const { text, outcome, key } = input ?? {};
      if (!isFilled(worker)) return refuse('worker required');
      if (typeof text !== 'string') return refuse('text required');
      if (!OUTCOMES.has(outcome)) return refuse('bad outcome');
      if (key !== undefined && typeof key !== 'string') return refuse('bad key');

      const record = items.get(id);
      if (!record) return refuse('not found');
      if (record.worker !== worker) return refuse('not your item');

      const earlier = key === undefined ? undefined : record.reports.get(key);
      if (earlier) {
        const same = earlier.text === text && earlier.outcome === outcome;
        return same ? { ...earlier.result } : refuse('key reused');
      }

      // Whatever the holder says is kept, even if it arrives too late
      // to change the status.
      const at = now();
      record.messages.push({ text, at });

      let result;
      if (record.status === 'taken') {
        record.heardAt = at;
        if (outcome) record.status = outcome;
        result = ok();
      } else {
        result = refuse(record.status);
      }

      if (key !== undefined) record.reports.set(key, { text, outcome, result });
      return { ...result };
    },

    cancel(id) {
      expireSilent();
      const record = items.get(id);
      if (!record) return refuse('not found');
      if (record.status === 'cancelled') return ok();
      if (record.status !== 'waiting' && record.status !== 'taken') {
        return refuse(record.status);
      }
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
      expireSilent();
      const record = items.get(id);
      return record ? view(record) : null;
    },
  };
}
