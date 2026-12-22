```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record; the full history
  const active = new Map(); // task -> waiting or taken record, in the order added
  let paused = false;

  // Expiry is applied when a record is next looked at, and is then permanent,
  // so a clock stepping backwards cannot revive an item whose task was reused.
  function settle(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= TTL_MS) {
      close(record, 'expired');
    }
    return record;
  }

  function close(record, status) {
    record.status = status;
    active.delete(record.task);
  }

  function lookup(id) {
    const record = items.get(id);
    return record && settle(record);
  }

  // Callers get copies, so nothing they change can alter the queue.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank_task');
      if (isBlank(prompt)) return refuse('blank_prompt');

      const current = active.get(task);
      if (current && settle(current).status !== 'expired') return refuse('task_busy');

      const record = {
        id: randomUUID(), // unique across restarts, so a stale worker cannot hit a new item
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        reports: new Map(), // (worker, key) -> content first accepted under it
      };
      items.set(record.id, record);
      active.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      return [...active.values()]
        .filter((record) => settle(record).status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('blank_worker');
      const record = lookup(id);
      if (!record) return refuse('unknown_item');
      if (paused) return refuse('paused');
      if (record.status !== 'waiting') return refuse(record.status);

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, body) {
      const record = lookup(id);
      if (!record) return refuse('unknown_item');
      if (isBlank(worker)) return refuse('blank_worker');

      const { text, outcome, key } = body ?? {};
      if (text != null && typeof text !== 'string') return refuse('bad_text');
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse('bad_outcome');
      if (key != null && isBlank(key)) return refuse('bad_key');

      const content = {
        text: isBlank(text) ? null : text,
        outcome: outcome ?? null,
      };
      if (content.text === null && content.outcome === null) return refuse('empty_report');

      // Checked before ownership: a retry of an accepted report still succeeds
      // after the worker has released the item.
      const dedupeKey = key == null ? null : JSON.stringify([worker, key]);
      const earlier = dedupeKey && record.reports.get(dedupeKey);
      if (earlier) {
        const same = earlier.text === content.text && earlier.outcome === content.outcome;
        return same ? ok() : refuse('key_reused');
      }

      if (record.worker !== worker) return refuse('not_holder');

      if (content.text !== null) record.messages.push({ text: content.text, at: now() });
      if (content.outcome !== null && record.status === 'taken') close(record, content.outcome);
      if (dedupeKey) record.reports.set(dedupeKey, content);
      return ok();
    },

    release(id, worker) {
      const record = lookup(id);
      if (!record) return refuse('unknown_item');
      if (record.worker === null || record.worker !== worker) return refuse('not_holder');
      if (record.status !== 'taken') return refuse(record.status);

      record.status = 'waiting';
      record.worker = null;
      settle(record); // the 24 hours run from when it was added
      return ok();
    },

    cancel(id) {
      const record = lookup(id);
      if (!record) return refuse('unknown_item');
      if (record.status === 'cancelled') return ok(); // safe to retry
      if (record.status !== 'waiting') return refuse(record.status);

      close(record, 'cancelled');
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
      const record = lookup(id);
      return record ? view(record) : null;
    },
  };
}
```

I haven't run this code.

**Choices where the definition was open**

| Case | Behaviour |
|---|---|
| Report with no text | Valid if it has an outcome, and adds no message. With neither, it is refused as `empty_report`. Blank text counts as no text. |
| Key reused with different content | Refused as `key_reused`, so a client bug shows up instead of silently losing a report. An identical retry returns `ok` and records nothing new. Keys are scoped to one item and one worker. |
| Cancelling an expired item | Refused as `expired`, so the history shows what really happened. Cancelling twice returns `ok`. |
| Pause | `poll` returns nothing and `take` is refused. Everything else works, and the 24-hour clock keeps running. |
| Release after 24 hours | The release succeeds, but the item is immediately `expired`, because its age counts from `add`. |

**What could wake you at night**

- **A dead worker blocks its task indefinitely.** Taken items never expire, only the holder can release them, and they can't be cancelled. That follows your rules, but I'd want an operator-only force-release, logged, before relying on this in production.
- **A restart loses everything**, including which workers hold what.
- **Memory grows without limit**, because history is never evicted. `poll` only scans active items, so it doesn't slow down as history grows.
- **Worker names are trusted.** Anyone who knows a holder's name can report or release as them, so authentication has to happen in the layer above.