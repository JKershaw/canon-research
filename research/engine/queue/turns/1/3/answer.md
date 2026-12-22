```js
const TTL = 24 * 60 * 60 * 1000; // idle time before an unfinished item expires

export function createQueue({ now }) {
  const items = new Map();
  let paused = false;
  let lastId = 0;

  const ok = (extra) => ({ ok: true, ...extra });
  const no = (reason) => ({ ok: false, reason });
  const isName = (s) => typeof s === 'string' && s.length > 0;
  const isOpen = (item) => item.status === 'waiting' || item.status === 'taken';

  // Expiry is applied on access, so no timers are needed.
  function find(id) {
    const item = items.get(id);
    if (item && isOpen(item) && now() - item.activeAt >= TTL) item.status = 'expired';
    return item;
  }

  // Callers get copies, so they can't change the queue from outside.
  const view = ({ id, task, prompt, status, worker, messages }) =>
    ({ id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) });

  return {
    add({ task, prompt }) {
      if (typeof task !== 'string') return no('task must be a string');
      if (!isName(prompt)) return no('prompt must be a non-empty string');
      const id = String(++lastId);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null, messages: [],
        activeAt: now(), keys: new Set(),
      });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...items.keys()].map(find).filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (!isName(worker)) return no('worker must be a non-empty string');
      const item = find(id);
      if (!item) return no('not found');
      // A repeat take by the holder succeeds, in case the first reply was lost.
      if (item.status === 'taken' && item.worker === worker) return ok({ item: view(item) });
      if (item.status !== 'waiting') return no(`item is ${item.status}`);
      if (paused) return no('queue is paused');
      Object.assign(item, { status: 'taken', worker, activeAt: now() });
      return ok({ item: view(item) });
    },

    report(id, worker, { text, outcome, key }) {
      const item = find(id);
      if (!item) return no('not found');
      if (!isName(worker) || item.worker !== worker) return no('not taken by this worker');
      if (typeof text !== 'string') return no('text must be a string');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('unknown outcome');
      if (key !== undefined && typeof key !== 'string') return no('key must be a string');
      // Checked before status, so retrying a final report still succeeds.
      if (item.keys.has(key)) return ok();
      if (item.status !== 'taken') return no(`item is ${item.status}`);
      const at = now();
      item.messages.push({ text, at });
      item.activeAt = at;
      if (key !== undefined) item.keys.add(key);
      if (outcome) item.status = outcome;
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return no('not found');
      if (item.status === 'cancelled') return ok();
      if (!isOpen(item)) return no(`item is ${item.status}`);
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
```

I haven't run this code, since I have no way to execute it here.

These are the choices I made where the definition was open:

- **Expiry:** a waiting or taken item expires after 24 hours with no activity. Adding, taking and reporting count as activity. An expired item is not requeued, because running a coding prompt twice could do harm.
- **Pause:** it stops work being handed out, so `poll` returns `[]` and new takes are refused. Workers can still report, and the expiry clock keeps running.
- **Reports:** only the worker holding the item can report. A report without an `outcome` is a progress note. Reports on cancelled or expired items are refused and not recorded, and the reason tells the worker the item's status.
- **Retries:** repeating a `key` on the same item succeeds without adding a second message. A repeated `take` by the same worker also succeeds.
- **Cancel:** it works on waiting or taken items. Cancelling twice is fine, but finished or expired items can't be cancelled.
- **Storage:** items are never removed, so memory grows for as long as the queue lives.