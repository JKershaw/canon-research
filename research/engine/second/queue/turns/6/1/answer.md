```javascript
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Each entry is [pattern, replacement].
const CREDENTIAL_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, '.', part, '.', signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED], // always replaced, even after a letter or digit
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 20 letters/digits as a whole run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: 16+ token characters; trailing '=' signs are also replaced.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, `$1${REDACTED}`],

  // Authorization: Basic values.
  [/(\bAuthorization:\s*Basic\s+)[A-Za-z0-9+\/_-]+=*/gi, `$1${REDACTED}`],

  // Passwords inside URLs: scheme://user:PASSWORD@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g, `$1${REDACTED}`],

  // Assignments to secret-like names. The value ends before whitespace,
  // quotes, backtick, comma, semicolon or round brackets, and must be 8+ chars.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of CREDENTIAL_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function refuse(reason) {
  return { ok: false, reason };
}

function isBlank(s) {
  return s.trim() === '';
}

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  const items = new Map(); // id -> internal item, in insertion order
  let paused = false;

  // Expire waiting items that are 24 hours old. Runs before every method,
  // so expiry happens even while the queue is paused.
  function sweep() {
    const t = clock();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= EXPIRY_MS) {
        item.status = 'expired';
      }
    }
  }

  // Snapshot returned to callers, so they cannot mutate internal state.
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

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string' || isBlank(prompt)) return refuse('prompt is empty');

    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return refuse('task already has an open item');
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
      addedAt: clock(),
      acceptedKeys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt) // stable sort keeps insertion order on ties
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string' || isBlank(worker)) return refuse('worker name is empty');
    if (paused) return refuse('queue is paused');
    const item = items.get(id);
    if (!item) return refuse('no such item');
    if (item.status !== 'waiting') return refuse('item is not waiting');

    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, options) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse('no such item');
    if (item.worker === null) return refuse('item has not been taken');
    if (worker !== item.worker) return refuse('only the worker who took the item can report');

    const { text = null, outcome = null, key = null } = options ?? {};

    // Type checks come first. An invalid outcome is refused even for a repeated key.
    if (text !== null && typeof text !== 'string') return refuse('text must be a string');
    if (key !== null && typeof key !== 'string') return refuse('key must be a string');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be "done" or "failed"');
    }

    // A repeated key is accepted as a no-op.
    if (key !== null && item.acceptedKeys.has(key)) return { ok: true };

    if (text === null && outcome === null) return refuse('report needs text or an outcome');

    if (text !== null) {
      item.messages.push({ text: redact(text), at: clock() });
    }
    // The first outcome stands; later ones are ignored.
    if (outcome !== null && item.status === 'taken') {
      item.status = outcome;
    }
    if (key !== null) {
      item.acceptedKeys.add(key);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse('no such item');
    if (item.status !== 'waiting') return refuse('only a waiting item can be cancelled');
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
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```