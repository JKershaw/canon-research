```js
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.
//
// Choices made where the definition was open:
//
// - Leases. A taken item must hear from its worker (any accepted report,
//   including an empty one used as a heartbeat) at least every `leaseMs`
//   milliseconds (default 10 minutes, configurable via the optional
//   `leaseMs` option). If it does not, the item becomes "expired". It is not
//   handed out again, because the prompt may already have been partly run
//   by the silent worker.
// - Only the worker that took an item may report on it.
// - `key` makes a report safe to retry: a report whose key was already
//   accepted for that item returns { ok: true } and changes nothing.
// - A worker reporting on a cancelled or expired item is refused, which is
//   how it learns to stop.
// - While paused, poll() returns [] and take() is refused. add, report,
//   cancel and get keep working, and leases keep running.
// - Waiting items never expire on their own; cancel them instead.
// - Returned items are copies; changing them does not affect the queue.

const DEFAULT_LEASE_MS = 10 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now, leaseMs = DEFAULT_LEASE_MS } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }
  if (typeof leaseMs !== 'number' || !(leaseMs > 0)) {
    throw new TypeError('leaseMs must be a positive number');
  }

  const items = new Map(); // id -> internal record
  const waiting = new Set(); // ids, oldest first
  const taken = new Set(); // ids currently leased
  let nextId = 1;
  let paused = false;

  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire taken items whose worker has gone silent.
  const sweep = (t) => {
    for (const id of taken) {
      const rec = items.get(id);
      if (t - rec.lastActivity >= leaseMs) {
        rec.status = 'expired';
        taken.delete(id);
      }
    }
  };

  const lookup = (id) => (typeof id === 'string' ? items.get(id) : undefined);

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('invalid_task');
      if (typeof prompt !== 'string') return refuse('invalid_prompt');
      const id = String(nextId++);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        lastActivity: 0,
        keys: new Set(),
      });
      waiting.add(id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return Array.from(waiting, (id) => view(items.get(id)));
    },

    take(id, worker) {
      const t = now();
      sweep(t);
      if (typeof worker !== 'string' || worker === '') {
        return refuse('invalid_worker');
      }
      const rec = lookup(id);
      if (!rec) return refuse('not_found');
      if (paused) return refuse('paused');
      if (rec.status !== 'waiting') return refuse('not_waiting');
      rec.status = 'taken';
      rec.worker = worker;
      rec.lastActivity = t;
      waiting.delete(rec.id);
      taken.add(rec.id);
      return { ok: true, item: view(rec) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const t = now();
      sweep(t);
      if (text !== undefined && typeof text !== 'string') {
        return refuse('invalid_text');
      }
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid_outcome');
      }
      if (key !== undefined && typeof key !== 'string') {
        return refuse('invalid_key');
      }
      const rec = lookup(id);
      if (!rec) return refuse('not_found');
      if (rec.status === 'waiting') return refuse('not_taken');
      if (rec.worker !== worker) return refuse('wrong_worker');
      if (rec.status === 'cancelled') return refuse('cancelled');
      if (rec.status === 'expired') return refuse('expired');
      // A retry of a report we already accepted: succeed without repeating it.
      if (key !== undefined && rec.keys.has(key)) return { ok: true };
      if (rec.status !== 'taken') return refuse('finished');

      if (key !== undefined) rec.keys.add(key);
      if (text !== undefined) rec.messages.push({ text, at: t });
      rec.lastActivity = t;
      if (outcome !== undefined) {
        rec.status = outcome;
        taken.delete(rec.id);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = lookup(id);
      if (!rec) return refuse('not_found');
      if (rec.status === 'cancelled') return { ok: true };
      if (rec.status !== 'waiting' && rec.status !== 'taken') {
        return refuse('finished');
      }
      rec.status = 'cancelled';
      waiting.delete(rec.id);
      taken.delete(rec.id);
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep(now());
      const rec = lookup(id);
      return rec ? view(rec) : null;
    },
  };
}
```

The module is above; I haven't run it, since this environment has no way to execute code. The comment block at the top lists the choices I made where the spec was open.

- **Expiry:** a taken item whose worker sends no report for 10 minutes becomes `"expired"` rather than going back to `"waiting"`. I chose that because a silent worker may already have partly run the prompt, and handing it to a second agent could do the work twice. The timeout is adjustable through an optional `leaseMs` option I added alongside `now`.
- **Memory:** nothing is ever removed, because the queue is meant to keep the record of reports. A long-running process will grow without bound unless you add pruning or a size limit.