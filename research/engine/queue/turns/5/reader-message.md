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
- Ordinary words that merely contain a key prefix part-way through, such as `task-management-dashboard-page`, are left alone.
- Only the worker that took an item can report on it; a report from anyone else, or on an item nobody has taken, is refused, even if its `key` was already recorded.
- Apart from `ghp_` tokens and JSON Web Tokens, which are redacted anywhere, a key recognised by its prefix is redacted only when it does not directly follow a letter or digit, so a word like `highs_and_lows` survives.
- Anything starting `sk-` followed by at least 16 letters, digits, hyphens or underscores is redacted, even when it is made of ordinary words, such as `sk-learn-pipeline-refactor`.
- A key that has been cut short is still redacted once enough follows its prefix: 10 characters for GitLab, Slack and Stripe, 16 for `sk-` keys, 20 for npm and 30 for Google.
- An `Authorization` header written with quotes around its name or value, as in `"Authorization": "Basic ..."`, counts as a header, and its Basic credential is redacted.
- Spaces and line breaks are allowed around the `=` or `:` of an assignment, so a value on the line after `password:` is redacted too.
- An assignment is recognised only as the setting's name, optionally closed by a quote, then a single `=` or `:` and the value; forms such as `password := "..."`, `password => "..."` and `config["password"] = "..."` are left alone.
- A password in a URL is taken to end at the first `@`, so if the password itself contains an `@`, the part after it stays readable.
- A GitHub token ends at the first character that is not a letter, digit or underscore, unless a JSON Web Token is embedded in it, so `ghp_abc123.log` becomes `[REDACTED].log`.
- Slack app tokens (`xapp-`), Slack webhook URLs, Stripe webhook secrets (`whsec_`) and Google OAuth secrets and tokens (`GOCSPX-`, `ya29.`) are not recognised by themselves and are left as they are.
- A backtick counts as a quote around or after an assigned value, so it ends the value and stays in the text.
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
// and records what each worker reports back.

const REDACTED = '[REDACTED]';
const DAY_MS = 24 * 60 * 60 * 1000;

// Prefixed keys. These are redacted only when they do not directly follow
// a letter or digit, so ordinary words such as "task-management" survive.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,                 // GitLab personal access tokens
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g,             // Slack tokens (xapp- is deliberately not matched)
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,  // Stripe secret and restricted keys (pk_ is not matched)
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,                    // OpenAI, Anthropic and other sk- keys
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,                     // npm tokens
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,                   // Google API keys
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}/g,                // AWS access key IDs
];

// An assignment to a credential-like setting. The name must end in one of the
// key words, be followed by an optional quote and a single = or :, and the
// value must be at least 8 characters, ending at whitespace, a quote, a
// backtick, a comma, a semicolon or a parenthesis.
const ASSIGNMENT =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[:=](?![:=>])\s*)(["'`]?)([^\s"'`,;()]{8,})/gi;

function redact(input) {
  let s = input;

  // Private key blocks of every kind. An unterminated block runs to the end.
  s = s.replace(
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|(?![\s\S]))/g,
    REDACTED,
  );

  // GitHub tokens, redacted whole, including the form with an embedded JWT.
  // Redacted anywhere, however short the remainder.
  s = s.replace(/(?:gh[pousr]_|github_pat_)(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|\w*)/g, REDACTED);

  // JSON Web Tokens, redacted anywhere.
  s = s.replace(/eyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g, REDACTED);

  // Basic credentials, only in an Authorization header (quotes allowed).
  s = s.replace(
    /(\bAuthorization["']?\s*:\s*["']?Basic\s+)[A-Za-z0-9+\/=]+/gi,
    `$1${REDACTED}`,
  );

  // Bearer tokens of at least 16 characters. The word "Bearer" stays.
  s = s.replace(/(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`);

  // Password in a URL: from the colon after the user name up to the first @.
  s = s.replace(
    /(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^@\s]+@/g,
    `$1${REDACTED}@`,
  );

  // Assigned credential values.
  s = s.replace(ASSIGNMENT, `$1$2${REDACTED}`);

  // Prefixed keys.
  for (const pattern of PREFIXED_KEYS) {
    s = s.replace(pattern, REDACTED);
  }

  return s;
}

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  const items = new Map(); // id -> internal item record
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Marks waiting items that have reached 24 hours as expired.
  // Called at the start of every method, so expiry is always current.
  function sweep() {
    const t = clock();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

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

  function hasActiveItemFor(task) {
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return true;
      }
    }
    return false;
  }

  const isBlank = (s) => s.trim() === '';

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return refuse('invalid task');
    if (typeof prompt !== 'string') return refuse('invalid prompt');
    if (isBlank(prompt)) return refuse('empty prompt');
    if (hasActiveItemFor(task)) return refuse('task already queued');

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: clock(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === 'waiting') waiting.push(snapshot(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string') return refuse('invalid worker');
    if (isBlank(worker)) return refuse('empty worker');

    const item = items.get(id);
    if (!item) return refuse('not found');
    if (paused) return refuse('paused');
    if (item.status !== 'waiting') return refuse(`not waiting: ${item.status}`);

    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, opts) {
    sweep();
    const { text, outcome, key } = opts ?? {};

    if (typeof worker !== 'string') return refuse('invalid worker');
    if (isBlank(worker)) return refuse('empty worker');

    const item = items.get(id);
    if (!item) return refuse('not found');

    // Only the worker that took the item may report on it.
    if (item.worker === null || item.worker !== worker) {
      return refuse('not the worker that took this item');
    }

    const hasOutcome = outcome === 'done' || outcome === 'failed';
    if (outcome !== undefined && outcome !== null && !hasOutcome) {
      return refuse('invalid outcome');
    }
    if (text !== undefined && text !== null && typeof text !== 'string') {
      return refuse('invalid text');
    }
    if (key !== undefined && key !== null && typeof key !== 'string') {
      return refuse('invalid key');
    }

    const hasKey = typeof key === 'string';
    const hasText = typeof text === 'string';

    // A retry with an already recorded key changes nothing.
    if (hasKey && item.keys.has(key)) return { ok: true };

    if (!hasText && !hasOutcome) return refuse('nothing to report');

    if (hasText) {
      item.messages.push({ text: redact(text), at: clock() });
    }
    // The first outcome stands; later outcomes only add messages.
    if (hasOutcome && item.status === 'taken') {
      item.status = outcome;
    }
    if (hasKey) {
      item.keys.add(key);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse('not found');
    if (item.status !== 'waiting') return refuse(`not waiting: ${item.status}`);

    item.status = 'cancelled';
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
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

# Build 2

```
// work-queue.js
//
// An in-memory queue of prompts for coding agents, with a record of what each
// worker reported. Synchronous, dependency-free, ES module.
//
// Choices where the definition left things open:
// - Ids are strings from a counter ("1", "2", ...) in the order items were added.
// - poll() lists waiting items oldest first. It returns [] while paused.
// - pause() stops take() and poll(). Reports and cancels still work.
//   Expiry follows the wall clock, so a pause does not stop the 24-hour timer.
// - get(), poll(), take() and report() return copies, so callers cannot alter queue state.
// - Every method first expires any waiting item that has reached 24 hours.

const REDACTED = '[REDACTED]';
const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// Credential rules, applied in order. Each entry is [pattern, replacement].
// "(?<![A-Za-z0-9])" means the prefix must not directly follow a letter or digit.
const RULES = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...).
  // With no END line, the block runs to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],

  // GitHub tokens. ghp_ is redacted anywhere; the other prefixes need a boundary.
  // Each token ends at the first non-word character unless a JWT is embedded.
  [
    /ghp_(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)/g,
    REDACTED,
  ],

  // JSON Web Tokens, redacted anywhere.
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],

  // GitLab (10 or more characters after the prefix).
  [/(?<![A-Za-z0-9])gl(?:pat|rt|dt|cbt|soat|imt|ptt|oat|ft)-[\w-]{10,}/g, REDACTED],

  // Slack bot, user, legacy and similar tokens (xapp- and webhook URLs are not matched).
  [/(?<![A-Za-z0-9])xox[abcdeoprs]-[\w-]{10,}/g, REDACTED],

  // Stripe secret and restricted keys (publishable pk_ keys are not matched).
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],

  // OpenAI and Anthropic keys (sk-, sk-proj-, sk-ant-): sk- plus 16 or more characters.
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],

  // npm tokens (20 or more characters after the prefix).
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}/g, REDACTED],

  // Google API keys (30 or more characters after AIza).
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],

  // Basic credentials, only inside an Authorization header. Quotes around the
  // name or value are allowed. The scheme word stays readable.
  [
    /(\bAuthorization["'`]?\s*:\s*["'`]?\s*Basic\s+)[^\s"'`,;()]+/gi,
    `$1${REDACTED}`,
  ],

  // Bearer tokens of 16 or more characters. The word Bearer stays readable.
  [/(\bBearer\s+)[\w.~+\/=-]{16,}/gi, `$1${REDACTED}`],

  // Passwords in URLs. The password runs to the first @. The scheme, user name and host stay readable.
  [
    /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@]+(?=@)/g,
    `$1${REDACTED}`,
  ],

  // Assigned secrets. The setting name must end in one of the listed words, joined
  // by _ or - where it has more than one word. The name is followed by a single
  // = or : (spaces and line breaks allowed), not by =>, == or :=.
  // The value must be 8 or more characters and ends at a space, quote, backtick,
  // comma, semicolon or parenthesis.
  [
    /((?:api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key|password|passwd|secret|token)["'`]?\s*(?:=(?![=>])|:(?!=))\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isName = (s) => typeof s === 'string' && s.trim() !== '';
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  const items = new Map();   // id -> record. Never removed.
  const waiting = new Map(); // id -> record for waiting items, in the order added.
  const active = new Map();  // task -> id of its waiting or taken item.
  let lastId = 0;
  let paused = false;

  // Public snapshot of a record. Copies messages so callers cannot change state.
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Frees the task slot if this item still holds it.
  const release = (rec) => {
    if (active.get(rec.task) === rec.id) active.delete(rec.task);
  };

  // Expires waiting items that have been waiting for 24 hours or more.
  // Taken items are never swept.
  const sweep = (t) => {
    for (const rec of waiting.values()) {
      if (t - rec.addedAt >= DAY_MS) {
        waiting.delete(rec.id);
        rec.status = 'expired';
        release(rec);
      }
    }
  };

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return fail('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') return fail('empty prompt');

      const t = clock();
      sweep(t);
      if (active.has(task)) return fail('task already queued');

      const id = String(++lastId);
      const rec = {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      };
      items.set(id, rec);
      waiting.set(id, rec);
      active.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep(clock());
      if (paused) return [];
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      sweep(clock());
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (!isName(worker)) return fail('bad worker');
      if (rec.status === 'taken') return fail('already taken');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
      if (paused) return fail('paused');

      waiting.delete(id);
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, options) {
      // A taken item never expires, so no sweep is needed here.
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (rec.worker === null) return fail('not taken');
      if (worker !== rec.worker) return fail('not the worker');

      const { text, outcome, key } = options ?? {};

      // A retry with a recorded key changes nothing, whatever it carries.
      if (typeof key === 'string' && rec.keys.has(key)) return { ok: true };

      if (key != null && typeof key !== 'string') return fail('bad key');
      if (text != null && typeof text !== 'string') return fail('bad text');
      if (outcome != null && !OUTCOMES.has(outcome)) return fail('bad outcome');

      const hasText = typeof text === 'string';
      const hasOutcome = outcome != null;
      if (!hasText && !hasOutcome) return fail('nothing to report');

      if (hasText) {
        rec.messages.push({ text: redact(text), at: clock() });
      }
      // The first outcome stands. Later outcomes add no status change.
      if (hasOutcome && rec.status === 'taken') {
        rec.status = outcome;
        release(rec);
      }
      if (typeof key === 'string') rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(clock());
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);

      waiting.delete(id);
      rec.status = 'cancelled';
      release(rec);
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
      sweep(clock());
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```

# Build 3

```
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Each rule marks a secret in the ORIGINAL text: capture group 1 if present,
// otherwise the whole match. Overlapping marks are merged, so no rule ever
// sees (or is confused by) another rule's replacement.
const SECRET_PATTERNS = [
  // Private key blocks (PEM, OpenSSH, PGP, SSH2). No end line: through to the end.
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-{4,5}|$)/dg,

  // GitHub tokens, including the form with an embedded JWT. Any length.
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:\w*eyJ[\w-]*(?:\.ey[\w-]*(?:\.[\w-]*)?|\.[\w-]{10,}\.[\w-]*)?|\w+)/dg,

  // JSON Web Tokens (signed or encrypted), anywhere.
  /eyJ[\w-]{5,}\.[\w-]*\.[\w-]*(?:\.[\w-]+\.[\w-]+)?/dg,

  // Keys recognised by prefix.
  /(?<![A-Za-z0-9])(?:glpat|gldt|glrt|glptt|glsoat|glcbt|glft|glimt|glagent|gloas)-[\w-]{10,}(?:\.[\w-]{2}\.[\w-]{9,})?/dg,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/dg,
  /(?<![A-Za-z0-9])xox[abcdeoprs]-[A-Za-z0-9%-]{10,}/dg,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/dg, // OpenAI and Anthropic
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/dg, // Stripe
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16,}/dg, // AWS
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/dg, // Google

  // Bearer tokens of 16 characters or more (trailing punctuation is not counted).
  /(?<![A-Za-z0-9])bearer[ \t]+([^\s"'`,;()<>[\]{}\\]{15,}[^\s"'`,;()<>[\]{}\\.:!?])/dgi,

  // Basic credentials, of any length, only in an Authorization header.
  /authorization(?:\\?["'`])?[ \t]*:[ \t]*(?:\\?["'`])?basic[ \t]+([\w+/=-]+)/dgi,
];

// Password in a URL. The scheme is not matched, which keeps long inputs fast.
const URL_PASSWORD = /:\/\/[^\s/?#@:"'`[\]]*:([^\s@"'`]+)@/dg;

const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\?["'`])?\s*[:=](?![=:>])\s*(\\?["'`])?([^\s"'`,;()]{8,})/dgi;

function findSecrets(text) {
  const spans = [];

  for (const pattern of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push(match.indices[1] ?? match.indices[0]);
    }
  }

  for (const match of text.matchAll(URL_PASSWORD)) {
    // "host:8080/path@thing" is a port and a path, not a password.
    if (!/^\d*[/?#]/.test(match[1])) spans.push(match.indices[1]);
  }

  const assignment = new RegExp(ASSIGNMENT);
  let match;
  while ((match = assignment.exec(text)) !== null) {
    let [start, end] = match.indices[2];
    // Resume at the value, in case it is itself the name of another setting.
    assignment.lastIndex = start;
    // In escaped JSON (\"value\"), the last backslash belongs to the quote.
    if (match[1]?.startsWith('\\') && match[2].endsWith('\\')) end -= 1;
    if (end - start >= 8) spans.push([start, end]);
  }

  return spans;
}

function redact(text) {
  const spans = findSecrets(text).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of spans) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = '';
  let position = 0;
  for (const [start, end] of merged) {
    result += text.slice(position, start) + REDACTED;
    position = end;
  }
  return result + text.slice(position);
}

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isNonBlank = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  const activeByTask = new Map(); // task -> its latest record
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.item.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.item.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record && refresh(record);
  }

  // Callers get copies, so they cannot change the queue's state.
  function copy({ item }) {
    return { ...item, messages: item.messages.map((message) => ({ ...message })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isNonBlank(prompt)) return refuse('prompt is empty');

      const previous = activeByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).item.status)) {
        return refuse('task already has an active item');
      }

      const id = String(nextId++);
      const record = {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: now(),
        keys: new Set(),
      };
      records.set(id, record);
      activeByTask.set(task, record);
      return ok({ id });
    },

    // Items available to take, oldest first. Nothing is offered while paused.
    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter((record) => refresh(record).item.status === 'waiting')
        .map(copy);
    },

    take(id, worker) {
      if (!isNonBlank(worker)) return refuse('worker name is empty');
      if (paused) return refuse('queue is paused');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.item.status !== 'waiting') return refuse(`item is ${record.item.status}`);

      record.item.status = 'taken';
      record.item.worker = worker;
      return ok({ item: copy(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      const { item } = record;
      if (item.worker === null || item.worker !== worker) {
        return refuse('item is not held by this worker');
      }
      if (key !== undefined && record.keys.has(key)) return ok();

      if (text === undefined && outcome === undefined) return refuse('nothing to report');
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');

      if (text !== undefined) item.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && item.status === 'taken') item.status = outcome;
      if (key !== undefined) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.item.status !== 'waiting') return refuse(`item is ${record.item.status}`);
      record.item.status = 'cancelled';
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
      return record ? copy(record) : null;
    },
  };
}
```

# Build 4

```
const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

/* ---------------------------------------------------------------- redaction */

// Reports have no size limit, so every pattern here is written to run in roughly
// linear time. A hostile or accidental multi-megabyte log must not stall the queue.

// Multi-line key material as [start, end] markers. No end marker means "to the end".
const KEY_BLOCKS = [
  [
    /-{4,5} ?BEGIN [A-Z0-9 ]*?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/gi,
    /-{4,5} ?END [A-Z0-9 ]*?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/gi,
  ],
  [/PuTTY-User-Key-File-\d+:/g, /Private-(?:MAC|Hash): *[0-9a-f]+/gi],
];

// ghp_ matches anywhere. The other prefixes must not follow a letter or digit.
// The first body alternative is the form with an embedded JSON Web Token.
const GITHUB =
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:(?:[A-Za-z0-9_]*_)?eyJ[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){0,2}|[A-Za-z0-9_]+)/g;

// The dotted tail is optional so that a long dotless run is consumed once,
// not rescanned from every "eyJ" inside it. Covers signed and encrypted tokens.
const JWT =
  /eyJ[A-Za-z0-9_-]*(\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*|\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){3}|\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)?/g;

const PREFIXED_KEYS = [
  // GitLab
  /(?<![A-Za-z0-9])(?:(?:glpat|gloas|gldt|glrtr?|glcbt|glptt|glft|glimt|glagent|glsoat|glffct|glwt)-|GR1348941)[A-Za-z0-9_-]{10,}(?:\.[0-9a-z]{2}\.[0-9a-z]{9})?/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  // Slack (app tokens, xapp-, are deliberately not matched)
  /(?<![A-Za-z0-9])(?:xoxe\.)?xox[abcdeoprs]-[A-Za-z0-9_%-]{10,}/g,
  // OpenAI and Anthropic
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  // Stripe secret and restricted
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}/g,
  // Google API keys
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

const BASIC_HEADER =
  /(authorization[\\"'`]*[ \t]*:\s*(?:[\\"'`]+\s*)?basic[ \t]+)([A-Za-z0-9+\/=_.:~%-]+)/gi;

const BEARER = /(bearer[ \t]+)([A-Za-z0-9._~+\/=%|:!@#$^&*-]{16,})/gi;

// Applied to the text immediately after each "://".
const URL_USERINFO = /^(?!\[[0-9a-f:.]*\])([^\s\/?#@:"]*:)([^\s@"`<>]+)(?=@)/i;

const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\*["'`])?\s*[=:](?![=:>])\s*(?:\\*["'`])?)([^\s"'`,;()]{8,})/gi;

function redactBlocks(text, begin, end) {
  let output = '';
  let copied = 0;
  let match;
  begin.lastIndex = 0;
  while ((match = begin.exec(text)) !== null) {
    end.lastIndex = begin.lastIndex;
    const stop = end.exec(text) ? end.lastIndex : text.length;
    output += text.slice(copied, match.index) + REDACTED;
    copied = begin.lastIndex = stop;
  }
  return output + text.slice(copied);
}

// Redacts `value` but keeps trailing punctuation, which belongs to the sentence
// or the surrounding syntax. A loop, because an end-anchored regex can go quadratic.
function redactValue(match, head, value, punctuation, minLength) {
  let end = value.length;
  while (end > 0 && punctuation.includes(value[end - 1])) end -= 1;
  return end < minLength ? match : head + REDACTED + value.slice(end);
}

function redactUrlPasswords(text) {
  return text
    .split('://')
    .map((part, index) =>
      index === 0
        ? part
        : part.replace(URL_USERINFO, (match, user, password) =>
            // "host:8080/users/@me" is a port and a path, not a password.
            /^\d{1,5}[\/?#]/.test(password) ? match : user + REDACTED,
          ),
    )
    .join('://');
}

// Order matters: whole blocks and whole tokens go first, so that a later, looser
// rule cannot cut one in half and leave the remainder behind.
function redact(input) {
  let text = input;
  for (const [begin, end] of KEY_BLOCKS) text = redactBlocks(text, begin, end);

  text = text
    .replace(GITHUB, REDACTED)
    .replace(JWT, (match, tail) =>
      tail === undefined || match.indexOf('.') < 8 ? match : REDACTED,
    );

  for (const pattern of PREFIXED_KEYS) text = text.replace(pattern, REDACTED);

  text = text
    .replace(BASIC_HEADER, (match, head, value) => redactValue(match, head, value, '.:', 1))
    .replace(BEARER, (match, head, value) => redactValue(match, head, value, '.:!*', 16));

  text = redactUrlPasswords(text);

  return text.replace(ASSIGNMENT, (match, head, value) =>
    // "x-access-token:[REDACTED]@github.com" is already handled; keep the host.
    value.startsWith(`${REDACTED}@`) ? match : redactValue(match, head, value, '\\', 8),
  );
}

/* -------------------------------------------------------------------- queue */

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> record; never deleted
  const waiting = new Set(); // records that can still be taken, oldest first
  const latestByTask = new Map(); // exact task name -> most recent record
  let lastId = 0;
  let paused = false;

  // Expiry is applied lazily, on every path that reads or changes a status.
  // Once applied it sticks, even if the clock is later set back.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= DAY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so editing a returned item cannot change the queue.
  function snapshot({ id, task, prompt, status, worker, messages }) {
    return {
      id,
      task,
      prompt,
      status,
      worker,
      messages: messages.map((message) => ({ ...message })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt must be a non-blank string');

      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous);
        if (status === 'waiting' || status === 'taken') {
          return refuse('task already has an open item');
        }
      }

      const record = {
        id: String(++lastId),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker must be a non-blank string');
      if (paused) return refuse('queue is paused');

      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('no such item');
      // Ownership comes before the retry check, so keys reveal nothing to others.
      if (record.worker === null || record.worker !== worker) {
        return refuse('only the worker that took the item can report on it');
      }

      const { text, outcome, key } = details ?? {};
      if (key != null && record.keys.has(key)) return { ok: true };

      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text == null && outcome == null) return refuse('report needs text or an outcome');

      // Build the message before changing anything, so a failure leaves no half-report.
      const message = text == null ? null : { text: redact(text), at: now() };

      if (message) record.messages.push(message);
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key != null) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
      waiting.delete(record);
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
      const record = find(id);
      return record ? snapshot(record) : null;
    },
  };
}
```
