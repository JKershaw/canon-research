```js
// Work queue: holds prompts for coding agents until a worker takes them, and
// keeps a record of what each worker reported. In-memory, synchronous.
//
// Choices made where the definition was open:
//
// - Reports without text: a report must carry text or an outcome, else it is
//   refused ("empty_report"). An outcome with no text is accepted and changes
//   the status without adding a message. Whitespace-only text counts as none.
// - Key reuse: a key is remembered per item and per worker. The same key with
//   the same text and outcome is a replay: { ok: true }, nothing recorded
//   twice. The same key with different content is refused ("key_conflict").
// - Cancelling an expired item: { ok: true }, and the item stays "expired".
//   The caller wanted it never to run, and it will not. Cancelling an already
//   cancelled item is also ok. Cancelling a done/failed item is refused.
// - Expiry is 24h from add(), literally. Handing an item back or pausing the
//   queue does not restart the clock, so an item released after its 24h is
//   expired at once (and its task is free for a new add).
// - pause() stops hand-out only: poll() returns [] and take() is refused.
//   add, report, release, cancel and get keep working.
// - Size limits (below) keep one runaway agent from eating the process. An
//   outcome is always accepted, even at the message cap, so an item can
//   always be finished.

import { randomUUID } from "node:crypto";

const WAIT_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_TASK_LENGTH = 1_000;
const MAX_WORKER_LENGTH = 1_000;
const MAX_KEY_LENGTH = 1_000;
const MAX_PROMPT_LENGTH = 1_000_000;
const MAX_TEXT_LENGTH = 100_000;
const MAX_MESSAGES_PER_ITEM = 10_000;

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => s.trim() === "";
const validName = (s, max) =>
  typeof s === "string" && !isBlank(s) && s.length <= max;

export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue({ now }): now must be a function");
  }

  const items = new Map(); // id -> record
  const activeByTask = new Map(); // task -> record that is waiting or taken
  const waiting = new Set(); // records with status "waiting" (may be due to expire)
  let paused = false;
  let seq = 0;

  // A broken clock must not corrupt state: callers get a refusal instead.
  function clock() {
    try {
      const t = now();
      return typeof t === "number" && Number.isFinite(t) ? t : null;
    } catch {
      return null;
    }
  }

  // The record no longer occupies its task's single waiting/taken slot.
  function retire(rec) {
    waiting.delete(rec);
    if (activeByTask.get(rec.task) === rec) activeByTask.delete(rec.task);
  }

  // Expiry is evaluated lazily but written down once seen, so an item that
  // has been observed as expired stays expired even if the clock steps back.
  function refresh(rec, t) {
    if (rec.status === "waiting" && t !== null && t >= rec.expiresAt) {
      rec.status = "expired";
      retire(rec);
    }
  }

  // Callers never get a reference to internal state.
  function view(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  const lookup = (id) => (typeof id === "string" ? items.get(id) : undefined);

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!validName(task, MAX_TASK_LENGTH)) return refuse("invalid_task");
    if (typeof prompt !== "string") return refuse("invalid_prompt");
    if (isBlank(prompt)) return refuse("blank_prompt");
    if (prompt.length > MAX_PROMPT_LENGTH) return refuse("prompt_too_long");

    const t = clock();
    if (t === null) return refuse("clock_unavailable");

    const current = activeByTask.get(task);
    if (current) {
      refresh(current, t); // an expired waiting item no longer blocks its task
      if (activeByTask.get(task) === current) return refuse("task_active");
    }

    const rec = {
      id: randomUUID(),
      seq: seq++,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      expiresAt: t + WAIT_TTL_MS,
      keys: new Map(), // worker -> Map(key -> { text, outcome })
    };
    items.set(rec.id, rec);
    activeByTask.set(task, rec);
    waiting.add(rec);
    return { ok: true, id: rec.id };
  }

  function poll() {
    if (paused) return [];
    const t = clock();
    if (t === null) return []; // cannot tell fresh from stale: offer nothing
    const out = [];
    for (const rec of waiting) {
      refresh(rec, t); // may remove rec from `waiting`; safe during iteration
      if (rec.status === "waiting") out.push(rec);
    }
    // Oldest first: those are the ones closest to expiring.
    out.sort((a, b) => a.seq - b.seq);
    return out.map(view);
  }

  function take(id, worker) {
    if (!validName(worker, MAX_WORKER_LENGTH)) return refuse("invalid_worker");
    const rec = lookup(id);
    if (!rec) return refuse("not_found");
    if (paused) return refuse("paused");
    const t = clock();
    if (t === null) return refuse("clock_unavailable");
    refresh(rec, t);

    switch (rec.status) {
      case "waiting":
        break;
      case "taken":
        return refuse("already_taken"); // even for the worker who holds it
      case "expired":
        return refuse("expired");
      case "cancelled":
        return refuse("cancelled");
      default:
        return refuse("finished");
    }

    rec.status = "taken";
    rec.worker = worker;
    waiting.delete(rec);
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    if (!validName(worker, MAX_WORKER_LENGTH)) return refuse("invalid_worker");
    const { text, outcome, key } = body ?? {};

    if (text != null && typeof text !== "string") return refuse("invalid_text");
    const hasText = typeof text === "string" && !isBlank(text);
    if (hasText && text.length > MAX_TEXT_LENGTH) return refuse("text_too_long");

    const hasOutcome = outcome != null;
    if (hasOutcome && outcome !== "done" && outcome !== "failed") {
      return refuse("invalid_outcome");
    }

    const hasKey = key != null;
    if (hasKey && !validName(key, MAX_KEY_LENGTH)) return refuse("invalid_key");

    if (!hasText && !hasOutcome) return refuse("empty_report");

    const rec = lookup(id);
    if (!rec) return refuse("not_found");
    const t = clock();
    if (t === null) return refuse("clock_unavailable");
    refresh(rec, t);

    const finished = rec.status === "done" || rec.status === "failed";
    if (rec.status !== "taken" && !finished) return refuse("not_taken");
    if (rec.worker !== worker) return refuse("not_holder");

    const fingerprint = {
      text: hasText ? text : null,
      outcome: hasOutcome ? outcome : null,
    };
    if (hasKey) {
      const prior = rec.keys.get(worker)?.get(key);
      if (prior) {
        const same =
          prior.text === fingerprint.text &&
          prior.outcome === fingerprint.outcome;
        return same ? { ok: true } : refuse("key_conflict");
      }
    }

    // The first outcome stands; later ones are ignored, their text is kept.
    const appliesOutcome = hasOutcome && !finished;

    if (
      hasText &&
      !appliesOutcome &&
      rec.messages.length >= MAX_MESSAGES_PER_ITEM
    ) {
      return refuse("message_limit");
    }

    if (hasText) rec.messages.push({ text, at: t });
    if (appliesOutcome) {
      rec.status = outcome;
      retire(rec); // the task may be queued again; the worker stays on record
    }

    // Reports that changed nothing are not remembered, so stored keys stay
    // bounded by the message cap.
    if (hasKey && (hasText || appliesOutcome)) {
      let perWorker = rec.keys.get(worker);
      if (!perWorker) rec.keys.set(worker, (perWorker = new Map()));
      perWorker.set(key, fingerprint);
    }
    return { ok: true };
  }

  function release(id, worker) {
    if (!validName(worker, MAX_WORKER_LENGTH)) return refuse("invalid_worker");
    const rec = lookup(id);
    if (!rec) return refuse("not_found");
    if (rec.status === "done" || rec.status === "failed") {
      return refuse("finished");
    }
    if (rec.status !== "taken") return refuse("not_taken");
    if (rec.worker !== worker) return refuse("not_holder");

    rec.status = "waiting";
    rec.worker = null;
    waiting.add(rec);
    // The 24h runs from add(), so a late hand-back may expire straight away.
    refresh(rec, clock());
    return { ok: true };
  }

  function cancel(id) {
    const rec = lookup(id);
    if (!rec) return refuse("not_found");
    refresh(rec, clock());

    switch (rec.status) {
      case "waiting":
        rec.status = "cancelled";
        retire(rec);
        return { ok: true };
      case "cancelled":
      case "expired":
        return { ok: true }; // already will never run; status left as it is
      case "taken":
        return refuse("taken");
      default:
        return refuse("finished");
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
    const rec = lookup(id);
    if (!rec) return null;
    refresh(rec, clock());
    return view(rec);
  }

  return { add, poll, take, report, release, cancel, pause, resume, get };
}
```

I have not run this; there is no way to execute code in this session, so it is untested. The three open points and my other choices are recorded in the comment at the top of the module.

Three things I would want settled before this runs for long:

- **Stuck tasks:** a taken item whose worker goes quiet blocks its task for good. The rules forbid expiring or cancelling it, and only that worker can hand it back. There is no operator override, and I did not invent one.
- **Memory growth:** nothing is ever evicted, so finished, cancelled and expired items accumulate for the life of the process. Dropping them would contradict "can still be read", so I left it. A long-lived process will need a retention rule.
- **Size limits:** I added caps that the definition does not mention: 1,000,000 characters per prompt, 100,000 per report text, 10,000 messages per item, and 1,000 for task, worker and key names. Over-limit input is refused with a reason. Adjust the constants at the top if they are wrong for your prompts.