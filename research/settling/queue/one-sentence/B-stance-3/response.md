This is the whole module. I couldn't run code in this session, so it's untested.

```js
import { randomUUID } from 'node:crypto';

const DEFAULT_LEASE_MS = 30 * 60 * 1000;
const MAX_TEXT_LENGTH = 100_000;
const MAX_MESSAGES = 1000;

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

/**
 * An in-memory work queue for coding agents.
 *
 * - A taken item expires after `leaseMs` without a report. It is never handed
 *   out again automatically, because the first worker may have half-done the
 *   job or still be doing it. To retry, add it again.
 * - Since nobody else can take an expired item, its worker may still report on
 *   it. That revives or finishes it. Cancel it to rule that out.
 * - Reports from the holder of a cancelled item are recorded, but answered with
 *   `cancelled` so that the worker knows to stop.
 * - Repeating a report with the same `key` records it once.
 * - Pausing stops new takes. Work already taken carries on, and leases still run.
 * - Worker names are trusted as given. This is not authentication.
 */
export function createQueue({ now, leaseMs = DEFAULT_LEASE_MS }) {
  const entries = new Map(); // id -> entry, in the order added
  let paused = false;

  // Expiry is applied whenever an entry is looked at, so no timers are needed.
  function refresh(entry, time) {
    if (entry.item.status === 'taken' && time - entry.lastSeen >= leaseMs) {
      entry.item.status = 'expired';
    }
    return entry;
  }

  function find(id, time = now()) {
    const entry = entries.get(id);
    return entry && refresh(entry, time);
  }

  // Callers get copies, so they cannot alter the queue's records.
  const copy = ({ item }) => ({
    ...item,
    messages: item.messages.map((message) => ({ ...message })),
  });

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isFilled(task)) return refuse('invalid_task');
    if (!isFilled(prompt)) return refuse('invalid_prompt');

    // Random ids stop a worker left over from before a restart from
    // hitting an unrelated new item.
    const id = randomUUID();
    entries.set(id, {
      item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
      lastSeen: null,
      keys: new Map(),
    });
    return ok({ id });
  }

  /** Items available to take, oldest first. */
  function poll() {
    if (paused) return [];
    return [...entries.values()]
      .filter((entry) => entry.item.status === 'waiting')
      .map(copy);
  }

  function take(id, worker) {
    if (!isFilled(worker)) return refuse('invalid_worker');
    const time = now();
    const entry = find(id, time);
    if (!entry) return refuse('not_found');
    const { item } = entry;

    // A holder may take again, in case it never received the first answer.
    const retake = item.status === 'taken' && item.worker === worker;
    if (!retake) {
      if (item.status !== 'waiting') return refuse(item.status);
      if (paused) return refuse('paused');
      item.status = 'taken';
      item.worker = worker;
    }
    entry.lastSeen = time;
    return ok({ item: copy(entry) });
  }

  function report(id, worker, input) {
    if (!isFilled(worker)) return refuse('invalid_worker');
    const time = now();
    const entry = find(id, time);
    if (!entry) return refuse('not_found');
    const { item, keys } = entry;
    if (item.worker !== worker) return refuse('not_holder');

    const { text, outcome, key } = input ?? {};
    if (typeof text !== 'string') return refuse('invalid_text');
    if (text.length > MAX_TEXT_LENGTH) return refuse('text_too_long');
    if (![undefined, 'done', 'failed'].includes(outcome)) return refuse('invalid_outcome');
    if (key !== undefined && typeof key !== 'string') return refuse('invalid_key');

    // Checked before status, so a retried final report still succeeds.
    const earlier = key === undefined ? undefined : keys.get(key);
    if (earlier) {
      if (earlier.text !== text || earlier.outcome !== outcome) return refuse('key_reused');
      return { ...earlier.result };
    }

    if (item.status === 'done' || item.status === 'failed') return refuse('finished');

    const cancelled = item.status === 'cancelled';

    // The cap limits runaway workers, but never blocks a final outcome.
    if (item.messages.length >= MAX_MESSAGES && (cancelled || outcome === undefined)) {
      if (cancelled) return refuse('cancelled');
      item.status = 'taken';
      entry.lastSeen = time; // Chatty is still alive.
      return refuse('too_many_messages');
    }

    item.messages.push({ text, at: time });
    if (!cancelled) {
      item.status = outcome ?? 'taken';
      entry.lastSeen = time;
    }
    const result = cancelled ? refuse('cancelled') : ok();
    if (key !== undefined) keys.set(key, { text, outcome, result });
    return { ...result };
  }

  function cancel(id) {
    const entry = find(id);
    if (!entry) return refuse('not_found');
    const { item } = entry;
    if (item.status === 'done' || item.status === 'failed') return refuse('finished');
    item.status = 'cancelled';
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
    const entry = find(id);
    return entry ? copy(entry) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

These are the choices I made where your definition was open. Change any that don't match how you work.

| Question | Choice | Why |
|---|---|---|
| What expires? | Taken items that are silent for 30 minutes (set with `leaseMs`). Waiting items never expire. | A prompt added overnight should still be there in the morning. |
| Is expired work requeued? | No. | Two agents making the same code changes is worse than adding the prompt again yourself. |
| Can a late worker still report? | Yes, unless you've cancelled the item. | Slow but finished work shouldn't be lost. |
| How does a worker learn of a cancellation? | Its next new report is recorded but returns `cancelled`. | There's no other channel to the worker. This does mean a refused call can add a message. |

**Things to watch in daily use:**
- **Long jobs:** workers should report progress more often than every 30 minutes, or the item shows as `expired` until they next report.
- **Worker names:** give each worker a unique one. Two sharing a name can both take the same item, and anyone who knows a name can report as that worker.
- **Restarts:** everything is held in memory, so a restart loses the queue and its history.
- **Access:** workers that are given the queue object can also cancel and pause. If they connect through a server, expose only `poll`, `take`, `report` and perhaps `get`.