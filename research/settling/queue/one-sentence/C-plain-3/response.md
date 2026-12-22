```javascript
import { randomUUID } from "node:crypto";

// Design choices (not fixed by the spec):
// - A waiting item expires if no worker takes it within `waitTtlMs`.
// - A taken item holds a lease of `leaseMs`. If the worker has not sent a
//   terminal report ("done" or "failed") by then, the item expires and
//   cannot be reported on again. Expired items are not re-queued.
// - `report` accepts an optional `key`. A repeated key from the same worker
//   is treated as a retry: it returns ok without adding a duplicate message.
// - `pause` stops `take`. `add`, `report` and `cancel` still work.
// - Expiry is applied lazily, at the start of every method, using `now()`.
// - Returned items are copies, so callers cannot mutate queue state.

const DEFAULT_WAIT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_LEASE_MS = 30 * 60 * 1000;

function fail(reason) {
  return { ok: false, reason };
}

function copyItem(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map((m) => ({ text: m.text, at: m.at })),
  };
}

export function createQueue({
  now,
  waitTtlMs = DEFAULT_WAIT_TTL_MS,
  leaseMs = DEFAULT_LEASE_MS,
} = {}) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function returning milliseconds");
  }

  const records = new Map(); // insertion order gives FIFO for poll()
  let paused = false;

  function sweep() {
    const t = now();
    for (const record of records.values()) {
      if (
        (record.status === "waiting" || record.status === "taken") &&
        t >= record.deadline
      ) {
        record.status = "expired";
        record.deadline = null;
      }
    }
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== "string") return fail("task must be a string");
    if (typeof prompt !== "string") return fail("prompt must be a string");

    const id = randomUUID();
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      deadline: now() + waitTtlMs,
      reportKeys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    const waiting = [];
    for (const record of records.values()) {
      if (record.status === "waiting") waiting.push(copyItem(record));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (paused) return fail("queue is paused");
    if (typeof worker !== "string" || worker === "") {
      return fail("worker must be a non-empty string");
    }
    const record = records.get(id);
    if (!record) return fail("not found");
    if (record.status !== "waiting") return fail(`item is ${record.status}`);

    record.status = "taken";
    record.worker = worker;
    record.deadline = now() + leaseMs;
    return { ok: true, item: copyItem(record) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    const record = records.get(id);
    if (!record) return fail("not found");
    if (typeof worker !== "string" || worker === "") {
      return fail("worker must be a non-empty string");
    }
    if (typeof text !== "string") return fail("text must be a string");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return fail('outcome must be absent, "done" or "failed"');
    }
    if (key !== undefined && typeof key !== "string") {
      return fail("key must be a string");
    }

    // A retry from the same worker with a known key succeeds without
    // side effects, even if the item has since reached a terminal status.
    if (key !== undefined && record.worker === worker && record.reportKeys.has(key)) {
      return { ok: true };
    }

    if (record.status !== "taken") return fail(`item is ${record.status}`);
    if (record.worker !== worker) {
      return fail("item is held by another worker");
    }

    if (key !== undefined) record.reportKeys.add(key);
    record.messages.push({ text, at: now() });

    if (outcome === "done" || outcome === "failed") {
      record.status = outcome;
      record.deadline = null;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const record = records.get(id);
    if (!record) return fail("not found");
    if (record.status !== "waiting" && record.status !== "taken") {
      return fail(`item is ${record.status}`);
    }
    record.status = "cancelled";
    record.deadline = null;
    return { ok: true };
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
    sweep();
    const record = records.get(id);
    return record ? copyItem(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```