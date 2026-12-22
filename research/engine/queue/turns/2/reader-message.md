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

## Rules

- Anything in a report's text that looks like a credential (API keys, access tokens, private keys, bearer headers, passwords in URLs or assignments) is replaced with `[REDACTED]` before it is stored, and the rest of the text is kept.
- A task can have only one item waiting or taken at a time: `add` refuses another for the same `task` until the current one is done, failed, cancelled or expired.
- A taken item never expires or returns to the queue, however long its worker is silent; it stays taken until that worker reports an outcome.
- The worker that took an item can keep reporting after it is done or failed: the new messages are recorded, but the first outcome stands.
- Only a waiting item can be cancelled; cancelling one that is taken, finished, expired or already cancelled is refused and changes nothing.
- An item that has not been taken within 24 hours of being added expires and can no longer be taken.
- A report needs text or an outcome and is refused with neither; an outcome without text sets the status and adds no message.
- A report whose `key` was already recorded on that item is treated as a retry: it returns `{ ok: true }` and changes nothing, even if its text or outcome differs.
- An item can be taken only once; a second `take` is refused even for the worker that already holds it.
- Items are never removed; `get` still returns them, with their messages, however long ago they ended.
- A prompt or worker name that is empty or only whitespace is refused.
- Prompts and reports have no length limit and are never refused for size.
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
// work-queue.mjs
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// Ordered: PEM blocks first so their bodies are removed whole, then
// bearer headers, URL passwords, known token formats, and finally
// labelled assignments. Each replacement keeps the label and drops the secret.
const REDACTIONS = [
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/gi, '$1[REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED]'],
  [
    /((?:password|passwd|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|token)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;&]+)/gi,
    (_, label) => label + '[REDACTED]',
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function isBlank(value) {
  return typeof value !== 'string' || value.trim() === '';
}

function cleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name === '' ? null : name;
}

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  const items = new Map();        // id -> internal record, in add order; never pruned
  const waiting = new Set();      // ids whose status is "waiting", in add order
  const activeByTask = new Map(); // task -> id of its item while waiting or taken
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Ends an item's hold on its task and records its final status.
  function settle(item, status) {
    item.status = status;
    waiting.delete(item.id);
    if (activeByTask.get(item.task) === item.id) {
      activeByTask.delete(item.task);
    }
  }

  // Expires waiting items that were never taken within the TTL.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const id of waiting) {
      const item = items.get(id);
      if (t - item.addedAt >= TTL_MS) {
        settle(item, 'expired');
      }
    }
  }

  // Public snapshot. Callers never get references to internal state.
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

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return refuse('task is required');
      if (isBlank(prompt)) return refuse('prompt is required');

      const name = task.trim();
      if (activeByTask.has(name)) {
        return refuse('task already has an item waiting or taken');
      }

      const id = randomUUID();
      items.set(id, {
        id,
        task: name,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      waiting.add(id);
      activeByTask.set(name, id);
      return { ok: true, id };
    },

    // Waiting items in add order. Empty while paused, so a worker that polls
    // never sees work it cannot take.
    poll() {
      sweep();
      if (paused) return [];
      return [...waiting].map((id) => view(items.get(id)));
    },

    take(id, worker) {
      sweep();
      const name = cleanName(worker);
      if (!name) return refuse('worker name is required');

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      if (paused) return refuse('queue is paused');

      item.status = 'taken';
      item.worker = name;
      waiting.delete(id);
      return { ok: true, item: view(item) };
    },

    report(id, worker, details) {
      sweep();
      const name = cleanName(worker);
      if (!name) return refuse('worker name is required');

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== name) return refuse('item is held by another worker');

      const { text, outcome, key } = details ?? {};
      if (text != null && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome != null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key != null && typeof key !== 'string') {
        return refuse('key must be a string');
      }

      const hasText = typeof text === 'string' && text.trim() !== '';
      const hasOutcome = outcome != null;
      if (!hasText && !hasOutcome) {
        return refuse('report needs text or an outcome');
      }

      // A retry of an accepted report changes nothing.
      if (key != null && item.keys.has(key)) {
        return { ok: true };
      }

      if (key != null) item.keys.add(key);
      if (hasText) {
        item.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands. Later reports from the same worker
      // only add messages.
      if (hasOutcome && item.status === 'taken') {
        settle(item, outcome);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      settle(item, 'cancelled');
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
      sweep();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```

# Build 2

```
// work-queue.mjs
//
// In-memory queue of prompts for coding agents. Every method is synchronous.
// Refusals return { ok: false, reason } and never throw.
//
// Design choices where the spec was open:
// - Expiry is applied lazily: every method first sweeps waiting items older than 24h.
// - get/poll/take return copies, so callers cannot mutate queue state.
// - A blank task name is refused, as blank prompts and worker names are.
// - When paused, poll returns nothing and take is refused. Add, report and cancel still work.
// - Redaction replaces only the secret itself. In URLs, the username and host are kept.
// - Items are never removed, so the queue's memory grows with use.

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

// Order matters: block-level patterns run before the value-level ones they could overlap with.
const REDACTIONS = [
  // PEM private keys. An unterminated block is redacted to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    "[REDACTED]",
  ],
  // Passwords in URLs: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi, "$1[REDACTED]"],
  // Bearer headers
  [/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "[REDACTED]"],
  // Well-known key formats
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "[REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[REDACTED]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{35}/g, "[REDACTED]"],
  // Assignments: password=..., "api_key": "...", secret: ...
  [
    /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi,
    "$1[REDACTED]",
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const isText = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const items = new Map(); // id -> internal item (Map keeps insertion order)
  let seq = 0;
  let paused = false;

  const publicItem = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire waiting items that have gone 24 hours without being taken.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (!isText(task)) return refuse("task is required");
    if (!isText(prompt)) return refuse("prompt is required");

    for (const item of items.values()) {
      if (
        item.task === task &&
        (item.status === "waiting" || item.status === "taken")
      ) {
        return refuse("task already queued or in progress");
      }
    }

    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Set(),
      addedAt: now(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === "waiting")
      .map(publicItem);
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return refuse("worker name is required");
    if (paused) return refuse("queue is paused");

    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: publicItem(item) };
  }

  function report(id, worker, input) {
    sweep();
    const { text, outcome, key } = input ?? {};

    const item = items.get(id);
    if (!item) return refuse("no such item");
    // Waiting, cancelled and expired items have worker === null, so this also
    // refuses reports on items that were never taken.
    if (!isText(worker) || item.worker !== worker) {
      return refuse("item is not held by this worker");
    }

    const hasKey = key !== undefined && key !== null;
    if (hasKey && typeof key !== "string") return refuse("key must be a string");
    // A repeated key is a retry: report success and change nothing.
    if (hasKey && item.keys.has(key)) return { ok: true };

    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && !OUTCOMES.has(outcome)) {
      return refuse("outcome must be done or failed");
    }

    if (text !== undefined && text !== null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    const hasText = isText(text);
    if (!hasText && !hasOutcome) {
      return refuse("report needs text or an outcome");
    }

    if (hasKey) item.keys.add(key);
    if (hasText) {
      item.messages.push({ text: redact(text), at: now() });
    }
    // Messages are recorded after the item ends, but the first outcome stands.
    if (hasOutcome && item.status === "taken") {
      item.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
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
    sweep();
    const item = items.get(id);
    return item ? publicItem(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

# Build 3

```
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Reports have no size limit and come from workers we don't control, so every
// pattern here is written to avoid super-linear backtracking. Keep it that way:
// anchor the start of a match on a literal or a run boundary.
// ---------------------------------------------------------------------------

const KEY_MARKER = /-----(BEGIN|END) [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/g;
const TRUNCATED_KEY_BODY =
  /(?:\s+|\\[rn]|(?:Proc-Type|DEK-Info|Version|Comment):[^\r\n\\]*|[A-Za-z0-9+/]{16,}={0,2}|[A-Za-z0-9+/]+={1,2})*/y;
const BASE64_LINE = /^[A-Za-z0-9+/]{4,}={0,2}$/;

/** For an END marker with no BEGIN (e.g. `tail` of a key file): where the body starts. */
function orphanBodyStart(text, markerStart, floor) {
  let start = markerStart;
  while (start > floor && text[start - 1] === '\n') {
    const lineStart = start >= 2 ? text.lastIndexOf('\n', start - 2) + 1 : 0;
    if (lineStart < floor || !BASE64_LINE.test(text.slice(lineStart, start).trim())) break;
    start = lineStart;
  }
  return start;
}

function redactPrivateKeys(text) {
  let out = '';
  let copied = 0;
  let open = -1;
  let openEnd = 0;

  const cut = (start, end) => {
    out += text.slice(copied, start) + REDACTED;
    copied = end;
  };
  // A BEGIN with no END: take only what still looks like key material.
  const cutTruncated = () => {
    TRUNCATED_KEY_BODY.lastIndex = openEnd;
    TRUNCATED_KEY_BODY.exec(text);
    let end = TRUNCATED_KEY_BODY.lastIndex;
    while (end > openEnd && /\s/.test(text[end - 1])) end -= 1;
    cut(open, end);
  };

  for (const match of text.matchAll(KEY_MARKER)) {
    const end = match.index + match[0].length;
    if (match[1] === 'BEGIN') {
      if (open >= 0) cutTruncated();
      open = match.index;
      openEnd = end;
    } else {
      cut(open >= 0 ? open : orphanBodyStart(text, match.index, copied), end);
      open = -1;
    }
  }
  if (open >= 0) cutTruncated();
  return out + text.slice(copied);
}

const AUTH_HEADER =
  /\b((?:proxy-)?authorization(?:\\?["'])?[ \t]*[:=][ \t]*(?:[a-z]?\\?["'])?(?:bearer|basic|token|apikey)[ \t]+)([^\s"'\\,;]+)/gi;
const BEARER = /\b(bearer[ \t]+)([A-Za-z0-9._~+/=-]{8,})/gi;
const URL_USERINFO = /:\/\/([^\s/?#"'<>]+)@/g;
const SLACK_WEBHOOK = /(hooks\.slack\.com\/services\/)[A-Za-z0-9/]{20,}/g;
const JWT = /(?:(?<![\w-])|(?<=\\[nrt]))eyJ[\w-]+\.[\w-]+\.[\w-]*(?:\.[\w-]+)*/g;

const KNOWN_TOKENS = new RegExp(
  // Not glued to a preceding word, though a literal "\n", "\r" or "\t" is fine.
  String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))(?:` +
    [
      /sk-[\w-]{16,}/, // OpenAI, Anthropic
      /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/, // Stripe
      /whsec_[A-Za-z0-9]{16,}/,
      /gh[pousr]_[A-Za-z0-9]{16,}/, // GitHub
      /github_pat_\w{20,}/,
      /glpat-[\w-]{16,}/, // GitLab
      /(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}/, // Slack
      /(?:AKIA|ASIA)[A-Z0-9]{16}/, // AWS
      /AIza[\w-]{30,}/, // Google
      /ya29\.[\w-]{20,}/,
      /GOCSPX-[\w-]{20,}/,
      /npm_[A-Za-z0-9]{30,}/,
      /pypi-[\w-]{40,}/,
      /hf_[A-Za-z0-9]{30,}/, // Hugging Face
      /SG\.[\w-]{16,}\.[\w-]{16,}/, // SendGrid
    ].map((pattern) => pattern.source).join('|') +
    ')',
  'g',
);

// name, then a separator: `x=`, `x: `, `"x": `, `env["x"] = `, `x := `
const ASSIGNMENT = /(?<![\w.-])([\w.-]+)((?:\\?["'`])?\]?[ \t]*(:=|=>|={1,3}|:(?!:))[ \t]*)/g;
const SECRET_FLAG =
  /(?<![\w-])--(?:password|passwd|token|secret|api-?key|client-secret|access-token|auth-token)[ \t]+/gi;
const USER_PASSWORD_FLAG = /(?<![\w-])(?:-u|--user)[ \t]+["']?([^\s:"']+):/g;
const SECRET_NAME =
  /(?:password|passwd|pwd|passphrase|secret|secretkey|token|apikey|accesskey|accountkey|privatekey|authkey|signingkey|encryptionkey|credentials?|authorization)$/;

const QUOTED_VALUE =
  /\\"([^"\\\r\n]*)\\"|"([^"\\\r\n]*(?:\\.[^"\\\r\n]*)*)"|'([^'\\\r\n]*(?:\\.[^'\\\r\n]*)*)'|`([^`\\\r\n]*)`/y;
const BARE_VALUE = /[^\s"'`]+/y;
const NEXT_PAIR = /[&;,](?=[A-Za-z_][\w.-]*=)/; // query and connection strings
const MORE_WORDS = /[ \t]+[A-Za-z]/y;

const NOT_SECRETS =
  /^(?:null|nil|none|undefined|true|false|string|str|number|boolean|bearer|basic|token|apikey|required|optional|await|new|yield|\*+|x+|\.+)$/i;
// Closing brackets are optional because trailing punctuation gets trimmed.
const PLACEHOLDER = /^(?:\$\{?[A-Za-z_]\w*\}?|<[\w-]*>?|\{\{?[\w.]*\}{0,2}|%\w+%?)$/;
const CODE_REFERENCE =
  /^(?:(?:process\.env|os\.environ|import\.meta|req|this|self|config|env|ctx|options|args|params)[.[]|[A-Za-z_$][\w$.]*\()/;

const isHarmless = (value) =>
  value === '' ||
  value === REDACTED ||
  value === '[REDACTED' ||
  NOT_SECRETS.test(value) ||
  PLACEHOLDER.test(value);

/** Locates the value beginning at `at`, quoted or bare. */
function findValue(text, at) {
  QUOTED_VALUE.lastIndex = at;
  const quoted = QUOTED_VALUE.exec(text);
  if (quoted) {
    const width = quoted[1] !== undefined ? 2 : 1;
    return { start: at + width, end: QUOTED_VALUE.lastIndex - width, quoted: true };
  }

  // Skip over an opening quote that is never closed (truncated output).
  let start = at;
  if (text.startsWith('\\"', at)) start += 2;
  else if (text[at] === '"' || text[at] === "'" || text[at] === '`') start += 1;

  BARE_VALUE.lastIndex = start;
  const bare = BARE_VALUE.exec(text);
  if (!bare) return null;
  const next = bare[0].search(NEXT_PAIR);
  let end = start + (next < 0 ? bare[0].length : next);
  while (end > start && ',;.)]}>\\'.includes(text[end - 1])) end -= 1;
  return { start, end, quoted: false };
}

/** Redacts the value following each `opener` match that `isSecret` accepts. */
function redactValues(text, opener, isSecret, wantsValue = () => true) {
  let out = '';
  let copied = 0;
  let match;
  opener.lastIndex = 0;
  while ((match = opener.exec(text)) !== null) {
    if (!wantsValue(match)) continue;
    const found = findValue(text, opener.lastIndex);
    if (!found) continue;
    const value = text.slice(found.start, found.end);
    if (!isHarmless(value) && isSecret(value, found, match)) {
      out += text.slice(copied, found.start) + REDACTED;
      copied = found.end;
    }
    opener.lastIndex = Math.max(opener.lastIndex, found.end);
  }
  return out + text.slice(copied);
}

function hasSecretName([, name]) {
  return SECRET_NAME.test(name.toLowerCase().replace(/[_.-]/g, '')) || /(?:^|[_.-])pass$/i.test(name);
}

function isAssignedSecret(text) {
  return (value, found, [, name, between, separator]) => {
    if (found.quoted) return true;
    if (separator === '=>' || separator === '==' || separator === '===') return false;
    if (CODE_REFERENCE.test(value)) return false;
    if (/^(?:OLD)?PWD$/.test(name) && value.startsWith('/')) return false; // shell cwd
    // `this.token = token`, `{ apiKey: apiKey }`
    if (between !== '=' && value.toLowerCase() === name.split('.').pop().toLowerCase()) return false;
    // Prose such as "bad token: signature has expired".
    if (separator === ':' && /^[A-Za-z]+$/.test(value)) {
      MORE_WORDS.lastIndex = found.end;
      if (MORE_WORDS.test(text)) return false;
    }
    return true;
  };
}

function redact(input) {
  let text = redactPrivateKeys(input);

  text = text.replace(AUTH_HEADER, (all, lead, token) =>
    isHarmless(token) || /^[${<%]/.test(token) ? all : lead + REDACTED);

  text = text.replace(BEARER, (all, lead, token) =>
    // Leave prose like "bearer authentication" alone.
    /\d/.test(token) || /[a-z][A-Z]/.test(token) || token.length >= 24 ? lead + REDACTED : all);

  text = text.replace(URL_USERINFO, (all, userinfo) => {
    const colon = userinfo.indexOf(':');
    if (colon >= 0) {
      return isHarmless(userinfo.slice(colon + 1))
        ? all
        : `://${userinfo.slice(0, colon)}:${REDACTED}@`;
    }
    return userinfo.length >= 20 && /\d/.test(userinfo) ? `://${REDACTED}@` : all;
  });

  text = text
    .replace(SLACK_WEBHOOK, `$1${REDACTED}`)
    .replace(JWT, REDACTED)
    .replace(KNOWN_TOKENS, (token) =>
      token.startsWith('sk-') && !/\d/.test(token) ? token : REDACTED);

  text = redactValues(text, ASSIGNMENT, isAssignedSecret(text), hasSecretName);
  text = redactValues(text, SECRET_FLAG, (value) => !value.startsWith('-'));
  return redactValues(text, USER_PASSWORD_FLAG, (value, _found, [, user]) =>
    !(/^\d+$/.test(user) && /^\d+$/.test(value))); // `docker -u 1000:1000`
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers get copies, so nothing they do to a result can change the queue.
const view = ({ id, task, prompt, status, worker, messages }) => ({
  id, task, prompt, status, worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const items = new Map();
  const waiting = new Set(); // in the order added
  const latestByTask = new Map();
  let paused = false;

  // Expiry is applied lazily, whenever an item is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt > EXPIRY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return refuse('task is required');
      if (isBlank(prompt)) return refuse('prompt is required');

      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous);
        if (status === 'waiting' || status === 'taken') {
          return refuse(`task already has a ${status} item`);
        }
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is required');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, input) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item was not taken');
      if (worker !== record.worker) return refuse('item belongs to another worker');

      const { text, outcome, key } = input ?? {};
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      // An empty key counts as no key, so it can't silently swallow later reports.
      if (key && record.keys.has(key)) return ok();

      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      const hasText = !isBlank(text);
      if (!hasText && outcome == null) return refuse('text or outcome is required');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'cancelled';
      waiting.delete(record);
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
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
```

# Build 4

```
// work-queue.js
import { randomUUID } from 'node:crypto';

// Choices made where the spec leaves room:
// - A waiting item expires once it is 24 hours old (elapsed >= 24h). Taken items never expire.
// - Expiry is checked lazily at the start of every call, so no timers are needed.
// - An empty or whitespace-only task is refused, because task is the key for the one-at-a-time rule.
// - poll() returns waiting items oldest first, and an empty array while paused.
// - pause() holds hand-out only: take() is refused and poll() is empty. add(), report() and cancel()
//   keep working so in-flight work can finish.
// - Only the worker holding an item can report on it, and only after it was taken.
// - A key is recorded only when its report is accepted, so refused reports can be retried.
// - Every object returned is a fresh copy, so callers cannot change queue state by mutating results.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Each entry is [pattern, replacement].
const CREDENTIAL_PATTERNS = [
  // PEM private keys. An unterminated block is redacted through the end of the text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // Password inside a URL: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+@/gi, `$1${REDACTED}@`],

  // Bearer headers: keep the scheme word, redact the token
  [/\b(Bearer)\s+[A-Za-z0-9._~+\/=-]+/gi, `$1 ${REDACTED}`],

  // Well-known key and token formats
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}/g, REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, REDACTED],

  // Assignments such as password=..., "token": "...", api_key: ...
  // The name and separator are kept; the value is redacted.
  [
    /((?<![A-Za-z0-9])(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&,;]+)/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const nonBlank = (value) => typeof value === 'string' && value.trim() !== '';
const refuse = (reason) => ({ ok: false, reason });

// Public copy of an internal record. Internal bookkeeping fields are not exposed.
const view = (rec) => ({
  id: rec.id,
  task: rec.task,
  prompt: rec.prompt,
  status: rec.status,
  worker: rec.worker,
  messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
});

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, for every item ever added (never removed)
  const live = new Map(); // task -> record, only while the item is waiting or taken
  let paused = false;

  // Moves a record out of its live status and drops it from the per-task index.
  const settle = (rec, status) => {
    rec.status = status;
    if (live.get(rec.task) === rec) live.delete(rec.task);
  };

  // Expires waiting items that have gone 24 hours without being taken.
  const sweep = (t) => {
    for (const rec of [...live.values()]) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        settle(rec, 'expired');
      }
    }
  };

  return {
    add(input) {
      const t = now();
      sweep(t);

      const { task, prompt } = input ?? {};
      if (!nonBlank(task)) return refuse('task required');
      if (!nonBlank(prompt)) return refuse('prompt required');

      const current = live.get(task);
      if (current) return refuse(`task already ${current.status}`);

      const rec = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      };
      records.set(rec.id, rec);
      live.set(task, rec);
      return { ok: true, id: rec.id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...live.values()].filter((rec) => rec.status === 'waiting').map(view);
    },

    take(id, worker) {
      sweep(now());

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (!nonBlank(worker)) return refuse('worker required');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
      if (paused) return refuse('paused');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (!nonBlank(worker)) return refuse('worker required');
      if (rec.worker === null) return refuse('item was never taken');
      if (worker !== rec.worker) return refuse('not the worker holding this item');

      const { text, outcome, key } = opts ?? {};

      if (key !== undefined && key !== null) {
        if (!nonBlank(key)) return refuse('key must be a non-empty string');
        // A retry of a report already recorded on this item changes nothing.
        if (rec.keys.has(key)) return { ok: true };
      }

      if (text !== undefined && text !== null && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome !== undefined && outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }

      const hasText = nonBlank(text);
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (!hasText && !hasOutcome) return refuse('report needs text or outcome');

      if (key !== undefined && key !== null) rec.keys.add(key);
      if (hasText) rec.messages.push({ text: redact(text), at: t });
      // The first outcome stands: only a taken item takes its status from a report.
      if (hasOutcome && rec.status === 'taken') settle(rec, outcome);

      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

      settle(rec, 'cancelled');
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
      const rec = records.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```
