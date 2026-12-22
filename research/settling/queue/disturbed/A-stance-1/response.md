```js
import { randomUUID } from "node:crypto";

const WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const ok = () => ({ ok: true });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/**
 * In-memory work queue. All methods are synchronous, and everything returned
 * is a copy, so callers cannot alter queue state by mutating it.
 */
export function createQueue({ now }) {
  // Every item ever added, by id. Finished items stay readable.
  const items = new Map();
  // The one waiting or taken item for each task.
  const active = new Map();
  let nextSeq = 0;
  let paused = false;

  // Expiry is applied when an item is looked at, so no timer is needed. The
  // result is stored, so a clock stepping backwards cannot revive an item
  // whose task may since have been given a new one.
  function settle(item) {
    if (item.status === "waiting" && now() - item.addedAt >= WAIT_LIMIT_MS) {
      close(item, "expired");
    }
    return item;
  }

  function close(item, status) {
    item.status = status;
    active.delete(item.task);
  }

  function find(id) {
    const item = items.get(id);
    return item ? settle(item) : null;
  }

  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  function add({ task, prompt } = {}) {
    if (isBlank(task)) return refuse("task must be a non-blank string");
    if (isBlank(prompt)) return refuse("prompt must be a non-blank string");

    const current = active.get(task);
    if (current) {
      settle(current);
      if (active.has(task)) return refuse(`task already has a ${current.status} item`);
    }

    const item = {
      // Random rather than counted: after a restart, a worker still holding an
      // old id must not be able to hit somebody else's new item.
      id: randomUUID(),
      seq: nextSeq++,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      // Accepted report keys, scoped by worker, mapped to what they carried.
      reportKeys: new Map(),
    };
    items.set(item.id, item);
    active.set(task, item);
    return { ok: true, id: item.id };
  }

  // Items that can be taken right now, oldest first. Empty while paused.
  function poll() {
    if (paused) return [];
    return [...active.values()]
      .filter((item) => settle(item).status === "waiting")
      .sort((a, b) => a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    if (isBlank(worker)) return refuse("worker must be a non-blank string");
    const item = find(id);
    if (!item) return refuse("item not found");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
    if (paused) return refuse("queue is paused");

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, details) {
    const { text, outcome, key } = details ?? {};
    if (isBlank(worker)) return refuse("worker must be a non-blank string");
    if (text != null && typeof text !== "string") return refuse("text must be a string");
    if (outcome != null && !OUTCOMES.has(outcome)) {
      return refuse('outcome must be "done" or "failed"');
    }
    if (key != null && isBlank(key)) return refuse("key must be a non-blank string");

    const hasText = !isBlank(text);
    if (!hasText && outcome == null) return refuse("report needs text or an outcome");

    const item = find(id);
    if (!item) return refuse("item not found");

    // Checked before ownership: a retry of a report we already recorded should
    // succeed even if the worker has released the item in the meantime.
    const scopedKey = key == null ? null : JSON.stringify([worker, key]);
    const content = JSON.stringify([hasText ? text : null, outcome ?? null]);
    if (scopedKey !== null && item.reportKeys.has(scopedKey)) {
      return item.reportKeys.get(scopedKey) === content
        ? ok()
        : refuse("key already used with different content");
    }

    // Waiting, cancelled and expired items have no worker, so this covers them.
    if (item.worker !== worker) return refuse("item is not held by this worker");

    if (hasText) item.messages.push({ text, at: now() });
    if (outcome != null && item.status === "taken") close(item, outcome);
    if (scopedKey !== null) item.reportKeys.set(scopedKey, content);
    return ok();
  }

  function release(id, worker) {
    const item = find(id);
    if (!item) return refuse("item not found");
    if (item.status !== "taken") return refuse(`item is ${item.status}`);
    if (item.worker !== worker) return refuse("item is not held by this worker");

    // addedAt is left alone: the 24 hours run from when the item was added, so
    // an item handed back later than that expires at once.
    item.status = "waiting";
    item.worker = null;
    return ok();
  }

  function cancel(id) {
    const item = find(id);
    if (!item) return refuse("item not found");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    close(item, "cancelled");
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

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```

I haven't run this or written tests for it.

**The three points you left open**
- **Reports without text:** these are accepted if they carry an outcome, and no empty message is stored. With neither text nor an outcome, the report is refused. Whitespace-only text counts as no text.
- **Reused keys:** the same key with the same content returns `ok` and records nothing, so retries are safe. The same key with different content is refused, so a message is never silently lost. Keys are scoped to each item and worker.
- **Cancelling an expired item:** this is refused with `"item is expired"`, and the record keeps saying it expired.

**Other choices I made**
- **Pause:** it stops new work going out, so `poll()` returns `[]` and `take` is refused. Adding, reporting, releasing and cancelling still work, and the 24-hour clock keeps running.
- **Later outcomes:** if a finished item gets another outcome, the report returns `ok` and any text is kept, but the status doesn't change.
- **Messages after a release:** they stay on the item, so the next worker can see what was already tried.

**Before you run it for real**
- **Late releases expire at once:** the rule counts 24 hours from when the item was added, so an item handed back after 30 hours can't be taken again and must be re-added. If you'd rather give it a fresh 24 hours, reset `addedAt` in `release`.
- **Silent workers block their task:** a taken item never times out and can't be cancelled. If a worker dies, someone has to call `release` with that worker's name, so alert on items that stay taken for a long time.
- **Memory keeps growing:** finished items are never removed, so a long-running process will need a retention rule. A restart loses everything.