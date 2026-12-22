```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------- redaction ----------

// Private key blocks of every kind (RSA, EC, OPENSSH, PGP, ...). Without an END line,
// the block runs to the end of the text.
const PEM_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// Password in a URL: scheme://user:PASSWORD@host. Keeps the scheme, user and host.
const URL_PASSWORD = /(\b[a-z][a-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s@\/]+(?=@)/gi;

// Basic credentials, only in an Authorization header, at any length.
const BASIC_AUTH = /(\bAuthorization\s*:\s*Basic\s+)[A-Za-z0-9+\/=._~-]+/gi;

// Bearer tokens, only from 16 characters. The word "Bearer" stays readable.
const BEARER = /(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;

// Token formats. GitHub has no leading boundary, so ghp_ is caught even after letters or digits.
// Its character class includes "." and "-" so JWT-bearing GitHub tokens are redacted whole.
const TOKEN_PATTERNS = [
  /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_.\-]+/g, // GitHub (any length)
  /(?<![A-Za-z0-9])gl(?:pat|ptt|rt|dt|cbt|soat|oas)-[A-Za-z0-9_\-]{20,}/g, // GitLab
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g, // npm
  /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9\-]{10,}/g, // Slack
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe secret and restricted keys (pk_ left alone)
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_\-]{20,}/g, // OpenAI and Anthropic (sk-ant-...)
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, // AWS access key IDs
  /AIza[0-9A-Za-z_\-]{35}/g, // Google API keys
  /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]*/g, // JSON Web Tokens
];

// An assigned value: name, separator (= or :, optional quotes and spaces), then at least
// 8 characters ending at a space, quote, comma, semicolon or parenthesis. "&" does not end it.
const ASSIGNMENT = /([A-Za-z0-9_\-]+)(["']?\s*[:=]\s*["']?)([^\s'",;()]{8,})/g;

function isSecretName(name) {
  // Normalise: case-insensitive, with "_" and "-" removed so that API_KEY, api-key and apikey match.
  const n = name.toLowerCase().replace(/[-_]/g, '');
  if (/(?:password|passwd|secret|token|apikey|accesskey|privatekey|secretkey)$/.test(n)) return true;
  // A bare "api" is not redacted, but something ending in "api" with a prefix is.
  return /.+api$/.test(n);
}

function redact(text) {
  let out = text.replace(PEM_BLOCK, REDACTED);
  out = out.replace(URL_PASSWORD, '$1' + REDACTED);
  out = out.replace(BASIC_AUTH, '$1' + REDACTED);
  out = out.replace(BEARER, '$1' + REDACTED);
  for (const re of TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(ASSIGNMENT, (match, name, sep) =>
    isSecretName(name) ? name + sep + REDACTED : match,
  );
  return out;
}

// ---------- queue ----------

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal item (never removed)
  let nextId = 1;
  let paused = false;

  const isText = (s) => typeof s === 'string';
  const validName = (s) => isText(s) && s.trim() !== '';
  const fail = (reason) => ({ ok: false, reason });

  // Expire waiting items that are 24 hours old or more. Taken items never expire.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

  // Return a copy so callers cannot change stored state.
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

  function add({ task, prompt } = {}) {
    sweep();
    if (!isText(task)) return fail('task must be a string');
    if (!isText(prompt)) return fail('prompt must be a string');
    if (prompt.trim() === '') return fail('prompt is empty');
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return fail('task already has an open item');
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
      keys: new Set(),
      addedAt: now(),
    });
    return { ok: true, id };
  }

  // While paused, nothing is offered to workers.
  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === 'waiting') waiting.push(view(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (!validName(worker)) return fail('worker name is empty');
    const item = items.get(id);
    if (!item) return fail('unknown item');
    if (paused) return fail('paused');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);
    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    if (!validName(worker)) return fail('worker name is empty');
    const item = items.get(id);
    if (!item) return fail('unknown item');
    if (item.worker !== worker) return fail('worker does not hold this item');
    if (key != null && !isText(key)) return fail('key must be a string');

    // A retry with a recorded key changes nothing, whatever it carries.
    if (key != null && item.keys.has(key)) return { ok: true };

    const hasText = text != null;
    if (hasText && !isText(text)) return fail('text must be a string');
    const hasOutcome = outcome != null;
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be done or failed');
    }
    if (!hasText && !hasOutcome) return fail('nothing to report');

    if (hasText) item.messages.push({ text: redact(text), at: now() });
    if (key != null) item.keys.add(key);
    // The first outcome stands: only a taken item takes its outcome.
    if (hasOutcome && item.status === 'taken') item.status = outcome;
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return fail('unknown item');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);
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
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```