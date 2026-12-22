```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// Applied in order. Each rule replaces only the secret itself, so schemes,
// user names and setting names stay readable.
const REDACTION_RULES = [
  // Private key blocks, including blocks cut off before their END line.
  {
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  },
  // JSON Web Tokens: eyJ + 8 or more chars, a dot, a part, a dot, and a signature that may be empty.
  {
    re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  },
  // GitHub prefix ghp_ is always replaced, even after a letter or digit.
  {
    re: /ghp_[A-Za-z0-9_]+/g,
  },
  // Service keys and tokens. Those that follow a letter or digit are left alone.
  { re: /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g },
  { re: /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g },
  { re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g },
  { re: /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g },
  { re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g },
  { re: /(?<![A-Za-z0-9])(?:sk_live_|sk_test_|rk_live_|rk_test_)[A-Za-z0-9_]{10,}/g },
  { re: /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g },
  // AWS access key IDs: exactly 16 capitals or digits after the prefix.
  { re: /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g },
  // Bearer values: 16 or more token characters, then optional trailing '='.
  {
    re: /\b(Bearer)(\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi,
    sub: (_m, scheme, space) => `${scheme}${space}${REDACTED}`,
  },
  // Basic credentials, only when preceded by "Authorization:".
  {
    re: /\b(Authorization:\s*Basic\s+)[A-Za-z0-9+\/_-]+=*/gi,
    sub: (_m, head) => head + REDACTED,
  },
  // Passwords inside URLs: scheme://user:password@host
  {
    re: /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/g,
    sub: (_m, head) => head + REDACTED,
  },
  // Assigned secrets. Quotes or backticks around the name or the value are kept.
  {
    re: /(password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(["'`]?)([ \t]*[=:][ \t]*)(["'`]?)[^\s"'`,;()]{8,}/gi,
    sub: (_m, name, q1, sep, q2) => name + q1 + sep + q2 + REDACTED,
  },
];

function redact(text) {
  let out = text;
  for (const rule of REDACTION_RULES) {
    out = out.replace(rule.re, rule.sub ?? (() => REDACTED));
  }
  return out;
}

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue needs a now() function');
  }

  const items = new Map();
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  // Expires waiting items older than 24 hours. Runs on every call, even while paused.
  function sweep(t) {
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

  // Returns a detached snapshot so callers cannot mutate queue state.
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

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return fail('task must be a string');
    if (typeof prompt !== 'string' || prompt.trim() === '') return fail('prompt is empty');
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return fail('task already has an active item');
      }
    }
    const id = randomUUID();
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
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt) // stable sort keeps insertion order on ties
      .map(copy);
  }

  function take(id, worker) {
    sweep(now());
    if (paused) return fail('queue is paused');
    if (typeof worker !== 'string' || worker.trim() === '') return fail('worker name is empty');
    const item = items.get(id);
    if (!item) return fail('no such item');
    if (item.status !== 'waiting') return fail(`item is ${item.status}`);
    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: copy(item) };
  }

  function report(id, worker, options) {
    const t = now();
    sweep(t);
    const { text = null, outcome = null, key = null } = options ?? {};
    const item = items.get(id);
    if (!item) return fail('no such item');
    if (text !== null && typeof text !== 'string') return fail('text must be a string');
    if (key !== null && typeof key !== 'string') return fail('key must be a string');
    if (outcome !== null && !OUTCOMES.has(outcome)) return fail('outcome must be done or failed');
    if (item.worker === null) return fail('item has not been taken');
    if (worker !== item.worker) return fail('only the worker who took the item can report');
    // A repeated key is accepted as a no-op, whatever its contents.
    if (key !== null && item.keys.has(key)) return { ok: true };
    if (text === null && outcome === null) return fail('report needs text or an outcome');

    if (key !== null) item.keys.add(key);
    if (text !== null) item.messages.push({ text: redact(text), at: t });
    // The first outcome stands. Later ones are ignored but the text is still kept.
    if (outcome !== null && item.status === 'taken') item.status = outcome;
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const item = items.get(id);
    if (!item) return fail('no such item');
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
    sweep(now());
    const item = items.get(id);
    return item ? copy(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```