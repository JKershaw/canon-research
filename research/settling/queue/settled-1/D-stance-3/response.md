```js
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;

const ok = (extra) => ({ ok: true, ...extra });
const no = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== 'string' || s.trim() === '';

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue needs { now } to be a function returning milliseconds');
  }

  const items = new Map(); // id -> internal record, kept for good as the record of work
  const waiting = new Set(); // ids still waiting, oldest first
  const activeByTask = new Map(); // task -> id of its one waiting or taken item
  let paused = false;

  function release(item) {
    waiting.delete(item.id);
    if (activeByTask.get(item.task) === item.id) activeByTask.delete(item.task);
  }

  // Look an item up, applying expiry first so every caller sees the same truth.
  function find(id) {
    const item = items.get(id);
    if (!item) return null;
    if (item.status === 'waiting' && now() - item.addedAt >= TTL_MS) {
      item.status = 'expired';
      release(item);
    }
    return item;
  }

  // Callers only ever get copies; nothing they do to one changes the queue.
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

  function add(input) {
    const { task, prompt } = input ?? {};
    if (isBlank(task)) return no('blank task');
    if (isBlank(prompt)) return no('blank prompt');

    const activeId = activeByTask.get(task);
    if (activeId !== undefined) {
      const active = find(activeId); // may expire it and free the task
      if (active && (active.status === 'waiting' || active.status === 'taken')) {
        return no('task already queued');
      }
    }

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Map(), // report key -> { text, outcome } it was first used with
    });
    waiting.add(id);
    activeByTask.set(task, id);
    return ok({ id });
  }

  function poll() {
    if (paused) return [];
    const out = [];
    for (const id of [...waiting]) {
      const item = find(id);
      if (item && item.status === 'waiting') out.push(view(item));
    }
    return out;
  }

  function take(id, worker) {
    if (isBlank(worker)) return no('invalid worker');
    const item = find(id);
    if (!item) return no('not found');
    if (item.status === 'taken') return no('already taken');
    if (item.status !== 'waiting') return no(item.status); // expired, cancelled, done, failed
    if (paused) return no('paused');

    item.status = 'taken';
    item.worker = worker;
    waiting.delete(id);
    return ok({ item: view(item) });
  }

  function report(id, worker, body) {
    const item = find(id);
    if (!item) return no('not found');
    if (item.status === 'waiting') return no('not taken');
    if (item.status === 'cancelled' || item.status === 'expired') return no(item.status);
    if (item.worker !== worker) return no('not your item');

    const { text, outcome, key } = body ?? {};
    if (text != null && typeof text !== 'string') return no('invalid text');
    if (outcome != null && outcome !== 'done' && outcome !== 'failed') return no('invalid outcome');
    if (key != null && (typeof key !== 'string' || key === '')) return no('invalid key');

    const hasText = !isBlank(text);
    if (!hasText && outcome == null) return no('empty report');

    if (key != null) {
      const content = { text: hasText ? text : null, outcome: outcome ?? null };
      const seen = item.keys.get(key);
      if (seen) {
        // A replay of the same report is acknowledged without recording it twice.
        return seen.text === content.text && seen.outcome === content.outcome
          ? ok()
          : no('key reused');
      }
      item.keys.set(key, content);
    }

    if (hasText) item.messages.push({ text, at: now() });
    if (outcome != null && item.status === 'taken') {
      // Only the first outcome is applied; later ones are ignored.
      item.status = outcome;
      release(item);
    }
    return ok();
  }

  function cancel(id) {
    const item = find(id);
    if (!item) return no('not found');
    if (item.status === 'cancelled') return ok(); // already what was asked for
    if (item.status === 'taken') return no('already taken');
    if (item.status !== 'waiting') return no(item.status); // expired, done, failed
    item.status = 'cancelled';
    release(item);
    return ok();
  }

  function pause() {
    paused = true;
    return ok();
  }

  function resume() {
    paused = false;
    return ok();
  }

  function get(id) {
    const item = find(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

The module is above; I have not run it, since this environment has no way to execute code. These are the choices I made where the definition left things open or silent:

- **Reports without text:** a report with an outcome but no text changes the status and adds no message. A report with neither text nor outcome is refused as `empty report`. Whitespace-only text counts as no text.
- **Key used again:** the same key with the same text and outcome returns `{ ok: true }` without recording anything twice, so a worker can safely retry. The same key with different content is refused as `key reused`. Keys are scoped to the item.
- **Cancelling an expired item:** refused with reason `expired`, and the status stays `expired` so the record shows what actually happened. Cancelling an already cancelled item returns `{ ok: true }`.
- **Pause:** while paused, `poll()` returns an empty array and `take` is refused as `paused`. `add`, `report`, `cancel` and `get` still work, so workers holding items can finish. The 24-hour clock keeps running during a pause, so a long pause can expire waiting items.
- **Poll:** returns only items that can be taken, oldest first. Expired items are reachable through `get`.
- **Reporting:** only the worker holding the item can report on it. A later outcome on a finished item is ignored without a refusal; the worker gets `{ ok: true }` and must call `get` to see which outcome stood.
- **Blank task:** refused, like a blank prompt.
- **Copies:** every item returned is a copy, so a worker cannot alter the queue by mutating what it was handed.
- **Ids:** random UUIDs, so a worker cannot guess the id of an item it has not seen.