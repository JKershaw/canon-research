```js
const TTL_MS = 24 * 60 * 60 * 1000;

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in the order added
  const openTasks = new Map(); // task -> id of its latest waiting or taken item
  let lastId = 0;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= TTL_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record && refresh(record);
  }

  // Callers get copies, so they cannot change the queue's state.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  function hasOpenItem(task) {
    const record = find(openTasks.get(task));
    return record?.status === 'waiting' || record?.status === 'taken';
  }

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank task');
      if (isBlank(prompt)) return refuse('blank prompt');
      if (hasOpenItem(task)) return refuse('task already queued');

      const id = String(++lastId);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        reportKeys: new Map(), // [worker, key] -> content first sent with it
      });
      openTasks.set(task, id);
      return ok({ id });
    },

    // The items that can be taken right now, oldest first.
    poll() {
      if (paused) return [];
      return [...items.values()]
        .map(refresh)
        .filter((record) => record.status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      const record = find(id);
      if (!record) return refuse('not found');
      if (isBlank(worker)) return refuse('blank worker');
      if (paused) return refuse('paused');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, report) {
      const { text, outcome, key } = report ?? {};
      const record = find(id);
      if (!record) return refuse('not found');
      if (text !== undefined && typeof text !== 'string') return refuse('invalid text');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (key !== undefined && typeof key !== 'string') return refuse('invalid key');

      const message = isBlank(text) ? null : text;
      const content = JSON.stringify([message, outcome ?? null]);
      const scopedKey = key === undefined ? null : JSON.stringify([worker, key]);

      // Checked before ownership, so a retry of an accepted report still
      // succeeds after the item has been handed back.
      if (scopedKey !== null && record.reportKeys.has(scopedKey)) {
        return record.reportKeys.get(scopedKey) === content
          ? ok()
          : refuse('key reused with different content');
      }

      // Only taken and finished items have a worker.
      if (record.worker === null || record.worker !== worker) return refuse('not your item');
      if (message === null && outcome === undefined) return refuse('empty report');

      if (message !== null) record.messages.push({ text: message, at: now() });
      if (outcome !== undefined && record.status === 'taken') record.status = outcome;
      if (scopedKey !== null) record.reportKeys.set(scopedKey, content);
      return ok();
    },

    release(id, worker) {
      const record = find(id);
      if (!record) return refuse('not found');
      if (record.status !== 'taken') return refuse(`item is ${record.status}`);
      if (record.worker !== worker) return refuse('not your item');

      // The 24 hours still count from when the item was added.
      record.status = 'waiting';
      record.worker = null;
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('not found');
      // Neither of these can ever be taken, so there is nothing left to do.
      if (record.status === 'cancelled' || record.status === 'expired') return ok();
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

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
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this code, as I have no way to execute it here.

These are the choices I made where the definition was open or silent:

| Situation | Behaviour |
|---|---|
| **Pause** (its effect isn't defined) | `poll()` returns `[]` and `take` is refused. Adding, reporting, releasing and cancelling still work, and waiting items keep ageing. |
| **`poll()`** | Returns only waiting items, oldest first. |
| **Released item** | Keeps its original 24-hour deadline and its messages. If the deadline has passed, it is immediately expired. |
| **Report without text** | Accepted if it has an outcome, and no message is added. With neither, it is refused. Blank text counts as no text. |
| **Repeated key, same content** | Returns `ok` and changes nothing. |
| **Repeated key, different content** | Refused, so new information isn't silently dropped. |
| **Key scope** | Per item and per worker, so two workers can't collide. |
| **Cancelling an expired or cancelled item** | Returns `ok`. The status stays as it was. |
| **Later outcome on a finished item** | The report is accepted and any text is recorded, but the status doesn't change. |
| **Blank `task` or `worker`** | Refused, like a blank prompt. |