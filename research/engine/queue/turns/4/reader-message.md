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
- GitHub tokens are redacted whole, however short the fragment, including the newer form that has a JSON Web Token embedded after the prefix.
- Recognised credentials include GitHub, GitLab, npm, Slack, OpenAI, Anthropic, Stripe, AWS and Google keys, JSON Web Tokens, and Basic as well as Bearer authorization headers.
- An assigned value is redacted when the setting's name ends in password, passwd, secret, token, or API, access, private or secret key, in any letter case and with any prefix, such as `DB_PASSWORD` or `AWS_SECRET_ACCESS_KEY`.
- Short values are left alone so ordinary wording survives: an assigned value is redacted only from 8 characters and a bearer token only from 16.
- Private key blocks of every kind, including PGP, are redacted whole, and one with no end line is redacted through to the end of the text.
- An empty or whitespace-only report text still counts as text: the report is accepted and the message is recorded.
- A task name may be empty or blank; it is accepted and treated like any other task name.
- Task and worker names are kept and compared exactly as given, so names that differ only in surrounding spaces are different.
- Only the secret itself is replaced; the word `Bearer`, the setting's name, and a URL's user name and host stay readable.
- An item expires as soon as 24 hours have passed, so at exactly 24 hours it can no longer be taken.
- Apart from GitHub tokens, text that starts like a key but is too short to be a real one, such as `sk-learn` or `npm_config`, is left alone.
- A Basic credential is redacted however short it is, but only in an `Authorization:` header; the word "basic" in ordinary prose is left alone.
- The words of a key setting's name must be run together or joined by `_` or `-`, as in `apikey` or `api-key`; a setting named just `api`, or "api key" written with a space, is not redacted.
- A retry with an already recorded key is accepted even if it carries neither text nor an outcome.
- Stripe secret and restricted keys are redacted, but publishable keys (`pk_`) are left alone.
- A GitHub token starting `ghp_` is redacted even when it directly follows other letters or digits.
- An assigned value ends at the first space, quote, comma, semicolon or parenthesis, even inside quotes; an `&` does not end it, so whatever follows the `&` is redacted too.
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
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// Applied in order: whole blocks first, then provider tokens, then header and URL
// credentials, then assigned values last so they see already-redacted text.
const REDACTIONS = [
  // Private key blocks of any kind (PEM, OpenSSH, PGP). With no END line, run to end of text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi, REDACTED],

  // GitHub tokens: any length after the prefix, may embed a JWT (dot-separated),
  // and may directly follow other letters or digits (no boundary required).
  [/gh[pousr]_[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*|github_pat_[A-Za-z0-9_]+/g, REDACTED],

  // GitLab personal access tokens
  [/glpat-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm tokens
  [/npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack tokens
  [/xox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],

  // OpenAI (sk-...) and Anthropic (sk-ant-...) keys
  [/\bsk-(?:ant-|proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe secret and restricted keys (publishable pk_ keys are left alone)
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],

  // Google API keys
  [/AIza[0-9A-Za-z_-]{35}/g, REDACTED],

  // AWS access key IDs (secret keys are caught by the assignment rule)
  [/(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],

  // JSON Web Tokens
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Basic authorization headers, any length
  [/(Authorization:\s*Basic\s+)[A-Za-z0-9+\/=]+/gi, `$1${REDACTED}`],

  // Bearer tokens, from 16 characters
  [/(\bBearer\s+)[A-Za-z0-9._~+\/=-]{16,}/gi, `$1${REDACTED}`],

  // Passwords in URLs: keep scheme, user name and host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]*:)([^\s@\/]+)(?=@)/gi, `$1${REDACTED}`],
];

// Assigned values, e.g. DB_PASSWORD=..., "api-key": "...", AWS_SECRET_ACCESS_KEY=...
// The setting name must end in one of the credential words; the value ends at
// whitespace, quote, comma, semicolon or parenthesis. Values under 8 chars are kept.
const ASSIGNED = /([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)([^\s"',;()]+)/gi;

function redact(text) {
  let out = text;
  for (const [re, replacement] of REDACTIONS) {
    out = out.replace(re, replacement);
  }
  out = out.replace(ASSIGNED, (match, lead, value) =>
    value.length >= 8 ? lead + REDACTED : match
  );
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string' && s.trim() !== '';

  // Public copy of a record, so callers cannot mutate internal state.
  const view = (r) => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map((m) => ({ ...m })),
  });

  // Expire waiting items that have passed their 24-hour window.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return fail('task must be a string');
    if (!isText(prompt)) return fail('missing prompt');
    for (const r of items.values()) {
      if (r.task === task && (r.status === 'waiting' || r.status === 'taken')) {
        return fail('task already active');
      }
    }
    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  // Waiting items, oldest first. Nothing is offered while paused.
  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()].filter((r) => r.status === 'waiting').map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return fail('missing worker');
    const r = items.get(id);
    if (!r) return fail('not found');
    if (paused) return fail('paused');
    if (r.status !== 'waiting') return fail('not waiting');
    r.status = 'taken';
    r.worker = worker;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    if (!isText(worker)) return fail('missing worker');
    const r = items.get(id);
    if (!r) return fail('not found');
    if (r.worker === null) return fail('not taken');
    if (r.worker !== worker) return fail('not the worker');

    if (key != null && typeof key !== 'string') return fail('bad key');
    // A retry with a recorded key changes nothing, whatever it carries.
    if (key != null && r.keys.has(key)) return { ok: true };

    if (text != null && typeof text !== 'string') return fail('bad text');
    if (outcome != null && !OUTCOMES.has(outcome)) return fail('bad outcome');

    const hasText = text != null;
    const hasOutcome = outcome != null;
    if (!hasText && !hasOutcome) return fail('nothing to report');

    if (hasText) {
      r.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands; later outcomes only add messages.
    if (hasOutcome && r.status === 'taken') {
      r.status = outcome;
    }
    if (key != null) r.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = items.get(id);
    if (!r) return fail('not found');
    if (r.status !== 'waiting') return fail('not waiting');
    r.status = 'cancelled';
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
    const r = items.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

# Build 2

```
// work-queue.js: an in-memory queue of prompts for coding agents.
//
// Choices where the spec left room:
// - Item ids are strings from a counter: "1", "2", ...
// - While paused, poll() returns [] and take() refuses. add, report, cancel and expiry keep working.
// - Expiry is applied at the start of every call, so get() and poll() never show a stale status.
// - Blank checks use trim() only to decide emptiness. Stored and compared values are never trimmed.
// - Redaction applies an ordered list of patterns: whole blocks first, then headers, URL passwords,
//   token formats, and assignments last.
// - Wrong argument types are refused with a reason rather than thrown.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Each entry is [pattern, replacement]. Order matters: whole key blocks go first so their
// contents are not partly matched, and assignments go last.
const SECRET_PATTERNS = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...). With no END line, redact to end of text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi, REDACTED],

  // GitHub tokens of any length, with no leading boundary. The newer form can carry a JWT
  // after the prefix, so dotted segments are included.
  [/(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, REDACTED],

  // Basic credentials of any length, only inside an Authorization: header.
  [/(\bAuthorization[ \t]*:[ \t]*Basic[ \t]+)[A-Za-z0-9+\/=._~-]+/gi, '$1' + REDACTED],

  // Bearer tokens of 16 or more characters. The scheme word stays readable.
  [/(\bBearer[ \t]+)[A-Za-z0-9._~+\/=-]{16,}/gi, '$1' + REDACTED],

  // Passwords in URLs: scheme://user:password@host. The user name and host stay readable.
  [/((?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/]+(?=@)/g, '$1' + REDACTED],

  // Slack tokens and app tokens.
  [/(?<![A-Za-z0-9])(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}/g, REDACTED],

  // GitLab personal access tokens.
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm access tokens. "npm_config" is too short and is left alone.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Stripe secret and restricted keys. Publishable pk_ keys are left alone.
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],

  // OpenAI and Anthropic keys. "sk-learn" is too short and is left alone.
  [/(?<![A-Za-z0-9])sk-(?:(?:ant|proj|svcacct|admin)-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Google API keys.
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35,}/g, REDACTED],

  // JSON Web Tokens: three dot-separated base64url segments, the first starting with eyJ.
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Assigned secrets: NAME=value, NAME: value, "NAME": "value".
  // The name must end in a secret word, joined as one token. The value runs to the first space,
  // quote, comma, semicolon or parenthesis, and is redacted only from 8 characters.
  // The (?<!\/\/) guard keeps a URL user name such as "token" in "https://token:..." readable.
  [/(?<![A-Za-z0-9_.-])(?<!\/\/)([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s'",;()]{8,}/gi, '$1' + REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function refuse(reason) {
  return { ok: false, reason };
}

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record; insertion order is queue order
  let counter = 0;
  let paused = false;

  // Brings statuses up to date. Only waiting items expire, and only once 24 hours have passed.
  const sweep = () => {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
    return t;
  };

  // Copies a record so callers cannot change queue state through what they hold.
  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add(input) {
      const { task, prompt } = input || {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') {
        return refuse('prompt must be a non-blank string');
      }

      const t = sweep();
      for (const rec of items.values()) {
        if (rec.task !== task) continue;
        if (rec.status === 'waiting') return refuse('task already waiting');
        if (rec.status === 'taken') return refuse('task already in progress');
      }

      counter += 1;
      const id = String(counter);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const rec of items.values()) {
        if (rec.status === 'waiting') waiting.push(snapshot(rec));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');
      if (isBlank(worker)) return refuse('worker must be a non-blank string');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
      if (paused) return refuse('queue is paused');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, payload) {
      const t = sweep();
      const { text, outcome, key } = payload || {};
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');

      const hasKey = key !== undefined && key !== null;
      if (hasKey) {
        if (typeof key !== 'string') return refuse('key must be a string');
        // A retry changes nothing, whatever its text or outcome.
        if (rec.keys.has(key)) return { ok: true };
      }

      if (rec.worker === null) return refuse('item was not taken');
      if (rec.worker !== worker) return refuse('item is held by another worker');

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      if (hasText) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands: only a taken item takes its status from a report.
      if (hasOutcome && rec.status === 'taken') {
        rec.status = outcome;
      }
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
      rec.status = 'cancelled';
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
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```

# Build 3

```
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MASK = '[REDACTED]';

// Not preceded by a letter or digit, unless that is the tail of an escaped \n, \r or \t.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`;
const startsWord = (source) => new RegExp(START + source, 'g');

// Private key blocks. With no end line, everything to the end of the text goes.
const PEM = /-{4,5} ?BEGIN [^\r\n-]{0,80}?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [^\r\n-]{0,80}?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}|$)/g;
const PUTTY = /PuTTY-User-Key-File-\d[\s\S]*?(?:Private-(?:MAC|Hash):[ \t]*[0-9a-fA-F]+|$)/g;

// ghp_ and github_pat_ match anywhere. The other prefixes occur inside words
// ("laughs_"), so they need a word start or a long unbroken body.
const GITHUB = new RegExp(
  '(?:ghp_|github_pat_|' +
    `${START}gh[ousr]_|gh[ousr]_(?=[A-Za-z0-9]{30}))` +
    '([A-Za-z0-9_-]+)' +
    String.raw`((?:\.(?!gh[pousr]_|github_pat_)[A-Za-z0-9_-]+)*)`,
  'g',
);

const KEY_PATTERNS = [
  // JSON Web Tokens (signed or encrypted)
  startsWord(String.raw`eyJ[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*){2,4}`),
  // GitLab
  startsWord(String.raw`(?:glpat|gloas|gldt|glrtr?|glcbt|glptt|glft|glimt|glagent|glsoat|glffct)-[A-Za-z0-9_-]{20,}(?:\.[a-z0-9]{2}\.[a-z0-9]{7,})?`),
  startsWord('GR1348941[A-Za-z0-9_-]{20,}'),
  // npm
  startsWord('npm_[A-Za-z0-9]{30,}'),
  // Slack
  startsWord(String.raw`(?:xoxe\.)?xox[abeoprs]-[A-Za-z0-9-]{10,}`),
  startsWord('xapp-[0-9]-[A-Za-z0-9-]{10,}'),
  // Stripe secret, restricted and webhook keys (not pk_)
  startsWord('(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}'),
  startsWord('whsec_[A-Za-z0-9]{24,}'),
  // AWS access key ids
  /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // Google
  startsWord('AIza[A-Za-z0-9_-]{30,}'),
  startsWord('GOCSPX-[A-Za-z0-9_-]{20,}'),
  startsWord(String.raw`ya29\.[A-Za-z0-9_-]{20,}`),
];

// OpenAI and Anthropic. A digit or capital is required so long slugs survive.
const SK_KEY = startsWord('sk-[A-Za-z0-9_-]{20,}');

const SLACK_WEBHOOK = /(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9_/-]{20,}/g;
const BASIC = /(Authorization(?:\\?["'])?[ \t]*:[ \t]*(?:\\?["'])?Basic[ \t]+)[A-Za-z0-9+/_-]+={0,2}/gi;
const BEARER = /(\bBearer[ \t]+)[A-Za-z0-9._~+/=-]{15,}[A-Za-z0-9_~+/=-]/gi;
const URL_PASSWORD = /(:\/\/[^\s/?#:@"']*:)[^\s/?#"']+(?=@)/g;

// Matching only the end of the setting's name allows any prefix.
const ASSIGNMENT = /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\?["'`])?\]?[ \t]*(?:=>|:=|===?|!==?|[:=])[ \t]*(?:\\?["'`])?)([^\s"'`,;()]{8,})/gi;

function redact(input) {
  let text = input.replace(PEM, MASK).replace(PUTTY, MASK);

  // Dotted parts belong to the token only when a JWT is embedded in it.
  text = text.replace(GITHUB, (_, body, tail) =>
    body.includes('eyJ') ? MASK : MASK + tail);

  for (const pattern of KEY_PATTERNS) text = text.replace(pattern, MASK);

  return text
    .replace(SK_KEY, (key) => (/[A-Z0-9]/.test(key) ? MASK : key))
    .replace(SLACK_WEBHOOK, `$1${MASK}`)
    .replace(BASIC, `$1${MASK}`)
    .replace(BEARER, `$1${MASK}`)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(ASSIGNMENT, (match, lead, value, offset, whole) => {
      // Keep the backslash of an escaped closing quote, as in JSON inside a string.
      const next = whole[offset + match.length];
      const escaped = value.endsWith('\\') && (next === '"' || next === "'");
      const secret = escaped ? value.slice(0, -1) : value;
      if (secret.length < 8) return match;
      return lead + MASK + (escaped ? '\\' : '');
    });
}

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map();      // id -> record, in order of addition
  const waiting = new Set();    // records that may still be taken or expire
  const activeTasks = new Map(); // task -> record that is waiting or taken
  let nextId = 1;
  let paused = false;

  function close(record, status) {
    record.status = status;
    waiting.delete(record);
    activeTasks.delete(record.task);
  }

  function expireIfDue(record, time) {
    if (record.status === 'waiting' && time - record.addedAt >= EXPIRY_MS) {
      close(record, 'expired');
    }
  }

  function find(id) {
    const record = items.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const current = activeTasks.get(task);
      if (current) expireIfDue(current, time);
      if (activeTasks.has(task)) return refuse('task already queued');

      const record = {
        id: `item-${nextId++}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        keys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      activeTasks.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      const time = now();
      for (const record of waiting) expireIfDue(record, time);
      return paused ? [] : Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is empty');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item not taken by this worker');
      }

      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasKey && record.keys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('empty report');

      // Build the message first, so a failure leaves the item unchanged.
      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && record.status === 'taken') close(record, outcome);
      if (hasKey) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      close(record, 'cancelled');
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
const LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule looks at the original text and returns the [start, end) ranges
// that hold secrets. The ranges are merged and replaced in one pass, so no rule
// can hide part of a secret from another.
// ---------------------------------------------------------------------------

// Not glued to a preceding word, though "\n"-style and "%3D"-style escapes are allowed.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=%[0-9A-Fa-f]{2}))`;
const atStart = (pattern) => new RegExp(`${START}(?:${pattern.source})`, 'g');

const TOKEN_PATTERNS = [
  // GitHub, including the form with a JSON Web Token after the prefix.
  /github_pat_\w+/g,
  /ghp_[\w-]+(?:\.[\w-]+)*/g,
  atStart(/gh[ousr]_[\w-]+(?:\.[\w-]+)*/),
  // Glued to other text, require a realistic body so "highs_and_lows" survives.
  /gh[ousr]_(?:\d+_)?(?:eyJ|[A-Za-z0-9]{16})[\w-]*(?:\.[\w-]+)*/g,
  // GitLab
  atStart(/gl(?:pat|oas|dt|rtr|rt|cbt|ptt|ft|imt|agent|soat|ffct)-[\w-]{16,}(?:\.[\w-]+)*/),
  atStart(/GR1348941[\w-]{16,}/),
  // npm
  atStart(/npm_[A-Za-z0-9]{30,}/),
  // Slack
  atStart(/(?:xoxe\.)?xox[abeoprs]-[A-Za-z0-9-]{10,}/),
  atStart(/xapp-[A-Za-z0-9-]{16,}/),
  // OpenAI, Anthropic and compatible
  atStart(/sk-(?:ant|proj|svcacct|admin|None|or-v1)-[\w-]{20,}/),
  atStart(/sk-[A-Za-z0-9]{20,}/),
  // Stripe (publishable pk_ keys are deliberately not listed)
  atStart(/[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/),
  atStart(/whsec_[A-Za-z0-9+/=]{24,}/),
  // AWS access key ids
  atStart(/(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Za-z0-9])/),
  // Google
  atStart(/AIza[\w-]{30,}/),
  atStart(/ya29\.[\w-]{20,}/),
  atStart(/GOCSPX-[\w-]{20,}/),
  atStart(/1\/\/0[\w-]{30,}/),
  // JSON Web Tokens (signed, unsigned or encrypted)
  atStart(/eyJ[\w-]{5,}\.[\w-]*\.[\w-]*(?:\.[\w-]+){0,2}/),
];

const KEY_BLOCKS = [
  [
    /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g,
    /-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g,
  ],
  [/PuTTY-User-Key-File-\d+:/g, /Private-MAC: ?[0-9A-Fa-f]+/g],
];

const SLACK_WEBHOOK = /hooks\.slack\.com\/(?:services|workflows|triggers)\/([\w/+-]{20,})/gd;
const BASIC_HEADER =
  /authorization(?:\\*["'`])?\]?[ \t]*[:=][ \t]*(?:\\*["'`])?basic[ \t]+([A-Za-z0-9+/_=-]+)/gid;
const BEARER_PREFIX = /(?<![A-Za-z])bearer[ \t]+/gi;
const BEARER_VALUE = /[^\s"'`,;<>()[\]{}\\]+/y;
const URL_PASSWORD = /:\/\/[^\s/?#:@"'`<>]*:([^\s/"'`<>]+)@/gd;
const URL_AUTHORITY = /:\/\/[^\s/?#;"'`<>]*/g;
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\*["'`])?\]?[ \t]*(:=|=>|=(?!=)|:(?!:))[ \t]*(?:\\*["'`])?/gi;
const ASSIGNED_VALUE = /[^\s"'`,;()]+/y;

function valueEnd(pattern, text, start) {
  pattern.lastIndex = start;
  return pattern.test(text) ? pattern.lastIndex : start;
}

function findTokens(text, spans) {
  for (const pattern of TOKEN_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  for (const pattern of [SLACK_WEBHOOK, BASIC_HEADER]) {
    for (const match of text.matchAll(pattern)) spans.push(match.indices[1]);
  }
}

function findKeyBlocks(text, spans) {
  for (const [begin, end] of KEY_BLOCKS) {
    let from = 0;
    for (;;) {
      begin.lastIndex = from;
      const opening = begin.exec(text);
      if (!opening) break;
      end.lastIndex = begin.lastIndex;
      // With no end line, everything that follows is treated as key material.
      from = end.test(text) ? end.lastIndex : text.length;
      spans.push([opening.index, from]);
    }
  }
}

function findBearerTokens(text, spans) {
  for (const match of text.matchAll(BEARER_PREFIX)) {
    const start = match.index + match[0].length;
    let end = valueEnd(BEARER_VALUE, text, start);
    while (end > start && '.!?:*'.includes(text[end - 1])) end -= 1; // sentence punctuation
    if (end - start >= 16 && text[start] !== '$') spans.push([start, end]);
  }
}

function findUrlPasswords(text, spans) {
  for (const match of text.matchAll(URL_PASSWORD)) {
    // "host:8080?email=a@b" is a port and a query, not a password.
    if (!/^\d*[?#]/.test(match[1])) spans.push(match.indices[1]);
  }
}

function findAssignments(text, spans) {
  const authorities = Array.from(text.matchAll(URL_AUTHORITY), (m) => [m.index, m.index + m[0].length]);
  let next = 0;
  let end = 0;
  for (const match of text.matchAll(ASSIGNMENT)) {
    while (next < authorities.length && authorities[next][1] <= match.index) next += 1;
    // Inside a URL, "name:value" is user:password or host:port. The URL rule
    // handles passwords and keeps the host readable.
    if (match[1] === ':' && next < authorities.length && match.index >= authorities[next][0]) continue;

    const start = match.index + match[0].length;
    // A value starting inside the previous one ends at the same place.
    if (start >= end) end = valueEnd(ASSIGNED_VALUE, text, start);

    let stop = end;
    if (`"'\``.includes(text[stop] || ' ')) {
      while (stop > start && text[stop - 1] === '\\') stop -= 1; // escaped closing quote
    }
    if (stop - start >= 8) spans.push([start, stop]);
  }
}

function redact(text) {
  const spans = [];
  findTokens(text, spans);
  findKeyBlocks(text, spans);
  findBearerTokens(text, spans);
  findUrlPasswords(text, spans);
  findAssignments(text, spans);
  spans.sort((a, b) => a[0] - b[0]);

  const parts = [];
  let copied = 0;
  for (let i = 0; i < spans.length; ) {
    const [start] = spans[i];
    let [, end] = spans[i];
    for (i += 1; i < spans.length && spans[i][0] <= end; i += 1) {
      end = Math.max(end, spans[i][1]);
    }
    parts.push(text.slice(copied, start), REDACTED);
    copied = end;
  }
  parts.push(text.slice(copied));
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

function snapshot({ id, task, prompt, status, worker, messages }) {
  return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
}

export function createQueue({ now }) {
  const items = new Map(); // every item ever added
  const waiting = new Set(); // ids, oldest first
  const active = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  function expireIfDue(item) {
    if (item.status === 'waiting' && now() - item.addedAt >= LIFETIME_MS) {
      item.status = 'expired';
      waiting.delete(item.id);
      active.delete(item.task);
    }
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item && expireIfDue(item);
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isFilled(prompt)) return refuse('prompt is empty');
      if (active.has(task)) expireIfDue(items.get(active.get(task)));
      if (active.has(task)) return refuse('task already queued');

      const id = String(items.size + 1);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      waiting.add(id);
      active.set(task, id);
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...waiting]
        .map((id) => find(id))
        .filter((item) => item.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (!isFilled(worker)) return refuse('worker is empty');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      if (paused) return refuse('queue is paused');

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(id);
      return ok({ item: snapshot(item) });
    },

    report(id, worker, details) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.worker === null || item.worker !== worker) return refuse('not taken by this worker');

      const { text, outcome, key } = details ?? {};
      const hasKey = key !== undefined && key !== null;
      // A retry is accepted before its contents are even looked at.
      if (hasKey && item.keys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') return refuse('unknown outcome');
      if (!hasText && !hasOutcome) return refuse('empty report');

      if (hasText) item.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && item.status === 'taken') {
        item.status = outcome;
        active.delete(item.task);
      }
      if (hasKey) item.keys.add(key);
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'cancelled';
      waiting.delete(id);
      active.delete(item.task);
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
      return item ? snapshot(item) : null;
    },
  };
}
```
