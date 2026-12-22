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
// In-memory queue of prompts for coding agents, with a record of what each
// worker reported. All methods are synchronous and refuse with
// { ok: false, reason } instead of throwing.

import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Private key blocks of any kind (RSA, EC, OpenSSH, PGP, ...). Redacted whole.
// A block with no END line runs through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// Token formats. Order matters: GitHub runs first so that a JWT embedded
// after a GitHub prefix is removed along with the rest of that token.
const TOKEN_PATTERNS = [
  // GitHub, including the newer form with a JWT after the prefix.
  // No minimum length: any fragment after the prefix is redacted whole.
  /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, // Stripe
  /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI and Anthropic (sk-ant-...)
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google API key
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g, // JSON Web Token
];

// "Bearer <token>": only the token is replaced, and only from 16 characters.
const BEARER = /\b(bearer\s+)([A-Za-z0-9._~+\/-]{16,}=*)/gi;

// "Authorization: Basic <base64>": only the credential is replaced.
const BASIC_HEADER =
  /\b(authorization["']?\s*[:=]\s*["']?basic\s+)([A-Za-z0-9+\/]+=*)/gi;

// scheme://user:password@host: only the password is replaced.
const URL_PASSWORD = /\b((?:[a-z][a-z0-9+.-]*):\/\/[^\s:\/@]*:)([^\s\/@]+)@/gi;

// Assigned settings whose name ends in password, passwd, secret, token,
// API, access key, private key or secret key (any case, any prefix).
// Values are matched bare, in double quotes or in single quotes.
const SETTING_VALUE = new RegExp(
  '([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api(?:[_. -]?key)?|' +
    'access[_. -]?key|private[_. -]?key|secret[_. -]?key))' +
    '(["\']?\\s*[=:]\\s*)' +
    '(?:"([^"\\n]*)"|\'([^\'\\n]*)\'|([^\\s"\',;&]+))',
  'gi'
);

function redactAssignments(text) {
  return text.replace(SETTING_VALUE, (match, name, sep, dq, sq, bare) => {
    const value = dq ?? sq ?? bare;
    // Short values are left alone so ordinary wording survives.
    if (value.length < 8) return match;
    if (dq !== undefined) return `${name}${sep}"${REDACTED}"`;
    if (sq !== undefined) return `${name}${sep}'${REDACTED}'`;
    return `${name}${sep}${REDACTED}`;
  });
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(BASIC_HEADER, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}@`);
  out = redactAssignments(out);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  // id -> { item, addedAt, keys }
  // `keys` holds the report keys already recorded on this item. It lives
  // outside the item so that the public item shape stays exactly as specified.
  const entries = new Map();

  // Choice: while paused, take refuses and poll returns nothing. Adding,
  // reporting and cancelling still work, and expiry keeps running on the clock.
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string' && s.trim() !== '';
  const isAbsent = (v) => v === undefined || v === null;

  // Expiry is applied lazily, from the clock, at the start of every method.
  // A waiting item expires once 24 hours have passed since it was added.
  function sweep(t) {
    for (const e of entries.values()) {
      if (e.item.status === 'waiting' && t - e.addedAt >= DAY_MS) {
        e.item.status = 'expired';
      }
    }
  }

  // Callers get copies, so they cannot change the queue's records.
  function copy(item) {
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
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isText(prompt)) return refuse('prompt must be a non-blank string');

      const t = now();
      sweep(t);

      // Task names are compared exactly as given. Blank task names are allowed.
      for (const e of entries.values()) {
        if (
          e.item.task === task &&
          (e.item.status === 'waiting' || e.item.status === 'taken')
        ) {
          return refuse('task already waiting or taken');
        }
      }

      const id = randomUUID();
      entries.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: t,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      const waiting = [];
      for (const e of entries.values()) {
        if (e.item.status === 'waiting') waiting.push(copy(e.item));
      }
      return waiting;
    },

    take(id, worker) {
      sweep(now());
      if (!isText(worker)) return refuse('worker must be a non-blank string');

      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (paused) return refuse('queue is paused');
      if (e.item.status !== 'waiting') return refuse(`item is ${e.item.status}`);

      e.item.status = 'taken';
      e.item.worker = worker;
      return { ok: true, item: copy(e.item) };
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      const t = now();
      sweep(t);

      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (!isText(worker)) return refuse('worker must be a non-blank string');

      // Only an item that a worker has taken can take reports.
      if (e.item.worker === null) return refuse(`item is ${e.item.status}`);
      if (worker !== e.item.worker) {
        return refuse('item is held by another worker');
      }

      const hasKey = !isAbsent(key);
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');

      // A retry of a recorded key changes nothing.
      if (hasKey && e.keys.has(key)) return { ok: true };

      const hasText = !isAbsent(text);
      if (hasText && typeof text !== 'string') return refuse('text must be a string');

      const hasOutcome = !isAbsent(outcome);
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }

      if (!hasText && !hasOutcome) return refuse('nothing to report');

      // Empty or whitespace-only text still counts as text.
      if (hasText) e.item.messages.push({ text: redact(text), at: t });

      // The first outcome stands. Later reports are recorded but do not
      // change the status.
      if (hasOutcome && e.item.status === 'taken') e.item.status = outcome;

      if (hasKey) e.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (e.item.status !== 'waiting') return refuse(`item is ${e.item.status}`);
      e.item.status = 'cancelled';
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
      const e = entries.get(id);
      return e ? copy(e.item) : null;
    },
  };
}
```

# Build 2

```
// work-queue.js
//
// In-memory queue of prompts for coding agents. Every method is synchronous and
// refuses with { ok: false, reason } rather than throwing.
//
// Choices where the definition was open:
// - pause() stops poll() from listing anything and stops take(). Adding, reporting,
//   cancelling and expiry continue, so a worker that already holds an item can finish it.
// - Expiry is applied at the start of every method, so an item past its 24 hours is
//   never listed, taken or cancelled, whichever method runs first.
// - Redaction is pattern based and errs towards redacting. Prefixed tokens are
//   redacted at any length. Assigned values need 8 characters and Bearer/Basic
//   credentials need 16, as the rules require.
// - Basic credentials use the same 16-character floor as Bearer.
// - In a URL's user:password@host, only the password is judged, so the user and host stay readable.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const MIN_ASSIGNED_VALUE = 8;
const MIN_AUTH_TOKEN = 16;

// ---------- redaction ----------

// Private key blocks of every kind (RSA, EC, OPENSSH, PGP, ...). With no END
// line, the block is redacted through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [^\n-]*PRIVATE KEY[^\n-]*-----[\s\S]*?(?:-----END [^\n-]*PRIVATE KEY[^\n-]*-----|$)/g;

// GitHub: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained (github_pat_).
// Redacted whole at any length, including dot-separated JWT segments after the prefix.
const GITHUB_TOKEN = /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g;

const PREFIXED_TOKENS = [
  /\bgl(?:pat|ptt|rt|dt|cbt|oas|soat|ffct|imt)-[A-Za-z0-9_-]+/g, // GitLab
  /\bnpm_[A-Za-z0-9]+/g,                                         // npm
  /\bxox[abposr]-[A-Za-z0-9-]+/g,                                // Slack
  /\bxapp-[A-Za-z0-9-]+/g,                                       // Slack app token
  /\bsk-[A-Za-z0-9_-]+/g,                                        // OpenAI (sk-, sk-proj-) and Anthropic (sk-ant-)
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g,                  // Stripe
  /\bwhsec_[A-Za-z0-9]+/g,                                       // Stripe webhook secret
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,                              // AWS access key ID
  /\bAIza[0-9A-Za-z_-]+/g,                                       // Google API key
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g,  // JSON Web Token
];

// Authorization headers: keep the scheme word, redact the credential.
const BEARER = /\b(Bearer\s+)([A-Za-z0-9._~+\/-]+=*)/gi;
const BASIC = /\b(Basic\s+)([A-Za-z0-9+\/]+=*)/gi;

// Passwords in URLs: scheme://user:password@host keeps the user and host.
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*):[^\s\/@]+@/gi;

// Assigned values where the setting name ends in password, passwd, secret, token,
// api, or api/access/private/secret key (any case, any prefix).
const ASSIGNED =
  /(\b[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api|(?:api|access|private|secret)[_ -]?key))(["']?\s*[=:]\s*["']?)([^\s"'&;,]+)/gi;

function redactAssigned(match, name, separator, value) {
  // A ':' separator followed by a value containing '@' is URL userinfo.
  // Judge only the part before '@' so the host stays readable.
  const at = separator.includes(":") ? value.indexOf("@") : -1;
  const secret = at === -1 ? value : value.slice(0, at);
  if (secret.length < MIN_ASSIGNED_VALUE) return match;
  const rest = at === -1 ? "" : value.slice(at);
  return `${name}${separator}${REDACTED}${rest}`;
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_TOKEN, REDACTED);
  for (const pattern of PREFIXED_TOKENS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(BEARER, (match, scheme, token) =>
    token.length >= MIN_AUTH_TOKEN ? scheme + REDACTED : match,
  );
  out = out.replace(BASIC, (match, scheme, token) =>
    token.length >= MIN_AUTH_TOKEN ? scheme + REDACTED : match,
  );
  out = out.replace(URL_PASSWORD, (match, head) => `${head}:${REDACTED}@`);
  out = out.replace(ASSIGNED, redactAssigned);
  return out;
}

// ---------- queue ----------

const isNonBlank = (s) => typeof s === "string" && s.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();   // id -> item, every item ever added (never removed)
  const waiting = new Map(); // id -> item, waiting items in add order
  const active = new Map();  // task -> item, the waiting or taken item for that task
  let sequence = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Moves an item to a final status and releases its task.
  function settle(item, status) {
    item.status = status;
    waiting.delete(item.id);
    if (active.get(item.task) === item) active.delete(item.task);
  }

  // Expires waiting items that have reached 24 hours. Taken items never expire.
  function sweep() {
    const t = now();
    for (const item of waiting.values()) {
      if (t - item.addedAt >= DAY_MS) settle(item, "expired");
    }
    return t;
  }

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
    const t = sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== "string") return refuse("task must be a string");
    if (!isNonBlank(prompt)) return refuse("prompt is empty");
    if (active.has(task)) return refuse("task already has an item in progress");

    const id = `item-${++sequence}`;
    const item = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      addedAt: t,
      outcome: null,
      keys: new Set(),
      messages: [],
    };
    items.set(id, item);
    waiting.set(id, item);
    active.set(task, item);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...waiting.values()].map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isNonBlank(worker)) return refuse("worker name is empty");
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (paused) return refuse("queue is paused");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    waiting.delete(id);
    return { ok: true, item: view(item) };
  }

  function report(id, worker, body) {
    const t = sweep();
    if (!isNonBlank(worker)) return refuse("worker name is empty");
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.worker !== worker) return refuse("item is not held by this worker");

    const text = body?.text ?? undefined;
    const outcome = body?.outcome ?? undefined;
    const key = body?.key ?? undefined;

    if (text !== undefined && typeof text !== "string") return refuse("text must be a string");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return refuse("outcome must be done or failed");
    }
    if (key !== undefined && typeof key !== "string") return refuse("key must be a string");
    if (text === undefined && outcome === undefined) {
      return refuse("report has neither text nor outcome");
    }

    // A retry of a recorded report changes nothing.
    if (key !== undefined && item.keys.has(key)) return { ok: true };

    if (text !== undefined) {
      item.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands; later ones are ignored.
    if (outcome !== undefined && item.outcome === null) {
      item.outcome = outcome;
      settle(item, outcome);
    }
    if (key !== undefined) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
    settle(item, "cancelled");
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
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

# Build 3

```
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MASK = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// An unfinished block (no END line) is redacted through to the end of the text.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [^\r\n-]*PRIVATE KEY[^\r\n-]*-{4,5}[\s\S]*?(?:-{4,5} ?END [^\r\n-]*PRIVATE KEY[^\r\n-]*-{4,5}|$)/g;
const PUTTY_KEY =
  /PuTTY-User-Key-File-\d:[\s\S]*?(?:Private-MAC: *[0-9a-fA-F]+|$)/g;

// The user name and host stay readable. The last "@" before the path ends the password.
const URL_PASSWORD = /(:\/\/[^\s/?#:@"'<>]*:)[^\s/?#"'<>]+(?=@)/g;

// Not glued to a preceding word, except after a literal "\n", "\r" or "\t".
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`;
const token = (body) => new RegExp(START + '(?:' + body + ')', 'g');

const TOKENS = [
  // GitHub: any fragment length, including dotted JWT forms.
  token(String.raw`(?:gh[pousr]|github_pat)_[\w-]+(?:\.[\w-]+)*`),
  // Long GitHub tokens are caught even when glued to other text.
  /(?:gh[pousr]_|github_pat_)[\w-]{20,}(?:\.[\w-]+)*/g,
  // JSON Web Tokens (signed, unsigned and encrypted).
  token(String.raw`eyJ[\w-]+\.[\w-]*\.[\w-]*(?:\.[\w-]+){0,2}`),
  // GitLab
  token(String.raw`(?:gl(?:pat|oas|dt|rt|rtr|cbt|ptt|ft|imt|soat|ffct|agent)-|GR1348941)[\w-]{8,}(?:\.[\w-]+)*`),
  // npm
  token(String.raw`npm_[A-Za-z0-9]{10,}`),
  // Slack
  token(String.raw`(?:xox[abposre](?:\.xox[bp])?|xapp)-[A-Za-z0-9-]{8,}`),
  // OpenAI and Anthropic
  token(String.raw`sk-[\w-]{16,}`),
  // Stripe
  token(String.raw`(?:(?:sk|rk)_(?:live|test)|whsec)_[A-Za-z0-9]{8,}`),
  // AWS access key IDs
  token(String.raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])`),
  // Google
  token(String.raw`AIza[\w-]{30,}|GOCSPX-[\w-]{10,}|ya29\.[\w-]{10,}`),
];

const SLACK_WEBHOOK = /(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[\w/-]+/g;

const BEARER = /(\bbearer[ \t]+)([^\s"'`,;<>\\]{16,})/gi;
const BASIC_HEADER =
  /(authorization(?:\\?["'])?[ \t]*[:=][ \t]*(?:\\?["'])?basic[ \t]+)[A-Za-z0-9+/_-]+={0,2}/gi;
const BARE_BASIC = /(\bbasic[ \t]+)([A-Za-z0-9+/]{8,}={0,2})/gi;

// Matches the end of a setting's name plus its separator; any prefix is allowed.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)(?:\\?["'`])?\]?[ \t]*(?::=|=>|===?|!==?|[:=])[ \t]*/gi;
const ESCAPED_QUOTED = /(\\["'])((?:(?!\1)[^\r\n])*)/y;
const QUOTED = /(["'`])((?:\\[^\r\n]|(?!\1)[^\\\r\n])*)/y;
const UNQUOTED = /[^\s"'`]+/y;
// Where an unquoted value gives way to the next setting (query strings, lists).
const NEXT_SETTING = /[,;&](?=[\w.-]{1,100}[=:])/;

function redactAssignments(text) {
  let out = '';
  let copied = 0;
  ASSIGNMENT.lastIndex = 0;
  while (ASSIGNMENT.exec(text) !== null) {
    let start = ASSIGNMENT.lastIndex;
    let value;

    ESCAPED_QUOTED.lastIndex = start;
    QUOTED.lastIndex = start;
    UNQUOTED.lastIndex = start;
    const quoted = ESCAPED_QUOTED.exec(text) ?? QUOTED.exec(text);
    if (quoted) {
      start += quoted[1].length;
      value = quoted[2];
    } else {
      const bare = UNQUOTED.exec(text);
      if (!bare) continue;
      value = bare[0].split(NEXT_SETTING, 1)[0];
      value = trimPunctuation(value);
    }

    if (value.length < 8 || value.startsWith(MASK)) continue;
    out += text.slice(copied, start) + MASK;
    copied = start + value.length;
    ASSIGNMENT.lastIndex = copied;
  }
  return out + text.slice(copied);
}

// A loop, not an end-anchored regex, so that long punctuation runs stay linear.
function trimPunctuation(value) {
  let end = value.length;
  while (end > 0 && '.,;:)]}'.includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

function redact(input) {
  let text = input
    .replace(PRIVATE_KEY, MASK)
    .replace(PUTTY_KEY, MASK)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(SLACK_WEBHOOK, `$1${MASK}`);

  for (const pattern of TOKENS) text = text.replace(pattern, MASK);

  text = text
    .replace(BASIC_HEADER, `$1${MASK}`)
    .replace(BARE_BASIC, (match, label, value) => {
      // Outside a header, require a decoded "user:password" so prose survives.
      const decoded = Buffer.from(value, 'base64').toString('utf8');
      return /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(decoded) ? label + MASK : match;
    })
    .replace(BEARER, (match, label, value) => {
      const secret = trimPunctuation(value);
      return secret.length < 16 ? match : label + MASK + value.slice(secret.length);
    });

  return redactAssignments(text);
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in order of addition
  const activeByTask = new Map(); // task -> record that is waiting or taken
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      finish(record, 'expired');
    }
    return record;
  }

  function finish(record, status) {
    record.status = status;
    if (activeByTask.get(record.task) === record) activeByTask.delete(record.task);
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot change what the queue holds.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');
      const current = activeByTask.get(task);
      if (current) {
        refresh(current);
        if (activeByTask.has(task)) return refuse('task already has an open item');
      }
      const id = String(nextId++);
      const record = {
        id, task, prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(id, record);
      activeByTask.set(task, record);
      return { ok: true, id };
    },

    // Lists the items available to take, oldest first. Empty while paused.
    poll() {
      if (paused) return [];
      return [...activeByTask.values()]
        .map(refresh)
        .filter((record) => record.status === 'waiting')
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is empty');
      if (paused) return refuse('queue is paused');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'taken';
      record.worker = worker;
      return { ok: true, item: view(record) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item was not taken');
      if (record.worker !== worker) return refuse('item belongs to another worker');
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      if (key !== undefined && record.keys.has(key)) return { ok: true };
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && !OUTCOMES.has(outcome)) return refuse('unknown outcome');
      if (text === undefined && outcome === undefined) return refuse('nothing to report');

      if (text !== undefined) record.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && record.status === 'taken') finish(record, outcome);
      if (key !== undefined) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      finish(record, 'cancelled');
      return { ok: true };
    },

    // Pausing stops work being handed out. Adding, reporting and cancelling
    // still work, and waiting items keep ageing toward expiry.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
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
// work-queue.mjs
// In-memory queue of prompts for coding agents, with redacted worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential patterns. Order matters only where one pattern's output could
// feed another; all of them emit the same placeholder.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const GITHUB = /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_\-]+(?:\.[A-Za-z0-9_\-]+)*/g;
const GITLAB = /\bglpat-[A-Za-z0-9_\-]+/g;
const NPM = /\bnpm_[A-Za-z0-9]+/g;
const SLACK = /\b(?:xox[abposr]-|xapp-)[A-Za-z0-9\-]+/g;
const STRIPE = /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g;
const OPENAI_OR_ANTHROPIC = /\bsk-[A-Za-z0-9_\-]+/g;
const AWS = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const GOOGLE = /\bAIza[0-9A-Za-z_\-]+/g;
const JWT = /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+(?:\.[A-Za-z0-9_\-]*)?/g;
// Bearer tokens: only from 16 characters, keeping the word "Bearer".
const BEARER = /(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;
// Basic credentials: only when they sit in an Authorization header, so that
// ordinary prose such as "Basic usage" is left alone.
const BASIC =
  /(\bauthorization["']?\s*[:=]\s*["']?)(Basic\s+)[A-Za-z0-9+\/]+=*/gi;
// Passwords in URLs: scheme://user:password@host keeps user and host.
const URL_PASSWORD = /(\b[A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s\/@]+@/g;
// Assigned secrets: the setting name must end in a secret-like suffix.
// Values shorter than 8 characters are left alone.
const ASSIGNED =
  /([A-Za-z0-9_.\-]*(?:password|passwd|secret|token|api[_\-]?key|access[_\-]?key|private[_\-]?key|secret[_\-]?key))(["']?\s*[:=]\s*["']?)[^\s"'&;,]{8,}/gi;

function redact(text) {
  return text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(GITHUB, REDACTED)
    .replace(GITLAB, REDACTED)
    .replace(NPM, REDACTED)
    .replace(SLACK, REDACTED)
    .replace(STRIPE, REDACTED)
    .replace(OPENAI_OR_ANTHROPIC, REDACTED)
    .replace(AWS, REDACTED)
    .replace(GOOGLE, REDACTED)
    .replace(JWT, REDACTED)
    .replace(BEARER, (_, lead) => lead + REDACTED)
    .replace(BASIC, (_, lead, scheme) => lead + scheme + REDACTED)
    .replace(URL_PASSWORD, (_, lead) => lead + REDACTED + "@")
    .replace(ASSIGNED, (_, name, sep) => name + sep + REDACTED);
}

const fail = (reason) => ({ ok: false, reason });
const isUsableName = (s) => typeof s === "string" && s.trim() !== "";

export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  let nextId = 1;
  let paused = false;
  const records = new Map(); // id -> internal record

  // Expire waiting items that have been unclaimed for 24 hours.
  // Called at the start of every method, so state is always current.
  function sweep() {
    const t = now();
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.addedAt >= DAY_MS) {
        r.status = "expired";
      }
    }
  }

  // Copy an item for callers so they cannot mutate internal state.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== "string") return fail("task must be a string");
    if (typeof prompt !== "string") return fail("prompt must be a string");
    if (prompt.trim() === "") return fail("empty prompt");

    for (const r of records.values()) {
      if (
        r.task === task &&
        (r.status === "waiting" || r.status === "taken")
      ) {
        return fail("task already has an open item");
      }
    }

    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      takenAt: null,
      endedAt: null,
      reportKeys: new Set(),
    });
    return { ok: true, id };
  }

  // Waiting items available to workers. Empty while paused.
  function poll() {
    sweep();
    if (paused) return [];
    return [...records.values()]
      .filter((r) => r.status === "waiting")
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isUsableName(worker)) return fail("invalid worker name");
    if (paused) return fail("paused");

    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.status !== "waiting") return fail(`item is ${r.status}`);

    r.status = "taken";
    r.worker = worker;
    r.takenAt = now();
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    if (!isUsableName(worker)) return fail("invalid worker name");

    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.worker !== worker) return fail("item is not held by this worker");
    if (r.status !== "taken" && r.status !== "done" && r.status !== "failed") {
      return fail(`item is ${r.status}`);
    }

    const hasText = text != null;
    const hasOutcome = outcome != null;

    if (hasText && typeof text !== "string") return fail("text must be a string");
    if (hasOutcome && !OUTCOMES.has(outcome)) return fail("invalid outcome");
    if (key != null && typeof key !== "string") return fail("key must be a string");
    if (!hasText && !hasOutcome) return fail("report needs text or an outcome");

    // A repeated key is a retry: acknowledge it and change nothing.
    if (key != null) {
      if (r.reportKeys.has(key)) return { ok: true };
      r.reportKeys.add(key);
    }

    if (hasText) {
      r.messages.push({ text: redact(text), at: now() });
    }

    // The first outcome stands; later ones only add messages.
    if (hasOutcome && r.status === "taken") {
      r.status = outcome;
      r.endedAt = now();
    }

    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.status !== "waiting") return fail(`item is ${r.status}`);

    r.status = "cancelled";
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
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```
