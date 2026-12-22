```javascript
// work-queue.mjs
//
// In-memory queue of prompts for coding agents. Every method is synchronous.
// Expiry is applied lazily: each call first sweeps waiting items older than 24h.
//
// Interpretation choices:
// - Bearer is matched case-insensitively, as HTTP auth schemes are.
// - The gh[ousr]_ / github_pat_ family and the sk_/rk_ family use the
//   "no -" character set given in the spec.
// - Keys are deduplicated per item, and only accepted reports record a key.

import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns, applied in order. Later patterns see earlier output.
const SECRET_PATTERNS = [
  // Private key blocks. An unterminated block runs to the end of the text.
  {
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    to: REDACTED,
  },
  // JSON Web Tokens: eyJ + 8+ chars, '.', second part, '.', possibly empty signature.
  {
    re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
    to: REDACTED,
  },
  // ghp_ is always replaced, even after a letter or digit.
  { re: /ghp_[A-Za-z0-9_]+/g, to: REDACTED },
  // Other service keys and tokens. Not replaced directly after a letter or digit.
  { re: /(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, to: REDACTED },
  // AWS access key IDs: exactly 16 more capitals/digits, not part of a longer run.
  { re: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, to: REDACTED },
  // Bearer values: 16+ token characters. Trailing '=' is replaced but not counted.
  { re: /(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, to: `$1${REDACTED}` },
  // Basic authorization values (only after "Authorization:").
  { re: /(Authorization:\s*Basic\s+)\S+/gi, to: `$1${REDACTED}` },
  // Passwords inside URLs: scheme://user:PASSWORD@host
  {
    re: /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g,
    to: `$1${REDACTED}`,
  },
  // Values of 8+ chars assigned with = or : to a name ending in a secret word.
  {
    re: /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_.-]?key|access[_.-]?key|private[_.-]?key|secret[_.-]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi,
    to: `$1${REDACTED}`,
  },
];

function redact(text) {
  let out = text;
  for (const { re, to } of SECRET_PATTERNS) out = out.replace(re, to);
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record, insertion order = oldest first
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isNonBlank = (s) => typeof s === 'string' && s.trim() !== '';

  // Expire waiting items that have been waiting for 24 hours. Taken items never expire.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.createdAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Public snapshot of an item, so callers cannot mutate internal state.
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

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('invalid task');
      if (typeof prompt !== 'string') return refuse('invalid prompt');
      if (prompt.trim() === '') return refuse('empty prompt');
      for (const rec of items.values()) {
        if (rec.task === task && (rec.status === 'waiting' || rec.status === 'taken')) {
          return refuse('task busy');
        }
      }
      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt, // kept exactly as given
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(), // private: keys of accepted reports
        createdAt: now(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const out = [];
      for (const rec of items.values()) {
        if (rec.status === 'waiting') out.push(view(rec));
      }
      return out;
    },

    take(id, worker) {
      sweep();
      if (!isNonBlank(worker)) return refuse('invalid worker');
      if (paused) return refuse('paused');
      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (rec.status !== 'waiting') return refuse('not waiting');
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      sweep();
      const { text = null, outcome = null, key = null } = opts ?? {};

      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (text !== null && typeof text !== 'string') return refuse('invalid text');
      if (key !== null && typeof key !== 'string') return refuse('invalid key');

      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (rec.worker === null || rec.worker !== worker) return refuse('not the worker');

      // Repeated key on this item: succeed and change nothing.
      if (key !== null && rec.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) return refuse('empty report');

      if (key !== null) rec.keys.add(key);
      if (text !== null) rec.messages.push({ text: redact(text), at: now() });
      // The first outcome stands. Only a taken item takes one.
      if (outcome !== null && rec.status === 'taken') rec.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (rec.status !== 'waiting') return refuse('not waiting');
      rec.status = 'cancelled';
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```