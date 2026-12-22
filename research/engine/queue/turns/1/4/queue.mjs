import { randomUUID } from 'node:crypto';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const ok = (extra) => ({ ok: true, ...extra });
const no = (reason) => ({ ok: false, reason });

const isFilled = (value) => typeof value === 'string' && value.trim() !== '';
const isShort = (value) => isFilled(value) && value.length <= 200;

export function createQueue({
  now,
  waitMs = 7 * DAY,        // how long an untaken prompt stays on offer
  leaseMs = 30 * MINUTE,   // how long a worker may stay silent
  maxText = 100_000,       // characters in one report
  maxMessages = 1_000,     // progress reports kept per item
}) {
  const items = new Map(); // insertion order is queue order
  let paused = false;

  // Expiry is applied whenever an item is looked at, so no timers are needed.
  function refresh(item, at) {
    const live = item.status === 'waiting' || item.status === 'taken';
    if (live && at >= item.deadline) item.status = 'expired';
    return item;
  }

  function find(id, at) {
    const item = items.get(id);
    return item && refresh(item, at);
  }

  // Callers get copies, never the stored record.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return no('bad task');
      if (!isFilled(prompt)) return no('bad prompt');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        deadline: now() + waitMs,
        replies: new Map(), // report key -> what was sent and what we answered
      });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      const at = now();
      return [...items.values()]
        .filter((item) => refresh(item, at).status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (!isShort(worker)) return no('bad worker');
      const at = now();
      const item = find(id, at);
      if (!item) return no('unknown id');

      // Repeating a take is safe, in case the first answer was lost.
      const alreadyHeld = item.status === 'taken' && item.worker === worker;
      if (!alreadyHeld) {
        if (paused) return no('paused');
        if (item.status !== 'waiting') return no(item.status);
        item.status = 'taken';
        item.worker = worker;
      }
      item.deadline = at + leaseMs;
      return ok({ item: view(item) });
    },

    report(id, worker, body) {
      const { text, outcome, key } = body ?? {};
      if (!isShort(worker)) return no('bad worker');
      if (typeof text !== 'string') return no('bad text');
      if (text.length > maxText) return no('text too long');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('bad outcome');
      if (key !== undefined && !isShort(key)) return no('bad key');

      const at = now();
      const item = find(id, at);
      if (!item) return no('unknown id');
      if (item.worker !== worker) return no('not yours');

      // A retry gets the original answer and records nothing new.
      const sent = JSON.stringify([text, outcome ?? null]);
      const earlier = item.replies.get(key);
      if (earlier) {
        return earlier.sent === sent ? { ...earlier.reply } : no('key reused');
      }

      if (item.status === 'done' || item.status === 'failed') return no(item.status);

      const cancelled = item.status === 'cancelled';
      // A full log must not stop a worker from delivering its final result.
      const final = outcome !== undefined && !cancelled;
      if (item.messages.length >= maxMessages && !final) return no('too many messages');

      item.messages.push({ text, at });

      let reply;
      if (cancelled) {
        // Keep the account of what happened, but tell the worker to stop.
        reply = no('cancelled');
      } else {
        // This also revives an expired item: nobody else can have taken it.
        item.status = outcome ?? 'taken';
        item.deadline = at + leaseMs;
        reply = ok();
      }
      if (key !== undefined) item.replies.set(key, { sent, reply });
      return { ...reply };
    },

    cancel(id) {
      const item = find(id, now());
      if (!item) return no('unknown id');
      if (item.status === 'done' || item.status === 'failed') return no(item.status);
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
      const item = find(id, now());
      return item ? view(item) : null;
    },
  };
}
