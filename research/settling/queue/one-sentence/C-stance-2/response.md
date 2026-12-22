```javascript
// Work queue: in-memory hand-off of prompts to coding agents, with a record of reports.
//
// Choices where the spec left room:
// - A taken item that is not reported within `ttl` ms expires. Expiry is terminal.
// - While paused, poll() returns nothing and take() refuses. add() and reports still work.
// - Reports from a non-holder are refused. Progress reports (no outcome) keep the item "taken".
// - A report with a repeated `key` from the same item is acknowledged but not recorded twice.
//   This makes retries safe.
// - Cancelling works on waiting or taken items. Items already finished cannot be cancelled.
// - Returned items are copies, so callers cannot mutate queue state.

const OUTCOMES = new Set(['done', 'failed']);

export function createQueue({ now = Date.now, ttl = 10 * 60 * 1000 } = {}) {
  const items = new Map();   // id -> item
  const meta = new Map();    // id -> { takenAt, keys: Set }
  let nextId = 1;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isStr = (v) => typeof v === 'string';

  // Expire a taken item whose holder has gone silent too long.
  function refresh(item) {
    if (item.status === 'taken' && now() - meta.get(item.id).takenAt >= ttl) {
      item.status = 'expired';
    }
  }

  function find(id) {
    const item = items.get(id);
    if (!item) return null;
    refresh(item);
    return item;
  }

  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add({ task, prompt } = {}) {
      if (!isStr(task) || !isStr(prompt)) return fail('invalid');
      const id = nextId++;
      items.set(id, { id, task, prompt, status: 'waiting', worker: null, messages: [] });
      meta.set(id, { takenAt: 0, keys: new Set() });
      return { ok: true, id };
    },

    poll() {
      if (paused) return [];
      const out = [];
      for (const item of items.values()) {
        refresh(item);
        if (item.status === 'waiting') out.push(view(item));
      }
      return out;
    },

    take(id, worker) {
      if (!isStr(worker) || worker === '') return fail('invalid');
      const item = find(id);
      if (!item) return fail('not_found');
      if (paused) return fail('paused');
      if (item.status !== 'waiting') return fail('not_waiting');
      item.status = 'taken';
      item.worker = worker;
      meta.get(id).takenAt = now();
      return { ok: true, item: view(item) };
    },

    report(id, worker, { text = '', outcome, key } = {}) {
      if (!isStr(worker) || !isStr(text)) return fail('invalid');
      if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail('invalid');
      if (key !== undefined && !isStr(key)) return fail('invalid');

      const item = find(id);
      if (!item) return fail('not_found');
      if (item.worker !== worker) return fail('wrong_worker');

      const m = meta.get(id);
      // Repeated keyed reports are acknowledged without being recorded again.
      if (key !== undefined && m.keys.has(key)) return { ok: true };

      if (item.status !== 'taken') return fail('not_active');

      if (key !== undefined) m.keys.add(key);
      item.messages.push({ text, at: now() });
      if (outcome !== undefined) item.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return fail('not_found');
      if (item.status !== 'waiting' && item.status !== 'taken') return fail('not_active');
      item.status = 'cancelled';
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
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```