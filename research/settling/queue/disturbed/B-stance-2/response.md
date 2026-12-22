```js
const TTL = 24 * 60 * 60 * 1000;
const OK = Object.freeze({ ok: true });
const no = (reason) => ({ ok: false, reason });
const blank = (s) => typeof s !== 'string' || s.trim() === '';

export function createQueue({ now }) {
  const items = new Map();
  let paused = false;

  // Expiry is applied on access, so no timers are needed.
  function find(id) {
    const item = items.get(id);
    if (item?.status === 'waiting' && now() - item.addedAt >= TTL) item.status = 'expired';
    return item;
  }

  const view = ({ id, task, prompt, status, worker, messages }) =>
    ({ id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) });

  const all = () => [...items.keys()].map(find);

  // The item, but only if this worker is the one on record.
  function owned(id, worker) {
    const item = find(id);
    if (!item) return no('not found');
    if (item.worker === null || item.worker !== worker) return no('not your item');
    return { ok: true, item };
  }

  return {
    add({ task, prompt }) {
      if (blank(task)) return no('blank task');
      if (blank(prompt)) return no('blank prompt');
      if (all().some((i) => i.task === task && ['waiting', 'taken'].includes(i.status))) {
        return no('task already queued');
      }
      const id = String(items.size + 1);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null, messages: [],
        addedAt: now(), keys: new Map(),
      });
      return { ok: true, id };
    },

    // Takeable items, oldest first.
    poll() {
      return paused ? [] : all().filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (blank(worker)) return no('blank worker');
      if (paused) return no('paused');
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting') return no(item.status);
      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const found = owned(id, worker);
      if (!found.ok) return found;
      const { item } = found;

      if (text !== undefined && typeof text !== 'string') return no('bad text');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('bad outcome');
      if (blank(text) && outcome === undefined) return no('empty report');

      // A retry with the same key is a no-op. Keys are scoped to item and worker.
      if (key !== undefined) {
        const slot = JSON.stringify([worker, key]);
        const content = JSON.stringify([text, outcome]);
        if (item.keys.has(slot)) {
          return item.keys.get(slot) === content ? OK : no('key reused');
        }
        item.keys.set(slot, content);
      }

      if (!blank(text)) item.messages.push({ text, at: now() });
      if (outcome && item.status === 'taken') item.status = outcome;
      return OK;
    },

    release(id, worker) {
      const found = owned(id, worker);
      if (!found.ok) return found;
      const { item } = found;
      if (item.status !== 'taken') return no(item.status);
      item.status = 'waiting';
      item.worker = null;
      return OK;
    },

    cancel(id) {
      const item = find(id);
      if (!item) return no('not found');
      if (item.status !== 'waiting') return no(item.status);
      item.status = 'cancelled';
      return OK;
    },

    pause() {
      paused = true;
      return OK;
    },

    resume() {
      paused = false;
      return OK;
    },

    get(id) {
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```

I haven't run this code, since I have no way to execute it here.

**Choices where the definition was open:**
- **Reports without text:** an outcome alone is accepted and adds no message. A report with neither an outcome nor non-blank text is refused.
- **Reused keys:** the same content returns `ok` and changes nothing. Different content is refused with `key reused`. Keys are scoped to one worker on one item.
- **Cancelling an expired item:** refused with `expired`. Only waiting items can be cancelled.
- **Pause:** `poll()` returns nothing and `take` is refused. Adding and reporting still work, and items keep ageing toward expiry.
- **Release:** the 24 hours still count from when the item was added, so an item handed back after that is expired straight away.
- **Blank input:** blank `task` and `worker` strings are refused, as blank prompts are.