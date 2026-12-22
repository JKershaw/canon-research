```js
const TTL_MS = 24 * 60 * 60 * 1000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record, in insertion (FIFO) order
  const latestByTask = new Map(); // task -> id of the most recently added item
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever an item is looked at. Once an item has
  // been seen as expired it stays expired, even if the clock moves backwards.
  function lookup(id) {
    const record = items.get(id);
    if (!record) return null;
    if (record.status === 'waiting' && now() - record.addedAt >= TTL_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function snapshot(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (isBlank(task)) return refuse('invalid_task');
    if (isBlank(prompt)) return refuse('blank_prompt');

    const previous = lookup(latestByTask.get(task));
    if (previous && (previous.status === 'waiting' || previous.status === 'taken')) {
      return refuse('task_active');
    }

    const id = String(nextId++);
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
    latestByTask.set(task, id);
    return { ok: true, id };
  }

  // Items a worker could take right now, oldest first. Empty while paused.
  function poll() {
    if (paused) return [];
    const available = [];
    for (const id of items.keys()) {
      const record = lookup(id);
      if (record.status === 'waiting') available.push(snapshot(record));
    }
    return available;
  }

  function take(id, worker) {
    const record = lookup(id);
    if (!record) return refuse('not_found');
    if (isBlank(worker)) return refuse('invalid_worker');
    switch (record.status) {
      case 'taken':
        return refuse('taken');
      case 'done':
      case 'failed':
        return refuse('finished');
      case 'cancelled':
        return refuse('cancelled');
      case 'expired':
        return refuse('expired');
    }
    if (paused) return refuse('paused');

    record.status = 'taken';
    record.worker = worker;
    return { ok: true, item: snapshot(record) };
  }

  function report(id, worker, body) {
    const record = lookup(id);
    if (!record) return refuse('not_found');

    const { text, outcome, key } = body ?? {};
    if (text != null && typeof text !== 'string') return refuse('invalid_text');
    if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid_outcome');
    }
    if (key != null && (typeof key !== 'string' || key === '')) {
      return refuse('invalid_key');
    }

    if (record.worker === null) return refuse('not_taken');
    if (worker !== record.worker) return refuse('wrong_worker');

    const messageText = isBlank(text) ? null : text;
    const reportedOutcome = outcome ?? null;
    if (messageText === null && reportedOutcome === null) return refuse('empty_report');

    if (key != null) {
      const earlier = record.keys.get(key);
      if (earlier) {
        const same = earlier.text === messageText && earlier.outcome === reportedOutcome;
        // A retry of the same report is acknowledged without being recorded twice.
        return same ? { ok: true } : refuse('key_conflict');
      }
      record.keys.set(key, { text: messageText, outcome: reportedOutcome });
    }

    if (messageText !== null) {
      record.messages.push({ text: messageText, at: now() });
    }
    // The first outcome stands: later outcomes are ignored, messages are kept.
    if (reportedOutcome !== null && record.status === 'taken') {
      record.status = reportedOutcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    const record = lookup(id);
    if (!record) return refuse('not_found');
    switch (record.status) {
      case 'waiting':
        record.status = 'cancelled';
        return { ok: true };
      case 'cancelled':
        return { ok: true }; // already cancelled: repeating is harmless
      case 'taken':
        return refuse('taken');
      case 'expired':
        return refuse('expired');
      default:
        return refuse('finished');
    }
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    const record = lookup(id);
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I have not run the module, since this environment has no tools for executing code. Here is how I settled the points the spec left open:

- **Reports without text:** a report with an outcome but no text sets the outcome and records no message. A report with neither is refused as `empty_report`. Whitespace-only text counts as no text.
- **Reused key:** keys are scoped per item. The same key with the same text and outcome is acknowledged without being recorded again, so retries are safe. The same key with different content is refused as `key_conflict`.
- **Cancelling an expired item:** refused as `expired`, so the record keeps showing what actually happened. Cancelling an already cancelled item returns ok.
- **Pause:** `poll()` returns an empty array and `take` is refused as `paused`. Adding, reporting, cancelling and reading still work, and the 24-hour clock keeps running while paused.
- **Who can report:** only the worker holding the item; anyone else gets `wrong_worker`, and an item nobody has taken gets `not_taken`.
- **Other details:** a blank `task` or `worker` is refused. `poll()` lists only waiting items, oldest first. Items come back as copies, so callers cannot change the queue's state through them.