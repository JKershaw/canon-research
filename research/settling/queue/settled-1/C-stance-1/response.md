```js
// work-queue.js
// In-memory queue of prompts for coding agents.

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

const fail = (reason) => ({ ok: false, reason });
const isText = (v) => typeof v === "string";
const isWorker = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // id -> internal record. Records are never removed, so the full history stays readable.
  const items = new Map();
  let seq = 0;
  let paused = false;

  // Expiry is applied lazily: every public read or write first marks overdue waiting items.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= TTL_MS) {
        rec.status = "expired";
      }
    }
  }

  // Callers get copies, so they cannot mutate queue state.
  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isText(task) || !isText(prompt)) return fail("bad-input");
    if (task.trim() === "") return fail("blank-task");
    if (prompt.trim() === "") return fail("blank-prompt");

    sweep();
    for (const rec of items.values()) {
      if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
        return fail("task-busy");
      }
    }

    const id = `item-${++seq}`;
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Map(), // report key -> { text, outcome }, for retries
      addedAt: now(),
    });
    return { ok: true, id };
  }

  // Waiting items only, oldest first. Empty while paused, since nothing can be taken.
  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === "waiting")
      .map(snapshot);
  }

  function take(id, worker) {
    if (!isWorker(worker)) return fail("bad-worker");
    sweep();

    const rec = items.get(id);
    if (!rec) return fail("not-found");
    if (paused) return fail("paused");

    switch (rec.status) {
      case "waiting":
        break;
      case "taken":
        return fail("already-taken"); // refused even for the current holder
      case "expired":
        return fail("expired");
      case "cancelled":
        return fail("cancelled");
      default:
        return fail("finished"); // done or failed
    }

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, opts) {
    const { text = "", outcome, key } = opts ?? {};
    if (!isWorker(worker)) return fail("bad-worker");
    if (!isText(text)) return fail("bad-input");
    if (outcome !== undefined && !OUTCOMES.has(outcome)) return fail("bad-outcome");
    if (key !== undefined && !isText(key)) return fail("bad-key");

    sweep();
    const rec = items.get(id);
    if (!rec) return fail("not-found");
    // Only a taken or finished item has a holder who can report.
    if (rec.status !== "taken" && rec.status !== "done" && rec.status !== "failed") {
      return fail("not-taken");
    }
    if (rec.worker !== worker) return fail("not-holder");

    if (key !== undefined) {
      const prior = rec.keys.get(key);
      if (prior) {
        // A retry of the same report is a no-op. A different report under the same key is refused.
        if (prior.text === text && prior.outcome === outcome) return { ok: true };
        return fail("key-reused");
      }
      rec.keys.set(key, { text, outcome });
    }

    rec.messages.push({ text, at: now() });

    // The first outcome stands. Later outcomes are recorded as messages only.
    if (rec.status === "taken" && outcome !== undefined) {
      rec.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail("not-found");

    switch (rec.status) {
      case "waiting":
        rec.status = "cancelled";
        return { ok: true };
      case "cancelled":
        return { ok: true }; // already cancelled, so repeat calls are harmless
      case "taken":
        return fail("taken");
      case "expired":
        return fail("expired");
      default:
        return fail("finished");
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
    sweep();
    const rec = items.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

Choices I made where the spec left room:

- **Pause:** `take` is refused with `"paused"` and `poll` returns an empty list. `add`, `report`, and `cancel` still work, so workers can finish what they hold.
- **Report key reuse:** a retry with the same key, text, and outcome is a silent success. The same key with different content is refused with `"key-reused"`, so a changed report is never dropped quietly.
- **Cancelling expired items:** refused with `"expired"`. Cancelling an already-cancelled item succeeds, so repeat calls are safe.
- **Blank reports:** a missing `text` is stored as `""`. Reports from anyone other than the holder are refused.
- **Expiry boundary:** an item expires once 24 hours have fully elapsed since it was added.