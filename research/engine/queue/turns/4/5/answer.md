```javascript
// work-queue.mjs
// In-memory work queue for coding-agent prompts. Synchronous, no dependencies.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Keeps capture group 1 (the readable part) and replaces the secret that follows it.
const keepHead = (match, head) => head + REDACTED;

// Order matters: private key blocks go first so their bodies are removed whole,
// and GitHub tokens go before JWT so an embedded JWT is absorbed into the token.
const REDACTION_RULES = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...). With no END line,
  // redact through to the end of the text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, REDACTED],

  // GitHub tokens, redacted whole at any length. No leading boundary, so `xghp_...` is caught.
  // The body may contain dot-separated segments for the newer JWT-bearing form.
  [/(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, REDACTED],

  // GitLab personal access tokens.
  [/glpat-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm access tokens. `npm_config` is far too short to match.
  [/npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack tokens (xoxb-, xoxa-, xoxp-, xoxo-, xoxs-, xoxr-).
  [/xox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],

  // OpenAI keys (sk-, sk-proj-) and Anthropic keys (sk-ant-).
  [/sk-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe secret and restricted keys. Publishable (pk_) keys are left alone.
  [/(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],

  // AWS access key IDs.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],

  // Google API keys.
  [/AIza[0-9A-Za-z_-]{35}/g, REDACTED],

  // JSON Web Tokens (header and payload begin with "eyJ"; signature may be empty).
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Basic credentials, only inside an Authorization header, any length.
  [/(\bAuthorization\s*:\s*Basic\s+)[^\s"'`,;()]+/gi, keepHead],

  // Bearer tokens, from 16 characters. The word "Bearer" stays readable.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/=-]{16,}/gi, keepHead],

  // Passwords in URLs: scheme://user:PASSWORD@host. The user and host stay readable.
  [/(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:@\/]+:)[^\s@\/]+(?=@)/g, keepHead],

  // Assigned secrets, e.g. DB_PASSWORD=..., AWS_SECRET_ACCESS_KEY=..., "token": "...".
  // The name must end in a secret word. Key words must be run together or joined by _ or -.
  // The value is redacted from 8 characters and ends at whitespace, a quote, comma,
  // semicolon or parenthesis. The lookbehind stops matches starting mid-word or mid-URL.
  [
    /(?<![A-Za-z0-9_\/-])([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;()]{8,}/gi,
    keepHead,
  ],
];

function redact(text) {
  return REDACTION_RULES.reduce((s, [pattern, replacement]) => s.replace(pattern, replacement), text);
}

const fail = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== 'string' || s.trim() === '';

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function returning milliseconds');
  }

  // id -> internal record. Records are never removed.
  const records = new Map();
  let nextId = 1;
  let paused = false;

  // Expire waiting items that have gone 24 hours without being taken.
  // Taken items never expire.
  function sweep(t) {
    for (const r of records.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  }

  // Public copy of an item. Internal bookkeeping is not exposed.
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
    if (typeof task !== 'string') return fail('task must be a string');
    if (typeof prompt !== 'string') return fail('prompt must be a string');
    if (isBlank(prompt)) return fail('prompt is empty');

    const t = now();
    sweep(t);

    for (const r of records.values()) {
      if (r.task === task && (r.status === 'waiting' || r.status === 'taken')) {
        return fail('task already has an open item');
      }
    }

    const id = nextId++;
    records.set(id, {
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
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    const waiting = [];
    for (const r of records.values()) {
      if (r.status === 'waiting') waiting.push(view(r));
    }
    return waiting;
  }

  function take(id, worker) {
    if (isBlank(worker)) return fail('worker name is empty');

    const t = now();
    sweep(t);

    const r = records.get(id);
    if (!r) return fail('no such item');
    if (paused) return fail('queue is paused');
    if (r.status !== 'waiting') return fail(`item is ${r.status}`);

    r.status = 'taken';
    r.worker = worker;
    r.takenAt = t;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, options) {
    if (isBlank(worker)) return fail('worker name is empty');
    const { text, outcome, key } = options ?? {};
    if (key !== undefined && typeof key !== 'string') return fail('key must be a string');

    const t = now();
    sweep(t);

    const r = records.get(id);
    if (!r) return fail('no such item');
    if (r.worker !== worker) return fail('only the worker that took this item can report on it');

    // A retry with a recorded key changes nothing, whatever it carries.
    if (key !== undefined && r.keys.has(key)) return { ok: true };

    if (outcome !== undefined && outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be done or failed');
    }
    if (text !== undefined && typeof text !== 'string') return fail('text must be a string');

    const hasText = typeof text === 'string';
    const hasOutcome = outcome === 'done' || outcome === 'failed';
    if (!hasText && !hasOutcome) return fail('report needs text or an outcome');

    if (hasText) {
      r.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands. Later reports still add messages.
    if (hasOutcome && r.status === 'taken') {
      r.status = outcome;
    }
    if (key !== undefined) {
      r.keys.add(key);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const r = records.get(id);
    if (!r) return fail('no such item');
    if (r.status !== 'waiting') return fail(`item is ${r.status}`);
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
    sweep(now());
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```