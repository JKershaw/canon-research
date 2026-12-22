```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction. Order matters: whole blocks and tokens first, then generic forms.
// ---------------------------------------------------------------------------

// PEM/PGP private key blocks, redacted whole. A block with no END line runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// ghp_ tokens are redacted anywhere. Each may carry an embedded JWT.
const GITHUB_GHP = /ghp_(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*|[A-Za-z0-9_]+)/g;

// Other GitHub token prefixes only when they do not follow a letter or digit.
const GITHUB_OTHER =
  /(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*|[A-Za-z0-9_]+)/g;

// JSON Web Tokens, redacted anywhere.
const JWT = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Basic credentials, only inside an Authorization header (quoted or not).
const BASIC_AUTH = /(\bAuthorization["']?\s*:\s*["']?Basic\s+)[A-Za-z0-9+\/=._-]+/gi;

// Bearer tokens of 16 or more characters.
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// Prefixed keys. Each must not directly follow a letter or digit.
// Cut-short minimums: 10 for GitLab, Slack and Stripe; 16 for sk-; 20 for npm; 30 for Google.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, // OpenAI and Anthropic
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe secret and restricted keys
  /(?<![A-Za-z0-9])xox[abeoprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /(?<![A-Za-z0-9])gl(?:pat|ptt|dt|rt|oas)-[A-Za-z0-9_-]{10,}/g, // GitLab
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, // npm
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|AIDA|AROA|AGPA|AIPA|ANPA|ANVA)[0-9A-Z]{16}/g, // AWS
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g, // Google
];

// Password in a URL: runs to the first @. The user name and host stay readable.
const URL_PASSWORD = /((?<![A-Za-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@]+@/gi;

// Assigned values. The setting name must end in a key word. The value is
// redacted only from 8 characters, and it ends at whitespace, a quote,
// a backtick, a comma, a semicolon or a parenthesis.
const ASSIGNMENT =
  /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:](?![=>])\s*["'`]?)([^\s"'`,;()]{8,})/gi;

function redact(text) {
  let out = text;
  out = out.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_GHP, REDACTED);
  out = out.replace(GITHUB_OTHER, REDACTED);
  out = out.replace(JWT, REDACTED);
  out = out.replace(BASIC_AUTH, `$1${REDACTED}`);
  out = out.replace(BEARER, `$1${REDACTED}`);
  for (const re of PREFIXED_KEYS) out = out.replace(re, REDACTED);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}@`);
  out = out.replace(ASSIGNMENT, `$1${REDACTED}`);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record (never removed)
  let nextId = 1;
  let paused = false;

  const isText = (s) => typeof s === 'string' && s.trim() !== '';
  const fail = (reason) => ({ ok: false, reason });

  // Expire waiting items that have passed 24 hours since being added.
  // Taken items never expire. Runs at the start of every method so
  // time-based state is always current.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Copy handed to callers, so they cannot mutate internal state.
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

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return fail('task must be a string');
    if (!isText(prompt)) return fail('prompt is empty');
    for (const rec of items.values()) {
      if (rec.task === task && (rec.status === 'waiting' || rec.status === 'taken')) {
        return fail('task already has an item waiting or taken');
      }
    }
    const id = nextId++;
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
    const out = [];
    for (const rec of items.values()) {
      if (rec.status === 'waiting') out.push(snapshot(rec));
    }
    return out;
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return fail('worker name is empty or not a string');
    const rec = items.get(id);
    if (!rec) return fail('no such item');
    if (paused) return fail('queue is paused');
    if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    const rec = items.get(id);
    // Only the worker holding the item may report. This also refuses items nobody has taken.
    if (!rec || rec.worker === null || rec.worker !== worker) {
      return fail('only the worker holding this item can report on it');
    }
    if (key !== undefined && typeof key !== 'string') return fail('key must be a string');
    // A retry with a recorded key changes nothing.
    if (key !== undefined && rec.keys.has(key)) return { ok: true };
    if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be "done" or "failed"');
    }
    if (text !== undefined && typeof text !== 'string') return fail('text must be a string');
    if (text === undefined && outcome === undefined) {
      return fail('report needs text or an outcome');
    }

    if (text !== undefined) {
      rec.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands. Later reports only add messages.
    if (outcome !== undefined && rec.status === 'taken') {
      rec.status = outcome;
    }
    if (key !== undefined) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail('no such item');
    if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
    rec.status = 'cancelled';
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
    const rec = items.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

Choices where the definition was open:
- Ids are incrementing integers starting at 1.
- `poll()` returns waiting items oldest first, and returns `[]` while paused. `take` is refused while paused. Reports, cancels and expiry still work while paused.
- Expiry is checked lazily at the start of every method, so the clock is the only trigger and no timers are needed.
- Reports from a worker are checked before the `key` retry check, so a key alone never lets a non-holder through.
- Returned items are copies, so callers cannot change the queue's state by mutating them.