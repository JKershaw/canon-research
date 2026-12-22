```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const ACTIVE = new Set(['waiting', 'taken']);

// Redaction rules, applied in order. Each is [pattern, replacement].
// Replacements that keep a scheme, user name or setting name use $1 / $2.
const RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, '.', part, '.', signature that may be empty.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. Everything except ghp_ is left alone when it
  // directly follows a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: the whole run of letters/digits must be exactly 20 long.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: keep the word, drop the value and any trailing '='.
  [/(?<![A-Za-z0-9])(Bearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`],

  // Basic authorization credentials (scheme word is kept).
  [/(Authorization:\s*Basic\s+)\S+/gi, `$1${REDACTED}`],

  // Passwords inside URLs: keep scheme and user name.
  [/([a-z][a-z0-9+.\-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+@/gi, `$1${REDACTED}@`],

  // Secret assignments (name=value or name: value), 8+ character values.
  [
    /([A-Za-z0-9_.\-]*(?:password|passwd|secret|token|api[_\- ]?key|access[_\- ]?key|private[_\- ]?key|secret[_\- ]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/**
 * In-memory work queue for coding-agent prompts.
 * All methods are synchronous. Refusals return { ok: false, reason }.
 */
export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : Date.now;

  const items = new Map();        // id -> internal record, in add order
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isBlank = (s) => s.trim() === '';

  // Single place where status changes, so the per-task slot stays accurate.
  function setStatus(item, status) {
    if (
      ACTIVE.has(item.status) &&
      !ACTIVE.has(status) &&
      activeByTask.get(item.task) === item.id
    ) {
      activeByTask.delete(item.task);
    }
    item.status = status;
  }

  // Expire items that have waited 24 hours. Runs at the start of every call,
  // so results always reflect the current time, even while paused.
  function sweep(t = clock()) {
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        setStatus(item, 'expired');
      }
    }
  }

  // Copy handed to callers, so internal state cannot be changed from outside.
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

  return {
    add({ task, prompt } = {}) {
      const t = clock();
      sweep(t);
      if (typeof task !== 'string') return refuse('invalid task');
      if (typeof prompt !== 'string') return refuse('invalid prompt');
      if (isBlank(prompt)) return refuse('empty prompt');
      if (activeByTask.has(task)) return refuse('task already active');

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
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const item of items.values()) {
        if (item.status === 'waiting') waiting.push(view(item));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      if (typeof worker !== 'string' || isBlank(worker)) return refuse('invalid worker');
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (paused) return refuse('paused');
      if (item.status !== 'waiting') return refuse('not waiting');

      item.worker = worker;
      setStatus(item, 'taken');
      return { ok: true, item: view(item) };
    },

    report(id, worker, options) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.worker === null || worker !== item.worker) return refuse('not your item');

      const { text, outcome, key } = options ?? {};
      const t = text ?? null;
      const o = outcome ?? null;
      const k = key ?? null;

      if (t !== null && typeof t !== 'string') return refuse('invalid text');
      if (k !== null && typeof k !== 'string') return refuse('invalid key');
      if (o !== null && o !== 'done' && o !== 'failed') return refuse('invalid outcome');

      // A repeated key is a no-op, even if the contents differ or are empty.
      if (k !== null && item.keys.has(k)) return { ok: true };

      if (t === null && o === null) return refuse('empty report');

      if (k !== null) item.keys.add(k);
      if (t !== null) item.messages.push({ text: redact(t), at: clock() });
      // Only the first outcome counts. Later ones are ignored, not refused.
      if (o !== null && item.status === 'taken') setStatus(item, o);

      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse('not waiting');

      setStatus(item, 'cancelled');
      return { ok: true };
    },

    pause() {
      sweep();
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep();
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```