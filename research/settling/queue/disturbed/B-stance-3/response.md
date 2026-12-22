```js
const LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = ['done', 'failed'];

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map();  // id -> record, in the order added
  const byTask = new Map(); // task -> the latest record for that task
  let lastId = 0;
  let paused = false;

  // Expiry is applied when a record is looked at. Once expired, it stays expired.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= LIFETIME_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers only ever get copies, so they cannot change the queue by editing them.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank task');
      if (isBlank(prompt)) return refuse('blank prompt');

      const previous = byTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).status)) {
        return refuse('task already queued');
      }

      const id = String(++lastId);
      const record = {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        reportKeys: new Map(), // [worker, key] -> content first sent with it
      };
      items.set(id, record);
      byTask.set(task, record);
      return ok({ id });
    },

    // The items that can be taken right now, oldest first.
    poll() {
      if (paused) return [];
      return [...items.values()]
        .filter((record) => refresh(record).status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('blank worker');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, details) {
      if (isBlank(worker)) return refuse('blank worker');
      const record = find(id);
      if (!record) return refuse('unknown item');

      const { text, outcome, key } = details ?? {};
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      if (outcome != null && !OUTCOMES.includes(outcome)) return refuse('unknown outcome');

      const message = isBlank(text) ? null : text;
      if (message === null && outcome == null) return refuse('empty report');

      // A retry of an accepted report succeeds without being recorded again,
      // even if the worker has since handed the item back.
      const reportKey = key ? JSON.stringify([worker, key]) : null;
      const content = JSON.stringify([message, outcome ?? null]);
      if (reportKey && record.reportKeys.has(reportKey)) {
        return record.reportKeys.get(reportKey) === content
          ? ok()
          : refuse('key already used');
      }

      // Only taken and finished items have a worker.
      if (record.worker !== worker) return refuse('not your item');

      if (message !== null) record.messages.push({ text: message, at: now() });
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (reportKey) record.reportKeys.set(reportKey, content);
      return ok();
    },

    release(id, worker) {
      if (isBlank(worker)) return refuse('blank worker');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker !== worker) return refuse('not your item');
      if (record.status !== 'taken') return refuse(`item is ${record.status}`);

      record.status = 'waiting';
      record.worker = null;
      refresh(record); // it may already be more than 24 hours old
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status === 'cancelled') return ok();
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

I haven't run this code.

**Choices for the points you left open**

- **Reports without text:** an outcome on its own is accepted and adds no message. A report with neither text nor outcome is refused, and blank text counts as no text.
- **Reused keys:** keys are scoped to one item and one worker, so workers can't collide with each other. An identical retry returns `ok` and records nothing. The same key with different content is refused, so a new message isn't silently lost.
- **Cancelling an expired item:** it's refused and stays `expired`, which keeps the record of what happened. Cancelling an already cancelled item returns `ok`, so retries are harmless.

**Other behaviour to know about**

- **Pause:** it only stops work being handed out. `poll()` returns `[]` and `take` is refused, but adding, reporting, releasing and cancelling still work. The 24-hour clock keeps running.
- **Release:** the 24 hours count from when the item was added, so releasing an old item expires it at once.
- **Stuck items:** as your rules require, an item held by a silent worker never expires, and it blocks its task. Only that worker's name can release it. If a worker dies, you would have to call `release` using its name, which `get(id)` shows.
- **Identity:** `worker` is whatever the caller says it is. With workers you don't control, whatever exposes this queue should set the name from an authenticated identity.
- **Attribution:** messages from successive workers share one list, and the `{ text, at }` shape doesn't say who wrote each one. To keep a record per worker, I would add a `worker` field to each message.