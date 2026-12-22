import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map();    // id -> record, kept for the life of the queue
  const waiting = new Set();  // ids in the order added, so poll() skips history
  const openByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  // Every status change goes through here so the indexes cannot drift.
  function setStatus(item, status) {
    item.status = status;
    if (status !== 'waiting') waiting.delete(item.id);
    if (status !== 'waiting' && status !== 'taken') openByTask.delete(item.task);
  }

  // Expiry is applied on access, with no timers. Once seen as expired an item
  // stays expired, even if the clock later steps backwards.
  function find(id) {
    const item = items.get(id);
    if (item?.status === 'waiting' && now() - item.addedAt >= TTL_MS) {
      setStatus(item, 'expired');
    }
    return item;
  }

  // Callers get copies, so they cannot change queue state by mutating them.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id, task, prompt, status, worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add({ task, prompt } = {}) {
      if (isBlank(task)) return refuse('blank task');
      if (isBlank(prompt)) return refuse('blank prompt');

      const openId = openByTask.get(task);
      if (openId !== undefined) {
        find(openId); // may expire it and free the task
        if (openByTask.has(task)) return refuse('task already queued');
      }

      // Random ids: a worker holding an id from before a restart must not
      // be able to hit a different item afterwards.
      const id = randomUUID();
      items.set(id, {
        id, task, prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Map(), // report key -> fingerprint of its content
      });
      waiting.add(id);
      openByTask.set(task, id);
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      const result = [];
      for (const id of waiting) {
        const item = find(id);
        if (item.status === 'waiting') result.push(view(item));
      }
      return result;
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('blank worker');
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse(item.status);
      if (paused) return refuse('paused');

      item.worker = worker;
      setStatus(item, 'taken');
      return ok({ item: view(item) });
    },

    report(id, worker, body) {
      const { text, outcome, key } = body ?? {};
      const item = find(id);
      if (!item) return refuse('not found');
      // Only taken and finished items have a worker.
      if (item.worker === null || item.worker !== worker) return refuse('not your item');

      if (text != null && typeof text !== 'string') return refuse('invalid text');
      if (key != null && typeof key !== 'string') return refuse('invalid key');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse('empty report');

      if (key != null) {
        const fingerprint = JSON.stringify([hasText ? text : null, outcome ?? null]);
        const seen = item.keys.get(key);
        if (seen === fingerprint) return ok(); // a retry: already applied
        if (seen !== undefined) return refuse('key reused');
        item.keys.set(key, fingerprint);
      }

      if (hasText) item.messages.push({ text, at: now() });
      if (outcome != null && item.status === 'taken') setStatus(item, outcome);
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status === 'cancelled') return ok(); // safe to retry
      if (item.status !== 'waiting') return refuse(item.status);

      setStatus(item, 'cancelled');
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
