const TTL = 24 * 60 * 60 * 1000;

const ok = (extra) => ({ ok: true, ...extra });
const no = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map();
  let paused = false;
  let lastId = 0;

  // Expiry is applied whenever an item is looked up, so no timers are needed.
  function refresh(item) {
    if (item?.status === 'waiting' && now() - item.addedAt >= TTL) item.status = 'expired';
    return item;
  }
  const find = (id) => refresh(items.get(id));
  const all = () => [...items.values()].map(refresh);

  // Callers get copies, so they cannot change the queue's records.
  const view = ({ id, task, prompt, status, worker, messages }) =>
    ({ id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) });

  return {
    add({ task, prompt }) {
      if (typeof prompt !== 'string' || !prompt.trim()) return no('blank prompt');
      if (all().some((i) => i.task === task && (i.status === 'waiting' || i.status === 'taken')))
        return no('task busy');
      const id = String(++lastId);
      items.set(id, {
        id, task, prompt,
        status: 'waiting', worker: null, messages: [],
        addedAt: now(), keys: new Map(),
      });
      return ok({ id });
    },

    poll() {
      return paused ? [] : all().filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (paused) return no('paused');
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting') return no(item.status);
      item.status = 'taken';
      item.worker = worker;
      return ok({ item: view(item) });
    },

    report(id, worker, { text, outcome, key }) {
      const item = find(id);
      if (!item) return no('not found');
      // Only a taken or finished item has a worker.
      if (item.worker === null) return no(item.status);
      if (item.worker !== worker) return no('not your item');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') return no('bad outcome');

      const body = text?.trim() ? text : '';
      if (!body && !outcome) return no('empty report');

      if (key !== undefined) {
        const content = JSON.stringify([body, outcome]);
        if (item.keys.has(key)) return item.keys.get(key) === content ? ok() : no('key reused');
        item.keys.set(key, content);
      }

      if (body) item.messages.push({ text: body, at: now() });
      if (outcome && item.status === 'taken') item.status = outcome;
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting') return no(item.status);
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
