import { randomUUID } from 'node:crypto';

const HOUR = 60 * 60 * 1000;

const DEFAULTS = {
  waitingTtlMs: 24 * HOUR, // an untaken prompt goes stale after this long
  leaseMs: HOUR,           // a taken item expires after this much silence
  maxOpen: 1000,           // waiting + taken, to stop runaway producers
  maxTaskLength: 500,
  maxPromptLength: 100_000,
  maxTextLength: 100_000,
  maxNameLength: 200,      // worker names and report keys
  maxMessages: 1000,       // per item
};

const ok = (extra) => ({ ok: true, ...extra });
const no = (reason, extra) => ({ ok: false, reason, ...extra });

const isText = (value, max) => typeof value === 'string' && value.length <= max;
const isName = (value, max) => isText(value, max) && value.trim() !== '';

export function createQueue({ now, ...options } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');
  const limits = { ...DEFAULTS, ...options };

  const items = new Map();  // id -> record; finished records are kept as history
  const open = new Set();   // records that are waiting or taken, oldest first
  let paused = false;

  // Expiry is applied lazily, before any operation looks at an item.
  function sweep() {
    const time = now();
    for (const record of open) {
      if (time >= record.deadline) close(record, 'expired');
    }
    return time;
  }

  function close(record, status) {
    record.status = status;
    open.delete(record);
  }

  // Callers only ever get copies, so they cannot edit the queue's state.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  function add({ task, prompt } = {}) {
    const time = sweep();
    if (!isName(task, limits.maxTaskLength)) return no('invalid task');
    if (!isName(prompt, limits.maxPromptLength)) return no('invalid prompt');
    if (open.size >= limits.maxOpen) return no('queue full');

    const record = {
      id: randomUUID(), // unique across restarts, so an old id can't hit new work
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Map(),
      deadline: time + limits.waitingTtlMs,
    };
    items.set(record.id, record);
    open.add(record);
    return ok({ id: record.id });
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...open].filter((r) => r.status === 'waiting').map(view);
  }

  function take(id, worker) {
    const time = sweep();
    if (!isName(worker, limits.maxNameLength)) return no('invalid worker');
    const record = items.get(id);
    if (!record) return no('not found');
    if (paused) return no('paused');

    // The holder may ask again (its first response may have been lost).
    // This does not renew the lease.
    if (record.status === 'taken' && record.worker === worker) {
      return ok({ item: view(record) });
    }
    if (record.status === 'taken') return no('already taken');
    if (record.status !== 'waiting') return no(record.status);

    record.status = 'taken';
    record.worker = worker;
    record.deadline = time + limits.leaseMs;
    return ok({ item: view(record) });
  }

  function report(id, worker, details) {
    const time = sweep();
    const record = items.get(id);
    if (!record) return no('not found');
    if (!isName(worker, limits.maxNameLength)) return no('invalid worker');
    if (record.worker !== worker) return no('not yours');

    const { text = '', outcome, key } = details ?? {};
    if (!isText(text, limits.maxTextLength)) return no('invalid text');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return no('invalid outcome');
    }
    if (key !== undefined && !isName(key, limits.maxNameLength)) return no('invalid key');
    if (text === '' && outcome === undefined) return no('empty report');

    // A retried report gets its original answer and changes nothing.
    const signature = JSON.stringify([text, outcome ?? null]);
    const seen = key === undefined ? undefined : record.keys.get(key);
    if (seen) {
      return seen.signature === signature ? { ...seen.result } : no('key reused');
    }

    const remember = (result) => {
      if (key !== undefined) record.keys.set(key, { signature, result });
      return { ...result };
    };
    const full = record.messages.length >= limits.maxMessages;
    const append = () => {
      if (text !== '') record.messages.push({ text, at: time });
    };

    if (record.status === 'done' || record.status === 'failed') return no(record.status);

    // Cancelled or expired: the worker is told to stop, but what it says it
    // already did is still worth keeping. The status does not change.
    if (record.status !== 'taken') {
      if (text === '' || full) return no(record.status);
      append();
      return remember(no(record.status, { recorded: true }));
    }

    record.deadline = time + limits.leaseMs;
    // A final report is always accepted, even when the message list is full.
    if (full && outcome === undefined) return no('too many messages');
    append();
    if (outcome !== undefined) close(record, outcome);
    return remember(ok());
  }

  function cancel(id) {
    sweep();
    const record = items.get(id);
    if (!record) return no('not found');
    if (record.status === 'cancelled') return ok();
    if (!open.has(record)) return no(record.status);
    close(record, 'cancelled');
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
    sweep();
    const record = items.get(id);
    return record ? view(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
