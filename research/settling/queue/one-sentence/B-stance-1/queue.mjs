import { randomUUID } from 'node:crypto';

const MINUTE = 60_000;

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({
  now,
  waitingTtlMs = 24 * 60 * MINUTE,
  leaseMs = 30 * MINUTE,
  maxWaiting = 10_000,
  maxTextLength = 100_000,
  maxMessages = 1_000,
}) {
  const records = new Map();
  // Ids of waiting items, oldest first, so polling never scans finished history.
  const waiting = new Set();
  let pausedAt = null;

  // Expiry is applied lazily, whenever a record is looked at. No timers.
  function refresh(record, at) {
    const { status } = record.item;
    const ticking = status === 'taken' || (status === 'waiting' && pausedAt === null);
    if (ticking && at >= record.deadline) {
      record.item.status = 'expired';
      waiting.delete(record.item.id);
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record && refresh(record, now());
  }

  function sweepWaiting() {
    const at = now();
    for (const id of waiting) refresh(records.get(id), at);
  }

  // Callers get copies, so they cannot change the queue's state by accident.
  function snapshot({ item }) {
    return { ...item, messages: item.messages.map((message) => ({ ...message })) };
  }

  function add({ task, prompt } = {}) {
    if (!isName(task)) return refuse('bad_task');
    if (!isName(prompt)) return refuse('bad_prompt');
    if (task.length > maxTextLength) return refuse('task_too_long');
    if (prompt.length > maxTextLength) return refuse('prompt_too_long');

    sweepWaiting();
    if (waiting.size >= maxWaiting) return refuse('queue_full');

    const id = randomUUID(); // Stays unique across restarts.
    const at = now();
    records.set(id, {
      item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
      addedAt: at,
      deadline: at + waitingTtlMs,
      reports: new Map(), // idempotency key -> what was reported
    });
    waiting.add(id);
    return ok({ id });
  }

  function poll() {
    if (pausedAt !== null) return [];
    sweepWaiting();
    return Array.from(waiting, (id) => snapshot(records.get(id)));
  }

  function take(id, worker) {
    if (!isName(worker)) return refuse('bad_worker');
    const record = find(id);
    if (!record) return refuse('not_found');
    const { item } = record;

    // A retry from the current holder, whose first response may have been lost.
    if (item.status === 'taken' && item.worker === worker) {
      record.deadline = now() + leaseMs;
      return ok({ item: snapshot(record) });
    }
    if (item.status !== 'waiting') return refuse(`already_${item.status}`);
    if (pausedAt !== null) return refuse('paused');

    item.status = 'taken';
    item.worker = worker;
    record.deadline = now() + leaseMs;
    waiting.delete(id);
    return ok({ item: snapshot(record) });
  }

  function report(id, worker, details) {
    if (!isName(worker)) return refuse('bad_worker');
    const text = details?.text ?? '';
    const outcome = details?.outcome ?? null;
    const key = details?.key ?? null;
    if (typeof text !== 'string') return refuse('bad_text');
    if (text.length > maxTextLength) return refuse('text_too_long');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('bad_outcome');
    }
    if (key !== null && typeof key !== 'string') return refuse('bad_key');
    if (key !== null && key.length > maxTextLength) return refuse('key_too_long');

    const record = find(id);
    if (!record) return refuse('not_found');
    const { item, reports } = record;
    if (item.worker !== worker) return refuse('not_holder');

    // Checked before status, so a retried final report still succeeds.
    const earlier = key === null ? undefined : reports.get(key);
    if (earlier) {
      return earlier.text === text && earlier.outcome === outcome
        ? ok()
        : refuse('key_reused');
    }

    if (item.status === 'cancelled') return refuse('cancelled');
    if (item.status === 'done' || item.status === 'failed') {
      return refuse('already_finished');
    }

    // Taken, or expired while this worker held it. Either way it is still theirs.
    const at = now();
    item.status = 'taken';
    record.deadline = at + leaseMs;

    if (text !== '') {
      if (outcome === null && item.messages.length >= maxMessages) {
        return refuse('too_many_messages');
      }
      item.messages.push({ text, at });
    }
    // Empty heartbeats past the cap are harmless to replay, so their keys are not kept.
    if (key !== null && (outcome !== null || reports.size < maxMessages)) {
      reports.set(key, { text, outcome });
    }
    if (outcome !== null) item.status = outcome;
    return ok();
  }

  function cancel(id) {
    const record = find(id);
    if (!record) return refuse('not_found');
    const { item } = record;

    if (item.status === 'cancelled') return ok();
    if (item.status === 'done' || item.status === 'failed') {
      return refuse('already_finished');
    }
    // An expired item with a worker can still receive a late report, so it can be cancelled.
    if (item.status === 'expired' && item.worker === null) return refuse('expired');

    item.status = 'cancelled';
    waiting.delete(id);
    return ok();
  }

  function pause() {
    if (pausedAt === null) {
      sweepWaiting(); // Anything already overdue expires before the clock stops.
      pausedAt = now();
    }
    return ok();
  }

  function resume() {
    if (pausedAt !== null) {
      const at = now();
      for (const id of waiting) {
        const record = records.get(id);
        record.deadline += at - Math.max(pausedAt, record.addedAt);
      }
      pausedAt = null;
    }
    return ok();
  }

  function get(id) {
    const record = find(id);
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
