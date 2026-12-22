// In-memory work queue. A taken item expires if its worker goes `lease` ms
// without reporting; waiting items are held indefinitely.
export function createQueue({ now, lease = 10 * 60_000 }) {
  const items = new Map();
  let nextId = 1;
  let paused = false;

  const ok = (extra) => ({ ok: true, ...extra });
  const no = (reason) => ({ ok: false, reason });

  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id, task, prompt, status, worker,
    messages: messages.map((m) => ({ ...m })),
  });

  // Look up an item, applying lease expiry lazily.
  const find = (id) => {
    const item = items.get(id);
    if (item?.status === 'taken' && now() - item.touched >= lease) item.status = 'expired';
    return item;
  };

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string' || typeof prompt !== 'string') return no('bad input');
      const id = String(nextId++);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null, messages: [],
        keys: new Set(), touched: 0,
      });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...items.values()].filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (typeof worker !== 'string' || !worker) return no('bad worker');
      if (paused) return no('paused');
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting') return no(item.status);
      item.status = 'taken';
      item.worker = worker;
      item.touched = now();
      return ok({ item: view(item) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const item = find(id);
      if (!item) return no('not found');
      // A retried report (same key) is acknowledged without being recorded twice.
      if (item.worker === worker && key !== undefined && item.keys.has(key)) return ok();
      if (item.status !== 'taken') return no(item.status);
      if (item.worker !== worker) return no('wrong worker');
      if (text !== undefined && typeof text !== 'string') return no('bad text');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') return no('bad outcome');
      const at = now();
      if (text !== undefined) item.messages.push({ text, at });
      if (key !== undefined) item.keys.add(key);
      if (outcome) item.status = outcome;
      item.touched = at;
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting' && item.status !== 'taken') return no(item.status);
      item.status = 'cancelled';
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
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
