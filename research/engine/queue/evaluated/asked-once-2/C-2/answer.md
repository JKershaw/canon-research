```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents. Every method is synchronous.
// Methods that can refuse return { ok: false, reason } instead of throwing.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Redaction rules, applied in order. Each entry is [pattern, replacement].
// Credentials recognised by form come first, then the context-based rules.
const SECRET_RULES = [
  // Private key blocks, including blocks cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?:-----)?[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?:-----)?|$)/g, REDACTED],

  // JSON Web Tokens: a base64url header starting "eyJ", a payload, and an optional signature.
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // GitHub. ghp_ tokens are caught at any length, even directly after letters or digits.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/\b(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],

  // GitLab, npm, Slack.
  [/\bglpat-[A-Za-z0-9_-]+/g, REDACTED],
  [/\bnpm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]+/g, REDACTED],
  [/\bxapp-[A-Za-z0-9-]+/g, REDACTED],

  // Anthropic and OpenAI.
  [/\bsk-ant-[A-Za-z0-9_-]+/g, REDACTED],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{8,}/g, REDACTED],

  // Stripe.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g, REDACTED],
  [/\bwhsec_[A-Za-z0-9]+/g, REDACTED],

  // AWS access key IDs.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/\bAIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/\bya29\.[0-9A-Za-z_-]+/g, REDACTED],

  // Bearer tokens of 16+ characters. The scheme word is kept.
  [/\b(Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, '$1' + REDACTED],

  // Basic authorization header values, in an Authorization header...
  [/\b((?:Proxy-)?Authorization["']?\s*[:=]\s*["']?\s*Basic\s+)[^\s"'`,;]+/gi, '$1' + REDACTED],
  // ...and bare "Basic <base64>" values, which must look like base64 (contain a digit, + or /)
  // so that ordinary prose such as "Basic checks" is left alone.
  [/\b(Basic\s+)(?=[A-Za-z0-9+\/]*[0-9+\/])[A-Za-z0-9+\/]{8,}={0,2}/g, '$1' + REDACTED],

  // Passwords in URLs: scheme://user:password@host keeps everything except the password.
  [/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@\/]+(?=@)/g, '$1' + REDACTED],

  // Values of 8+ characters assigned with = or : to a name ending in password, passwd, secret,
  // token, or api key / access key / private key / secret key, in any case, with or without quotes.
  // The name and the quotes are kept.
  [
    /(?<![A-Za-z0-9_.-])(["']?[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?\s*[=:]\s*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|[^\s"',;&]{8,})/gi,
    assignmentReplacement,
  ],
];

function assignmentReplacement(match, prefix, doubleQuoted, singleQuoted) {
  if (doubleQuoted !== undefined) return `${prefix}"${REDACTED}"`;
  if (singleQuoted !== undefined) return `${prefix}'${REDACTED}'`;
  return prefix + REDACTED;
}

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const asObject = (v) => (v !== null && typeof v === 'object' ? v : {});
const isString = (v) => typeof v === 'string';
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = () => Date.now() } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function');
  }

  // id -> { item, createdAt, keys }
  // `keys` holds the report keys accepted for this item. It is per item, so the same key
  // on another item is unrelated.
  // Map iteration follows insertion order, which is oldest first.
  const records = new Map();
  let lastId = 0;
  let paused = false;

  // Waiting items that have aged 24 hours or more become expired.
  // Taken items never expire. This runs at the start of every method so that
  // status is always current.
  function expire(t) {
    for (const rec of records.values()) {
      if (rec.item.status === 'waiting' && t - rec.createdAt >= DAY_MS) {
        rec.item.status = 'expired';
      }
    }
  }

  // Return copies so callers cannot change queue state through the returned objects.
  function snapshot(item) {
    return { ...item, messages: item.messages.map((m) => ({ ...m })) };
  }

  function add(options) {
    const t = now();
    expire(t);

    const { task, prompt } = asObject(options);
    if (!isString(task)) return fail('task must be a string');
    if (!isString(prompt)) return fail('prompt must be a string');
    if (prompt.trim() === '') return fail('prompt is empty');

    for (const { item } of records.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return fail('task already has an active item');
      }
    }

    const id = ++lastId;
    records.set(id, {
      item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
      createdAt: t,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    expire(now());
    if (paused) return [];
    const out = [];
    for (const { item } of records.values()) {
      if (item.status === 'waiting') out.push(snapshot(item));
    }
    return out;
  }

  function take(id, worker) {
    expire(now());
    if (!isString(worker) || worker.trim() === '') return fail('worker name is required');
    if (paused) return fail('queue is paused');

    const rec = records.get(id);
    if (!rec) return fail('no such item');
    if (rec.item.status !== 'waiting') return fail(`item is ${rec.item.status}`);

    rec.item.status = 'taken';
    rec.item.worker = worker;
    return { ok: true, item: snapshot(rec.item) };
  }

  function report(id, worker, options) {
    const t = now();
    expire(t);

    const { text, outcome, key } = asObject(options);
    const rec = records.get(id);
    if (!rec) return fail('no such item');
    if (!isString(worker) || rec.item.worker !== worker) {
      return fail('only the worker that took the item can report');
    }
    if (key != null && !isString(key)) return fail('key must be a string');

    // A key already accepted for this item is a no-op, whatever the contents are.
    if (key != null && rec.keys.has(key)) return { ok: true };

    if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be done or failed');
    }
    if (text != null && !isString(text)) return fail('text must be a string');
    if (text == null && outcome == null) return fail('report needs text or an outcome');

    // Validation has passed, so the key is used up only now. A refused report keeps its key.
    if (key != null) rec.keys.add(key);
    if (text != null) rec.item.messages.push({ text: redact(text), at: t });
    // The first outcome stands. Later outcomes are ignored once the item is no longer taken.
    if (outcome != null && rec.item.status === 'taken') rec.item.status = outcome;

    return { ok: true };
  }

  function cancel(id) {
    expire(now());
    const rec = records.get(id);
    if (!rec) return fail('no such item');
    if (rec.item.status !== 'waiting') return fail(`item is ${rec.item.status}`);
    rec.item.status = 'cancelled';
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
    expire(now());
    const rec = records.get(id);
    return rec ? snapshot(rec.item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```