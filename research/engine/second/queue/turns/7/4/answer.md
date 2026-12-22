```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns. Order in `redact` matters: structured secrets are removed
// first so later rules never see fragments of them.

// Private key blocks, including ones cut off before their END line.
const PRIVATE_KEY =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;

// JSON Web Tokens: the whole token is replaced.
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// "Authorization: Basic <value>": keep the scheme, replace the value.
const BASIC_AUTH = /\b(authorization:\s*basic\s+)([A-Za-z0-9+\/_-]+=*)/gi;

// "Bearer <token>" with 16+ token characters (trailing '=' not counted).
const BEARER = /\b(bearer\s+)([A-Za-z0-9\-._~+\/]{16,}=*)/gi;

// Passwords inside URLs: scheme://user:PASSWORD@host
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)([^\s\/@]+)@/g;

// Service keys and tokens. Prefixes are case-sensitive.
const SERVICE_TOKENS = [
  // Always replaced, even directly after a letter or digit.
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

// AWS access key IDs: exactly 16 capital letters or digits after the prefix.
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// Assignments to sensitive names. The value stops at whitespace, quotes,
// backticks, commas, semicolons or round brackets, and needs 8+ characters.
// Only the value is replaced; the name and separator stay readable.
const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*["'`]?)[^\s"'`,;()]{8,}/gi;

function redact(text) {
  let s = text;
  s = s.replace(PRIVATE_KEY, REDACTED);
  s = s.replace(JWT, REDACTED);
  s = s.replace(BASIC_AUTH, `$1${REDACTED}`);
  s = s.replace(BEARER, `$1${REDACTED}`);
  s = s.replace(URL_PASSWORD, `$1${REDACTED}@`);
  for (const re of SERVICE_TOKENS) s = s.replace(re, REDACTED);
  s = s.replace(AWS_KEY, REDACTED);
  s = s.replace(ASSIGNMENT, `$1${REDACTED}`);
  return s;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();
  let seq = 0;
  let paused = false;

  // Expire waiting items older than 24 hours. Runs before every operation,
  // including while paused. Taken items never expire.
  function sweep(t) {
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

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

  function isTaskActive(task) {
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return true;
      }
    }
    return false;
  }

  return {
    add({ task, prompt } = {}) {
      sweep(now());

      if (typeof task !== 'string') return { ok: false, reason: 'task must be a string' };
      if (typeof prompt !== 'string' || prompt.trim() === '') {
        return { ok: false, reason: 'prompt is empty' };
      }
      if (isTaskActive(task)) return { ok: false, reason: 'task is already queued' };

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        seq: seq++,
        reportKeys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];

      return [...items.values()]
        .filter((item) => item.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(snapshot);
    },

    take(id, worker) {
      sweep(now());

      if (paused) return { ok: false, reason: 'queue is paused' };
      if (typeof worker !== 'string' || worker.trim() === '') {
        return { ok: false, reason: 'worker name is required' };
      }
      const item = items.get(id);
      if (!item) return { ok: false, reason: 'no such item' };
      if (item.status !== 'waiting') return { ok: false, reason: 'item is not waiting' };

      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, opts) {
      sweep(now());

      const { text = null, outcome = null, key = null } = opts ?? {};
      const item = items.get(id);
      if (!item) return { ok: false, reason: 'no such item' };
      if (item.worker === null || item.worker !== worker) {
        return { ok: false, reason: 'not the worker who took this item' };
      }
      if (text !== null && typeof text !== 'string') {
        return { ok: false, reason: 'text must be a string' };
      }
      if (key !== null && typeof key !== 'string') {
        return { ok: false, reason: 'key must be a string' };
      }
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return { ok: false, reason: 'invalid outcome' };
      }

      // A repeated key is accepted as a no-op, even if its contents differ.
      if (key !== null && item.reportKeys.has(key)) return { ok: true };

      if (text === null && outcome === null) {
        return { ok: false, reason: 'report needs text or an outcome' };
      }

      if (text !== null) {
        item.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands; later ones are ignored.
      if (outcome !== null && item.status === 'taken') {
        item.status = outcome;
      }
      if (key !== null) item.reportKeys.add(key);

      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const item = items.get(id);
      if (!item) return { ok: false, reason: 'no such item' };
      if (item.status !== 'waiting') return { ok: false, reason: 'item is not waiting' };

      item.status = 'cancelled';
      return { ok: true };
    },

    pause() {
      sweep(now());
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep(now());
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep(now());
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```