```js
// work-queue.mjs
//
// In-memory queue of prompts for coding agents. Every method is synchronous and
// refuses with { ok: false, reason } instead of throwing.
//
// Choices where the spec left room:
// - pause() stops poll() from listing anything and stops take(). add(), report()
//   and cancel() keep working, and waiting items still expire on schedule.
// - poll() lists waiting items in the order they were added.
// - Ids are sequential strings, unique within one queue.
// - Every returned item is a copy, so callers cannot change queue state by
//   mutating what they were given.
// - Redaction is best effort. It covers the credential shapes in the spec, not
//   arbitrary secrets, and it runs only on report text.
// - Each pattern is written to run in linear time on large input. Patterns that
//   could start anywhere in a long run of characters are guarded by lookbehinds,
//   which prevents quadratic rescans.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Private key blocks of every kind (PEM, OpenSSH, PGP, ...). With no END line,
// the block runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi;

// GitHub tokens: no leading boundary, no minimum length. The body may contain
// dots, so a JWT embedded after the prefix is redacted whole.
const GITHUB_TOKEN = /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g;

// Other prefixed keys. The leading boundary stops matches inside longer words
// ("risk-..." is not "sk-..."). The minimum length stops ordinary words such as
// "sk-learn" and "npm_config" from being redacted.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])gl(?:pat|dt|rt|soat|cbt|ptt)-[A-Za-z0-9_-]{20,}/g, // GitLab
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g,                              // npm
  /(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]{10,}/g,                     // Slack
  /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{20,}/g,                         // Anthropic
  /(?<![A-Za-z0-9])sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g,   // OpenAI
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g,              // Stripe secret and restricted (pk_ is left alone)
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16,}/g,                        // AWS access key IDs
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35,}/g,                            // Google API keys
];

// JSON Web Tokens: three base64url segments, the header starting "eyJ".
const JWT = /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/g;

// Bearer tokens: redacted from 16 characters, not counting trailing dots.
const BEARER = /(\bBearer\s+)([A-Za-z0-9._~+\/-]+=*)/gi;

// Basic credentials: only inside an Authorization header, at any length.
const BASIC_AUTH = /(\bAuthorization:\s*Basic\s+)([A-Za-z0-9+\/_-]+={0,2})/gi;

// Passwords in URLs: scheme://user:PASSWORD@host. The user name and host stay.
const URL_PASSWORD =
  /((?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/?#@:]*:)([^\s\/?#@]+)(@)/g;

// Assigned secrets. The setting's name must end in password, passwd, secret,
// token, or an api/access/private/secret key (words run together or joined by
// _ or -). The value runs up to a space, quote, comma, semicolon or parenthesis,
// and is redacted only at 8 characters or more. An & does not end it.
const ASSIGNED_SECRET =
  /((?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[:=][ \t]*["']?)[^\s'",;()]{8,}/gi;

function redact(text) {
  // Whole blocks and prefixed tokens first, so the generic rules see less.
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_TOKEN, REDACTED);
  for (const pattern of PREFIXED_KEYS) out = out.replace(pattern, REDACTED);
  out = out.replace(JWT, REDACTED);
  out = out.replace(BEARER, (match, head, token) => {
    let end = token.length;
    while (end > 0 && token[end - 1] === '.') end--;
    return end >= 16 ? head + REDACTED + token.slice(end) : match;
  });
  out = out.replace(BASIC_AUTH, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}$3`);
  out = out.replace(ASSIGNED_SECRET, `$1${REDACTED}`);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now = () => Date.now() } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const items = new Map();      // id -> item, every item ever added (never removed)
  const waiting = new Map();    // id -> item, waiting items in add order
  const openByTask = new Map(); // task -> id of its waiting or taken item
  let nextId = 1;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const absent = (value) => value === undefined || value === null;

  function nameProblem(value, label) {
    if (typeof value !== 'string') return `${label} must be a string`;
    if (value.trim() === '') return `${label} is blank`;
    return null;
  }

  function lookup(id) {
    return typeof id === 'string' ? (items.get(id) ?? null) : null;
  }

  // Copy out, so callers cannot change queue state through what they hold.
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

  // Ends a waiting or taken item for good and frees its task for a new add.
  function settle(item, status) {
    item.status = status;
    waiting.delete(item.id);
    if (openByTask.get(item.task) === item.id) openByTask.delete(item.task);
  }

  // Expires waiting items that have reached 24 hours. Runs at the start of every method.
  function sweep(t) {
    for (const item of waiting.values()) {
      if (t - item.addedAt >= DAY_MS) settle(item, 'expired');
    }
  }

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return fail('task must be a string');
    if (typeof prompt !== 'string') return fail('prompt must be a string');
    if (prompt.trim() === '') return fail('prompt is blank');
    if (openByTask.has(task)) return fail('task already has an open item');

    const item = {
      id: String(nextId++),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Set(),
    };
    items.set(item.id, item);
    waiting.set(item.id, item);
    openByTask.set(task, item.id);
    return { ok: true, id: item.id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...waiting.values()].map(view);
  }

  function take(id, worker) {
    sweep(now());
    const item = lookup(id);
    if (!item) return fail('unknown item');
    const problem = nameProblem(worker, 'worker');
    if (problem) return fail(problem);
    if (paused) return fail('queue is paused');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);
    item.status = 'taken';
    item.worker = worker;
    waiting.delete(item.id);
    return { ok: true, item: view(item) };
  }

  function report(id, worker, options) {
    const t = now();
    sweep(t);
    const { text, outcome, key } = options ?? {};
    const item = lookup(id);
    if (!item) return fail('unknown item');
    const problem = nameProblem(worker, 'worker');
    if (problem) return fail(problem);
    if (item.worker !== worker) return fail('only the worker that took the item can report');
    if (!absent(key) && typeof key !== 'string') return fail('key must be a string');
    // A retry: this key is already recorded, so accept and change nothing.
    if (!absent(key) && item.keys.has(key)) return { ok: true };
    if (!absent(text) && typeof text !== 'string') return fail('text must be a string');
    if (!absent(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be done or failed');
    }
    if (absent(text) && absent(outcome)) return fail('report needs text or an outcome');

    // Validation is complete; only now change state.
    if (!absent(text)) item.messages.push({ text: redact(text), at: t });
    // The first outcome stands: only a taken item changes status.
    if (!absent(outcome) && item.status === 'taken') settle(item, outcome);
    if (!absent(key)) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const item = lookup(id);
    if (!item) return fail('unknown item');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);
    settle(item, 'cancelled');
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
    const item = lookup(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```