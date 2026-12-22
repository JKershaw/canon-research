You are helping to write the description of an existing program. The description should be just long enough that a builder who reads only the description would make a program that behaves the same way.

You will see the description so far, the real program, and some programs that builders made from the description. Find behaviour that somebody using the program would notice, where the real program does something the description does not say and a builder might do differently. Look for two things:

- places where the builds behave differently from the real program or from each other
- things the real program does that none of the builds do. Think about what it is careful about and why.

Skip anything the description already says. Skip anything only a programmer would notice, such as names inside the code, the wording of messages, or what an id looks like. If there is little worth asking, ask little. Ask at most 15 questions, the most important first.

For each question give:

- `ask`: the question, worded for a person who has not read any code.
- `line`: one plain sentence for the description that states what the real program does. State the behaviour in general, as an owner would, and leave out details that do not matter.
- `probe`: the body of a JavaScript function that receives `(q, tick)`, where `q` is a new empty queue and `tick(ms)` moves the clock forward. It uses only the documented methods and returns a short string saying what this program does. It must return a different string for a program that follows the line than for one that does not.

Return one JSON object in a single fenced code block, and nothing else:

{"questions":[{"ask":"...","line":"...","probe":"const a = q.add({task:'t',prompt:'p'}).id; ... return '...';"}]}

---

# The description

```
# Work queue

Hold prompts for coding agents until a worker takes them, and keep a record of what each worker reported.

## Interface

`export function createQueue({ now })` returns a queue held in memory. `now()` gives the current time in milliseconds. Every method is synchronous. Methods that can refuse return `{ ok: false, reason }` with a short string instead of throwing.

- `add({ task, prompt })` returns `{ ok: true, id }`. `task` and `prompt` are strings.
- `poll()` returns an array of items.
- `take(id, worker)` returns `{ ok: true, item }`. `worker` is a string naming the caller.
- `report(id, worker, { text, outcome, key })` returns `{ ok: true }`. `outcome` is absent, `"done"` or `"failed"`. `key` is an optional string.
- `cancel(id)` returns `{ ok: true }`.
- `pause()` and `resume()` return `{ ok: true }`.
- `get(id)` returns an item, or `null`.

An item is `{ id, task, prompt, status, worker, messages }`. `status` is `"waiting"`, `"taken"`, `"done"`, `"failed"`, `"cancelled"` or `"expired"`. `messages` is an array of `{ text, at }`.
```

# The real project

```
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const REDACTED = "[REDACTED]";

// Each entry is [pattern, replacement]. Order matters: JWTs go first because
// some GitHub tokens embed one.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens
  [/eyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g, REDACTED],
  // GitHub
  [/ghp_\w+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gh[ousr]|github_pat)_\w+/g, REDACTED],
  // GitLab, npm, Slack
  [/(?<![A-Za-z0-9])glpat-[\w-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[\w-]{10,}/g, REDACTED],
  // OpenAI, Anthropic and similar; Stripe
  [/(?<![A-Za-z0-9])sk-[\w-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_\w{10,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],
  // Authorization headers
  [/\b(Bearer\s+)[\w.~+/-]{16,}=*/gi, `$1${REDACTED}`],
  [/\b(Authorization["']?\s*:\s*["']?Basic\s+)[\w+/-]+=*/gi, `$1${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments such as password=..., "api_key": "...", AWS_SECRET_ACCESS_KEY=...
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[:=]\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/** Copy a record into the public item shape, sharing nothing mutable. */
function toItem(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  };
}

/**
 * An in-memory work queue.
 * @param {{ now: () => number }} options `now` returns the time in milliseconds.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, for every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  /** Move a record to a new status, keeping the indexes in step. */
  function setStatus(record, status) {
    record.status = status;
    if (status !== "waiting") waiting.delete(record);
    if (status !== "taken" && activeByTask.get(record.task) === record) {
      activeByTask.delete(record.task);
    }
  }

  /** Expiry is applied lazily, so every method calls this before reading. */
  function expireOverdue() {
    const time = now();
    for (const record of waiting) {
      if (time - record.addedAt >= WAITING_LIFETIME_MS) {
        setStatus(record, "expired");
      }
    }
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== "string") return refuse("task must be a string");
      if (isBlank(prompt)) return refuse("prompt is blank");

      expireOverdue();
      if (activeByTask.has(task)) {
        return refuse("task already has an item waiting or taken");
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        reportKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      expireOverdue();
      return Array.from(waiting, toItem);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker is blank");

      expireOverdue();
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      if (paused) return refuse("queue is paused");

      record.worker = worker;
      setStatus(record, "taken");
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) {
        return refuse("item was taken by another worker");
      }

      const hasText = text != null;
      const hasOutcome = outcome != null;
      const hasKey = key != null;
      if (hasText && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (hasKey && typeof key !== "string") {
        return refuse("key must be a string");
      }

      // A retry of a report we already have: acknowledge it, change nothing.
      if (hasKey && record.reportKeys.has(key)) return { ok: true };

      if (!hasText && !hasOutcome) {
        return refuse("report needs text or an outcome");
      }

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasKey) record.reportKeys.add(key);
      // The first outcome stands; later ones only contribute their message.
      if (hasOutcome && record.status === "taken") setStatus(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      expireOverdue();
      const record = records.get(id);
      if (!record) return refuse("no such item");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      setStatus(record, "cancelled");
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
      expireOverdue();
      const record = records.get(id);
      return record ? toItem(record) : null;
    },
  };
}
```

# Build 1

```
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back. In memory, synchronous.

const WAITING_TTL_MS = 24 * 60 * 60 * 1000; // unclaimed items expire after 24h
const LEASE_MS = 30 * 60 * 1000;            // a taken item expires if its worker goes silent for 30min
const OUTCOMES = new Set(["done", "failed"]);

const isStr = (v) => typeof v === "string";
const nonEmpty = (v) => isStr(v) && v.trim().length > 0;
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  // id -> internal record. Records never leave this closure; callers get snapshots.
  const items = new Map();
  let nextId = 1;
  let paused = false;

  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Move stale items to "expired". Run at the start of every method so
  // time-based state is always current without timers.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === "waiting" && t - r.touchedAt > WAITING_TTL_MS) {
        r.status = "expired";
        r.touchedAt = t;
      } else if (r.status === "taken" && t - r.touchedAt > LEASE_MS) {
        r.status = "expired";
        r.touchedAt = t;
      }
    }
  }

  return {
    add(args) {
      sweep();
      const { task, prompt } = args ?? {};
      if (!nonEmpty(task) || !nonEmpty(prompt)) return refuse("invalid_input");

      const id = nextId++;
      const t = now();
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        createdAt: t,
        touchedAt: t,
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const r of items.values()) {
        if (r.status === "waiting") waiting.push(snapshot(r));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");
      if (!nonEmpty(worker)) return refuse("invalid_worker");
      if (paused) return refuse("paused");
      if (r.status !== "waiting") return refuse("not_waiting");

      r.status = "taken";
      r.worker = worker;
      r.touchedAt = now();
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, opts) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");

      const { text, outcome, key } = opts ?? {};
      if (!isStr(text)) return refuse("invalid_text");
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse("invalid_outcome");
      if (key != null && !isStr(key)) return refuse("invalid_key");
      if (r.worker === null || worker !== r.worker) return refuse("not_owner");

      // Same worker resending a keyed report (e.g. after a retry): succeed without duplicating.
      if (key != null && r.keys.has(key)) return { ok: true };

      if (r.status !== "taken") return refuse("not_taken");

      const t = now();
      r.messages.push({ text, at: t });
      if (key != null) r.keys.add(key);
      r.touchedAt = t;
      if (outcome != null) r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const r = items.get(id);
      if (!r) return refuse("not_found");
      if (r.status !== "waiting" && r.status !== "taken") return refuse("not_active");

      r.status = "cancelled";
      r.touchedAt = now();
      return { ok: true };
    },

    pause() {
      sweep();
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep();
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const r = items.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```

# Build 2

```
// work-queue.js
// In-memory queue of prompts for coding agents, with a record of what each worker reported.
//
// Lifecycle:
//   waiting --take--> taken --report(outcome)--> done | failed
//   waiting | taken --cancel--> cancelled
//   waiting longer than WAIT_TTL_MS, or taken with no activity for LEASE_MS --> expired
//
// Design choices:
// - Time-based rules are checked lazily on every call, so there are no timers to leak or unref.
// - Any report from the owning worker, including progress messages, renews its lease.
// - A report with a `key` is idempotent per item: a retry with the same key is acknowledged
//   and recorded only once, so a worker can safely retry after a lost response.
// - Pausing stops hand-out (take and poll). It does not stop add, report or cancel,
//   so work already in flight can still finish.
// - Finished items are kept for RETAIN_MS so reports can be audited, then dropped to bound memory.
// - Sizes are capped so a single bad caller cannot exhaust memory.

const WAIT_TTL_MS = 24 * 60 * 60 * 1000;
const LEASE_MS = 30 * 60 * 1000;
const RETAIN_MS = 7 * 24 * 60 * 60 * 1000;

const MAX_TASK = 200;
const MAX_PROMPT = 200_000;
const MAX_TEXT = 100_000;
const MAX_KEY = 200;
const MAX_WORKER = 100;
const MAX_MESSAGES = 500;

const TERMINAL = new Set(['done', 'failed', 'cancelled', 'expired']);

const fail = (reason) => ({ ok: false, reason });

const isNonEmptyString = (value, max) =>
  typeof value === 'string' && value.length > 0 && value.length <= max;

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map(); // id -> internal record, kept in add order
  let seq = 0;
  let paused = false;

  function finish(item, status, t) {
    item.status = status;
    item.endedAt = t;
  }

  function sweep(t) {
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.createdAt >= WAIT_TTL_MS) {
        finish(item, 'expired', t);
      } else if (item.status === 'taken' && t - item.lastSeen >= LEASE_MS) {
        finish(item, 'expired', t);
      } else if (TERMINAL.has(item.status) && t - item.endedAt >= RETAIN_MS) {
        items.delete(item.id);
      }
    }
  }

  // Snapshot returned to callers, so they cannot mutate internal state.
  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (!isNonEmptyString(task, MAX_TASK)) return fail('invalid task');
    if (!isNonEmptyString(prompt, MAX_PROMPT)) return fail('invalid prompt');

    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      createdAt: t,
      lastSeen: t,
      endedAt: null,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    const out = [];
    for (const item of items.values()) {
      if (item.status === 'waiting') out.push(view(item));
    }
    return out;
  }

  function take(id, worker) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (!isNonEmptyString(worker, MAX_WORKER)) return fail('invalid worker');
    if (paused) return fail('paused');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);

    item.status = 'taken';
    item.worker = worker;
    item.lastSeen = t;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, opts) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (!isNonEmptyString(worker, MAX_WORKER)) return fail('invalid worker');

    const { text = '', outcome, key } = opts ?? {};
    if (typeof text !== 'string' || text.length > MAX_TEXT) return fail('invalid text');
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return fail('invalid outcome');
    }
    if (key !== undefined && !isNonEmptyString(key, MAX_KEY)) return fail('invalid key');

    if (item.worker === null) return fail(`item is ${item.status}`);
    if (item.worker !== worker) return fail('not your item');

    // A retry of a report that was already recorded succeeds without duplicating it.
    // This check runs before the status check so retries after completion still succeed.
    if (key !== undefined && item.keys.has(key)) return { ok: true };

    if (item.status !== 'taken') return fail(`item is ${item.status}`);
    if (item.messages.length >= MAX_MESSAGES) return fail('too many messages');

    if (key !== undefined) item.keys.add(key);
    item.messages.push({ text, at: t });
    item.lastSeen = t;
    if (outcome !== undefined) finish(item, outcome, t);
    return { ok: true };
  }

  function cancel(id) {
    const t = now();
    sweep(t);
    const item = items.get(id);
    if (!item) return fail('not found');
    if (item.status !== 'waiting' && item.status !== 'taken') {
      return fail(`item is ${item.status}`);
    }
    finish(item, 'cancelled', t);
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return {
    add,
    poll,
    take,
    report,
    cancel,
    get,
    pause() {
      paused = true;
      return { ok: true };
    },
    resume() {
      paused = false;
      return { ok: true };
    },
  };
}
```

# Build 3

```
const TTL = 24 * 60 * 60 * 1000; // idle time before an unfinished item expires

export function createQueue({ now }) {
  const items = new Map();
  let paused = false;
  let lastId = 0;

  const ok = (extra) => ({ ok: true, ...extra });
  const no = (reason) => ({ ok: false, reason });
  const isName = (s) => typeof s === 'string' && s.length > 0;
  const isOpen = (item) => item.status === 'waiting' || item.status === 'taken';

  // Expiry is applied on access, so no timers are needed.
  function find(id) {
    const item = items.get(id);
    if (item && isOpen(item) && now() - item.activeAt >= TTL) item.status = 'expired';
    return item;
  }

  // Callers get copies, so they can't change the queue from outside.
  const view = ({ id, task, prompt, status, worker, messages }) =>
    ({ id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) });

  return {
    add({ task, prompt }) {
      if (typeof task !== 'string') return no('task must be a string');
      if (!isName(prompt)) return no('prompt must be a non-empty string');
      const id = String(++lastId);
      items.set(id, {
        id, task, prompt, status: 'waiting', worker: null, messages: [],
        activeAt: now(), keys: new Set(),
      });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...items.keys()].map(find).filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      if (!isName(worker)) return no('worker must be a non-empty string');
      const item = find(id);
      if (!item) return no('not found');
      // A repeat take by the holder succeeds, in case the first reply was lost.
      if (item.status === 'taken' && item.worker === worker) return ok({ item: view(item) });
      if (item.status !== 'waiting') return no(`item is ${item.status}`);
      if (paused) return no('queue is paused');
      Object.assign(item, { status: 'taken', worker, activeAt: now() });
      return ok({ item: view(item) });
    },

    report(id, worker, { text, outcome, key }) {
      const item = find(id);
      if (!item) return no('not found');
      if (!isName(worker) || item.worker !== worker) return no('not taken by this worker');
      if (typeof text !== 'string') return no('text must be a string');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('unknown outcome');
      if (key !== undefined && typeof key !== 'string') return no('key must be a string');
      // Checked before status, so retrying a final report still succeeds.
      if (item.keys.has(key)) return ok();
      if (item.status !== 'taken') return no(`item is ${item.status}`);
      const at = now();
      item.messages.push({ text, at });
      item.activeAt = at;
      if (key !== undefined) item.keys.add(key);
      if (outcome) item.status = outcome;
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return no('not found');
      if (item.status === 'cancelled') return ok();
      if (!isOpen(item)) return no(`item is ${item.status}`);
      item.status = 'cancelled';
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```

# Build 4

```
import { randomUUID } from 'node:crypto';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const ok = (extra) => ({ ok: true, ...extra });
const no = (reason) => ({ ok: false, reason });

const isFilled = (value) => typeof value === 'string' && value.trim() !== '';
const isShort = (value) => isFilled(value) && value.length <= 200;

export function createQueue({
  now,
  waitMs = 7 * DAY,        // how long an untaken prompt stays on offer
  leaseMs = 30 * MINUTE,   // how long a worker may stay silent
  maxText = 100_000,       // characters in one report
  maxMessages = 1_000,     // progress reports kept per item
}) {
  const items = new Map(); // insertion order is queue order
  let paused = false;

  // Expiry is applied whenever an item is looked at, so no timers are needed.
  function refresh(item, at) {
    const live = item.status === 'waiting' || item.status === 'taken';
    if (live && at >= item.deadline) item.status = 'expired';
    return item;
  }

  function find(id, at) {
    const item = items.get(id);
    return item && refresh(item, at);
  }

  // Callers get copies, never the stored record.
  const view = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isFilled(task)) return no('bad task');
      if (!isFilled(prompt)) return no('bad prompt');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        deadline: now() + waitMs,
        replies: new Map(), // report key -> what was sent and what we answered
      });
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      const at = now();
      return [...items.values()]
        .filter((item) => refresh(item, at).status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (!isShort(worker)) return no('bad worker');
      const at = now();
      const item = find(id, at);
      if (!item) return no('unknown id');

      // Repeating a take is safe, in case the first answer was lost.
      const alreadyHeld = item.status === 'taken' && item.worker === worker;
      if (!alreadyHeld) {
        if (paused) return no('paused');
        if (item.status !== 'waiting') return no(item.status);
        item.status = 'taken';
        item.worker = worker;
      }
      item.deadline = at + leaseMs;
      return ok({ item: view(item) });
    },

    report(id, worker, body) {
      const { text, outcome, key } = body ?? {};
      if (!isShort(worker)) return no('bad worker');
      if (typeof text !== 'string') return no('bad text');
      if (text.length > maxText) return no('text too long');
      if (![undefined, 'done', 'failed'].includes(outcome)) return no('bad outcome');
      if (key !== undefined && !isShort(key)) return no('bad key');

      const at = now();
      const item = find(id, at);
      if (!item) return no('unknown id');
      if (item.worker !== worker) return no('not yours');

      // A retry gets the original answer and records nothing new.
      const sent = JSON.stringify([text, outcome ?? null]);
      const earlier = item.replies.get(key);
      if (earlier) {
        return earlier.sent === sent ? { ...earlier.reply } : no('key reused');
      }

      if (item.status === 'done' || item.status === 'failed') return no(item.status);

      const cancelled = item.status === 'cancelled';
      // A full log must not stop a worker from delivering its final result.
      const final = outcome !== undefined && !cancelled;
      if (item.messages.length >= maxMessages && !final) return no('too many messages');

      item.messages.push({ text, at });

      let reply;
      if (cancelled) {
        // Keep the account of what happened, but tell the worker to stop.
        reply = no('cancelled');
      } else {
        // This also revives an expired item: nobody else can have taken it.
        item.status = outcome ?? 'taken';
        item.deadline = at + leaseMs;
        reply = ok();
      }
      if (key !== undefined) item.replies.set(key, { sent, reply });
      return { ...reply };
    },

    cancel(id) {
      const item = find(id, now());
      if (!item) return no('unknown id');
      if (item.status === 'done' || item.status === 'failed') return no(item.status);
      item.status = 'cancelled';
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const item = find(id, now());
      return item ? view(item) : null;
    },
  };
}
```
