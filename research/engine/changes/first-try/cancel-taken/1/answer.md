```javascript
// work-queue.js
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns, applied in order to report text before it is stored.
// Each entry is [regex, replacement]. Replacements that keep context use capture groups.
const CREDENTIAL_PATTERNS = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi, REDACTED],

  // JSON Web Tokens: header and payload both start with "eyJ" (base64 of "{\"").
  [/\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]*/g, REDACTED],

  // GitHub: classic tokens (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained PATs.
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/g, REDACTED],
  [/\bgithub_pat_\w{22,}/g, REDACTED],

  // GitLab: personal, deploy and runner tokens.
  [/\bgl(?:pat|dt|rt)-[\w-]{20,}/g, REDACTED],

  // npm access tokens.
  [/\bnpm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack tokens.
  [/\bxox[abposr]-[0-9A-Za-z-]{10,}/g, REDACTED],

  // Anthropic and OpenAI keys.
  [/\bsk-ant-[\w-]{20,}/g, REDACTED],
  [/\bsk-(?:proj-|svcacct-|admin-)?[\w-]{20,}/g, REDACTED],

  // Stripe secret, restricted and publishable keys, and webhook secrets.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bwhsec_[A-Za-z0-9]{16,}/g, REDACTED],

  // Google API keys.
  [/\bAIza[\w-]{35}/g, REDACTED],

  // AWS access key IDs.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],

  // Bearer and Basic authorization values. The scheme stays readable. A value must be
  // at least 8 characters and contain a digit or symbol, so ordinary prose such as
  // "Basic authentication" is left alone.
  [/\b(Bearer|Basic)(\s+)(?=[\w\-.~+/]*[\d\-.~+/])[\w\-.~+/]{8,}=*/gi, '$1$2[REDACTED]'],

  // Passwords inside URLs: scheme://user:PASSWORD@host. Only the password is replaced.
  [/(\b[a-z][a-z\d+.-]*:\/\/[^\s:/?#@]*:)[^\s/?#@]+(?=@)/gi, '$1[REDACTED]'],

  // Values of 8+ characters assigned with = or : to a name ending in password, passwd,
  // secret, token, or an API, access, private or secret key. Only the value is replaced.
  [/((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["']?)([^\s"'&,;]{8,})/gi, '$1[REDACTED]'],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of CREDENTIAL_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isString = (value) => typeof value === 'string';
const isBlank = (value) => value.trim() === '';
const isAbsent = (value) => value === undefined || value === null;
const isActive = (status) => status === 'waiting' || status === 'taken';
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map();
  let nextId = 1;
  let paused = false;

  // Expire items that have waited for 24 hours. Runs before every operation,
  // so it applies even while the queue is paused. Taken items never expire.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

  // Returns a copy so callers cannot change internal state.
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

  function add({ task, prompt } = {}) {
    sweep();
    if (!isString(task) || isBlank(task)) return refuse('task required');
    if (!isString(prompt) || isBlank(prompt)) return refuse('prompt required');
    for (const item of items.values()) {
      if (item.task === task && isActive(item.status)) {
        return refuse('task already has an item waiting or taken');
      }
    }
    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt, // kept exactly as given
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.id - b.id)
      .map(snapshot);
  }

  function take(id, worker) {
    sweep();
    if (!isString(worker) || isBlank(worker)) return refuse('worker required');
    if (paused) return refuse('queue is paused');
    const item = items.get(id);
    if (!item) return refuse('no such item');
    if (item.status !== 'waiting') return refuse('item is not waiting');
    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse('no such item');
    if (!isString(worker) || isBlank(worker)) return refuse('worker required');
    // item.worker is null until taken, so a waiting item always refuses here.
    if (item.worker !== worker) return refuse('only the worker who took this item can report on it');

    const hasText = !isAbsent(text);
    const hasOutcome = !isAbsent(outcome);
    const hasKey = !isAbsent(key);

    if (hasText && !isString(text)) return refuse('text must be a string');
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be "done" or "failed"');
    }
    if (!hasText && !hasOutcome) return refuse('report needs text, an outcome or both');
    if (hasKey && !isString(key)) return refuse('key must be a string');

    // A repeated key is accepted and changes nothing.
    if (hasKey && item.keys.has(key)) return { ok: true };

    if (hasText) {
      item.messages.push({ text: redact(text), at: now() });
    }
    // Only a taken item takes an outcome. Once done, failed or cancelled, the
    // first outcome stands and later ones are ignored.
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
    if (!item) return refuse('no such item');
    if (!isActive(item.status)) return refuse('item is already over');
    item.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    sweep();
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep();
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