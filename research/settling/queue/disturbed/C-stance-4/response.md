```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;

// Size limits guard against memory exhaustion from oversized or endless input.
const LIMITS = {
  task: 200,
  prompt: 100_000,
  text: 10_000,
  messages: 500,
  worker: 200,
  key: 200,
};

const OUTCOMES = new Set(["done", "failed"]);

const fail = (reason) => ({ ok: false, reason });

// Non-blank string within a maximum length.
function validText(value, max) {
  return typeof value === "string" && value.trim() !== "" && value.length <= max;
}

// Copy handed to callers so they cannot mutate queue state.
function snapshot(item) {
  return {
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  };
}

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function returning milliseconds");
  }

  const items = new Map();
  let paused = false;

  // Expiry is applied lazily. Only waiting items expire, and the deadline is
  // fixed at add time, so handing an item back does not extend its life.
  function refresh(item) {
    if (item.status === "waiting" && now() >= item.deadline) {
      item.status = "expired";
    }
    return item;
  }

  // The item currently waiting or taken for this task, if any.
  function activeFor(task) {
    for (const item of items.values()) {
      if (item.task !== task) continue;
      refresh(item);
      if (item.status === "waiting" || item.status === "taken") return item;
    }
    return null;
  }

  function add({ task, prompt } = {}) {
    if (!validText(task, LIMITS.task)) return fail("task required");
    if (!validText(prompt, LIMITS.prompt)) return fail("prompt required or too long");

    const t = task.trim();
    if (activeFor(t)) return fail("task already has an open item");

    const id = randomUUID();
    items.set(id, {
      id,
      task: t,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      deadline: now() + DAY_MS,
      keys: new Map(), // idempotency key -> fingerprint of the accepted report
    });
    return { ok: true, id };
  }

  function poll() {
    if (paused) return [];
    const out = [];
    for (const item of items.values()) {
      refresh(item);
      if (item.status === "waiting") out.push(snapshot(item));
    }
    return out;
  }

  function take(id, worker) {
    if (!validText(worker, LIMITS.worker)) return fail("worker required");
    if (paused) return fail("paused");

    const item = items.get(id);
    if (!item) return fail("not found");
    refresh(item);
    if (item.status !== "waiting") return fail(`not takeable: ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, { text = "", outcome, key } = {}) {
    if (!validText(worker, LIMITS.worker)) return fail("worker required");
    if (typeof text !== "string" || text.length > LIMITS.text) {
      return fail("text invalid or too long");
    }
    if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("bad outcome");
    if (key !== undefined && !validText(key, LIMITS.key)) return fail("bad key");

    const item = items.get(id);
    if (!item) return fail("not found");
    refresh(item);

    const holds =
      item.worker === worker &&
      (item.status === "taken" || item.status === "done" || item.status === "failed");
    if (!holds) return fail("not held by worker");

    const fingerprint = JSON.stringify([text, outcome ?? null]);
    if (key !== undefined && item.keys.has(key)) {
      // A retry with the same content is a no-op. Different content is refused.
      return item.keys.get(key) === fingerprint
        ? { ok: true }
        : fail("key reused with different content");
    }

    if (!text && outcome === undefined) return fail("nothing to report");
    if (text && item.messages.length >= LIMITS.messages) return fail("too many messages");

    if (text) item.messages.push({ text, at: now() });
    // The first outcome stands. Later outcomes are ignored, but messages are kept.
    if (outcome !== undefined && item.status === "taken") item.status = outcome;
    if (key !== undefined) item.keys.set(key, fingerprint);

    return { ok: true };
  }

  function release(id, worker) {
    if (!validText(worker, LIMITS.worker)) return fail("worker required");

    const item = items.get(id);
    if (!item) return fail("not found");
    refresh(item);
    if (item.status !== "taken" || item.worker !== worker) {
      return fail("not held by worker");
    }

    item.status = "waiting";
    item.worker = null;
    refresh(item); // if the original deadline has passed, it expires now
    return { ok: true };
  }

  function cancel(id) {
    const item = items.get(id);
    if (!item) return fail("not found");
    refresh(item);
    if (item.status !== "waiting") return fail(`not cancellable: ${item.status}`);

    item.status = "cancelled";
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
    const item = items.get(id);
    if (!item) return null;
    return snapshot(refresh(item));
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```