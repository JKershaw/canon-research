```javascript
// work-queue.js
//
// In-memory queue of prompts for coding agents. Workers poll for waiting
// items, take one, and report back. Every report's text is redacted for
// credentials before it is stored.
//
// Choices where the spec left room:
// - While paused, poll() returns [] and take() is refused. add, report,
//   cancel and get keep working, so in-flight work can still finish.
// - Worker names are identities by name only. Nothing authenticates them.
// - Snapshots are copies, so callers cannot change internal state.
// - A recorded key is a retry, so it succeeds before content is validated.
// - outcome: null is treated the same as an absent outcome.
// - Basic credentials are only redacted in an Authorization header, because
//   "basic" is an ordinary English word.

import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Patterns are written so they cannot backtrack badly on large input. Each one
// starts at a literal or a lookbehind, so it only begins at the start of a
// token, and no two unbounded quantifiers compete for the same characters.
// Reports have no size limit, so this matters.
// ---------------------------------------------------------------------------

// Whole private key blocks (PEM, OpenSSH, PGP, ...). A block with no END line
// is redacted through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi;

// scheme://user:password@host -> keep the scheme, user and host
const URL_PASSWORD =
  /(?<![A-Za-z0-9+.-])([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g;

// "Authorization: Basic <credentials>", header position only
const BASIC_AUTH =
  /((?:proxy-)?authorization["']?\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+\/=._-]+/gi;

// "Bearer <token>". The length check is applied in the replacer below.
const BEARER = /(\bbearer\s+)([A-Za-z0-9._~+\/=-]+)/gi;

// GitHub tokens of any length, including the form with a JWT after the prefix
const GITHUB = /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g;

// JSON Web Tokens: base64url header and payload, with an optional signature
const JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Prefixed keys with recognisable shapes
const PREFIXED_KEYS = [
  // GitLab personal, project, group, deploy, runner and similar tokens
  /(?<![A-Za-z0-9])gl(?:pat|ptt|rt|dt|cbt|imt|soat)-[A-Za-z0-9_-]{8,}/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  // Slack bot, user, app and other tokens
  /(?<![A-Za-z0-9])(?:xox[abposr]|xapp)-[A-Za-z0-9-]{8,}/g,
  // OpenAI (sk-proj-, sk-svcacct-, legacy) and Anthropic (sk-ant-)
  /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g,
  // Stripe secret, restricted and publishable keys
  /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  // Stripe webhook signing secrets
  /(?<![A-Za-z0-9])whsec_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs (secret keys are caught by the assignment rule)
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASCA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
  // Google API keys and OAuth access tokens
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g,
  /(?<![A-Za-z0-9])ya29\.[0-9A-Za-z_-]{20,}/g,
];

// Slack incoming webhook URLs: the path after /services/ is the secret
const SLACK_WEBHOOK = /(hooks\.slack\.com\/services\/)[A-Za-z0-9\/]+/gi;

// name=value, name: value and "name": "value", where the name ends in
// password, passwd, secret, token, API, or API / access / private / secret key.
// The name must start at a token boundary, so long identifiers are scanned once.
const ASSIGNED =
  /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api|(?:api|access|private|secret)[_. -]?key)["']?\s*[=:]\s*)(?:"([^"\n]*)"?|'([^'\n]*)'?|([^\s"'&]+))/gi;

function assignedReplacer(match, lead, dq, sq, bare) {
  if (bare !== undefined) {
    return bare.length < 8 ? match : lead + REDACTED;
  }
  const quote = dq !== undefined ? '"' : "'";
  const value = dq ?? sq;
  if (value.length < 8) return match;
  // Keep the closing quote only if the input had one.
  const closed = match.endsWith(quote) && match.length - lead.length - 1 > value.length;
  return lead + quote + REDACTED + (closed ? quote : '');
}

function bearerReplacer(match, prefix, token) {
  // Trailing dots are sentence punctuation, not part of the token.
  let end = token.length;
  while (end > 0 && token[end - 1] === '.') end--;
  if (end < 16) return match;
  return prefix + REDACTED + token.slice(end);
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}`);
  out = out.replace(BASIC_AUTH, `$1${REDACTED}`);
  out = out.replace(BEARER, bearerReplacer);
  out = out.replace(GITHUB, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const pattern of PREFIXED_KEYS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(SLACK_WEBHOOK, `$1${REDACTED}`);
  out = out.replace(ASSIGNED, assignedReplacer);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue({ now }) needs a now() function');
  }

  const items = new Map();       // id -> record. Records are never removed.
  const waiting = new Set();     // ids waiting to be taken, in add order
  const openByTask = new Map();  // task -> id of its waiting or taken item
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (v) => typeof v === 'string';
  const isBlank = (s) => s.trim() === '';
  const fieldsOf = (o) => (o !== null && typeof o === 'object' ? o : {});

  function clock() {
    const t = now();
    if (typeof t !== 'number' || !Number.isFinite(t)) {
      throw new TypeError('now() must return a finite number of milliseconds');
    }
    return t;
  }

  // Expire waiting items that are at least 24 hours old. Taken items are never
  // swept, however long their worker stays silent.
  function sweep(t) {
    for (const id of waiting) {
      const rec = items.get(id);
      if (t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        waiting.delete(id);
        closeTask(rec);
      }
    }
  }

  // Free the task's slot, but only if this item still holds it.
  function closeTask(rec) {
    if (openByTask.get(rec.task) === rec.id) openByTask.delete(rec.task);
  }

  // Copy of an item, so callers cannot change internal state.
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

  function add(input) {
    const { task, prompt } = fieldsOf(input);
    if (!isText(task)) return refuse('task must be a string');
    if (!isText(prompt) || isBlank(prompt)) return refuse('prompt must not be empty');

    const t = clock();
    sweep(t);
    if (openByTask.has(task)) return refuse('task already has an open item');

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Set(),
      addedAt: t,
    });
    waiting.add(id);
    openByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep(clock());
    if (paused) return [];
    return [...waiting].map((id) => view(items.get(id)));
  }

  function take(id, worker) {
    if (!isText(worker) || isBlank(worker)) return refuse('worker name must not be empty');
    sweep(clock());
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    if (paused) return refuse('paused');
    if (rec.status !== 'waiting') return refuse(`already ${rec.status}`);

    waiting.delete(id);
    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    if (!isText(worker) || isBlank(worker)) return refuse('worker name must not be empty');
    const t = clock();
    sweep(t);

    const rec = items.get(id);
    if (!rec) return refuse('not found');
    // worker is null for items that were never taken (waiting, cancelled, expired).
    if (rec.worker === null) return refuse('not taken');
    if (rec.worker !== worker) return refuse('taken by another worker');

    const { text, outcome, key } = fieldsOf(options);
    if (key !== undefined && !isText(key)) return refuse('key must be a string');
    // A recorded key is a retry: succeed and change nothing.
    if (key !== undefined && rec.keys.has(key)) return { ok: true };

    if (text !== undefined && !isText(text)) return refuse('text must be a string');
    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be done or failed');
    }
    if (text === undefined && !hasOutcome) return refuse('nothing to report');

    if (key !== undefined) rec.keys.add(key);
    // Empty or whitespace-only text is still text, so it is recorded.
    if (text !== undefined) rec.messages.push({ text: redact(text), at: t });
    // The first outcome stands. Later reports only add messages.
    if (hasOutcome && rec.status === 'taken') {
      rec.status = outcome;
      closeTask(rec);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep(clock());
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    if (rec.status !== 'waiting') return refuse(`already ${rec.status}`);

    rec.status = 'cancelled';
    waiting.delete(id);
    closeTask(rec);
    return { ok: true };
  }

  function get(id) {
    sweep(clock());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return {
    add,
    poll,
    take,
    report,
    cancel,
    pause() {
      paused = true;
      return { ok: true };
    },
    resume() {
      paused = false;
      return { ok: true };
    },
    get,
  };
}
```