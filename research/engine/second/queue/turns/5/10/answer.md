```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Lookbehind: a service key must not directly follow a letter or digit.
const NOT_AFTER_ALNUM = '(?<![A-Za-z0-9])';

// Applied in order. Each rule replaces only the secret itself, keeping the
// surrounding scheme, user name, setting name or "Bearer " word readable.
const SECRET_RULES = [
  // Private key blocks, including ones cut off before the END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. ghp_ is always replaced; the rest must not follow an alphanumeric.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}glpat-[A-Za-z0-9_-]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}npm_[A-Za-z0-9]{20,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}xox[a-z]-[A-Za-z0-9_-]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}sk-[A-Za-z0-9_-]{16,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}AIza[A-Za-z0-9_-]{30,}`, 'g'), REDACTED],

  // AWS access key IDs: exactly 16 capital letters or digits after the prefix.
  [new RegExp(`${NOT_AFTER_ALNUM}(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`, 'g'), REDACTED],

  // Bearer tokens of 16+ characters; trailing '=' signs are part of the secret but not counted.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/g, `$1${REDACTED}`],

  // Basic credentials after "Authorization:".
  [/(\bAuthorization:\s*Basic\s+)[^\s"'<>]+/g, `$1${REDACTED}`],

  // Passwords inside URLs: scheme://user:password@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g, `$1${REDACTED}`],

  // Values of 8+ characters assigned to names ending in password, passwd, secret,
  // token, or an API/access/private/secret key. Case-insensitive.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|secret[_ -]?key)\s*[=:]\s*["']?)[^\s"'&;,]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isNonBlank = (s) => typeof s === 'string' && s.trim() !== '';
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  // Expiry is evaluated lazily at the start of every method, so it applies
  // even while the queue is paused.
  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.createdAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
  }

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

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};

    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string') return refuse('prompt must be a string');
    if (prompt.trim() === '') return refuse('prompt is empty');

    for (const rec of items.values()) {
      if (rec.task === task && (rec.status === 'waiting' || rec.status === 'taken')) {
        return refuse('task already has an active item');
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
      createdAt: t,
      seq: ++seq,
      keys: new Set(),
      outcomeSet: false,
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq)
      .map(snapshot);
  }

  function take(id, worker) {
    sweep(now());
    if (!isNonBlank(worker)) return refuse('worker name is empty');
    if (paused) return refuse('queue is paused');

    const rec = items.get(id);
    if (!rec) return refuse('no such item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, options) {
    const t = now();
    sweep(t);
    const { text = null, outcome = null, key = null } = options ?? {};

    const rec = items.get(id);
    if (!rec) return refuse('no such item');
    if (rec.worker === null || worker !== rec.worker) {
      return refuse('only the worker who took the item can report');
    }
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (text !== null && typeof text !== 'string') return refuse('text must be a string');
    if (key !== null && typeof key !== 'string') return refuse('key must be a string');

    // A repeated key is a no-op, checked before the content requirement.
    if (key !== null && rec.keys.has(key)) return { ok: true };

    if (text === null && outcome === null) {
      return refuse('report needs text or an outcome');
    }

    if (key !== null) rec.keys.add(key);
    if (text !== null) rec.messages.push({ text: redact(text), at: t });
    if (outcome !== null && !rec.outcomeSet) {
      rec.status = outcome;
      rec.outcomeSet = true;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse('no such item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
    rec.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    sweep(now());
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep(now());
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```