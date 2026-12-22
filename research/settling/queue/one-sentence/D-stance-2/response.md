```js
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
```

The module is above, not run here. Where the spec left things open, I chose:

- **Expiry:** a taken item becomes `"expired"` once its worker has gone 10 minutes without reporting; each report renews that. The window is an optional `lease` option on `createQueue`. Expired items are not handed out again, since re-running a coding prompt that may have half-finished seemed worse than surfacing it.
- **Pausing:** while paused, `poll()` returns `[]` and `take` refuses with `"paused"`. Adding, reporting and cancelling still work, so workers already running can finish.
- **Report `key`:** a repeat report from the same worker with a key already seen returns `{ ok: true }` without recording anything again. This holds even after the item has finished, so a retried final report is safe.
- **Refusal reasons:** when an item is in the wrong state, the reason is its current status (e.g. `"cancelled"`, `"expired"`, `"taken"`), so a worker learns why and can stop. Other reasons are `"not found"`, `"wrong worker"`, `"paused"` and the `"bad ..."` input checks.
- **Cancel:** works on waiting or taken items only.
- **Reports without text:** allowed; a report with neither text nor outcome just renews the lease.
- **Returned items:** copies, so callers cannot alter the queue's state.