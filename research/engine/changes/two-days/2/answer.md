```javascript
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 48 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);
const ACTIVE = new Set(['waiting', 'taken']);

// Credential patterns, applied in order. Each replacement keeps any
// scheme, user name or setting name so the text stays readable.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED]'],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[REDACTED]'],

  // GitHub tokens starting ghp_ are replaced even after a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, '[REDACTED]'],

  // Other GitHub tokens, only when not directly after a letter or digit.
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, '[REDACTED]'],

  // Other service keys and tokens, only when not directly after a letter or digit.
  [
    /(?<![A-Za-z0-9])(?:glpat-[A-Za-z0-9_-]{10,}|npm_[A-Za-z0-9]{20,}|xox[a-z]-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}|AIza[A-Za-z0-9_-]{30,})/g,
    '[REDACTED]',
  ],

  // AWS access key IDs: exactly 16 capitals or digits, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, '[REDACTED]'],

  // Bearer values of 16+ characters; trailing '=' is replaced but not counted.
  [/(Bearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/g, '$1[REDACTED]'],

  // Authorization: Basic values.
  [/(Authorization:\s*Basic\s+)\S+/g, '$1[REDACTED]'],

  // Passwords inside URLs: scheme://user:password@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g, '$1[REDACTED]'],

  // Values of 8+ characters assigned to credential-like names (any letter case).
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["']?)[^\s"'&;,]{8,}/gi,
    '$1[REDACTED]',
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => s.trim() === '';

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map(); // id -> internal record
  let nextSeq = 0;
  let paused = false;

  // Expire waiting items that have been waiting for 48 hours or more.
  // Runs on every call, so expiry applies even while paused.
  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= EXPIRY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Copy handed to callers, so they cannot mutate internal state.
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
    add({ task, prompt } = {}) {
      const t = now();
      sweep(t);

      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string' || isBlank(prompt)) return refuse('prompt is empty');

      for (const rec of items.values()) {
        if (rec.task === task && ACTIVE.has(rec.status)) {
          return refuse('task already has an item waiting or taken');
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
        keys: new Set(),
        addedAt: t,
        seq: nextSeq++,
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...items.values()]
        .filter((rec) => rec.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(view);
    },

    take(id, worker) {
      sweep(now());

      if (typeof worker !== 'string' || isBlank(worker)) {
        return refuse('worker name is empty');
      }
      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (paused) return refuse('queue is paused');
      if (rec.status !== 'waiting') return refuse('item is not waiting');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);

      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (rec.worker === null || worker !== rec.worker) {
        return refuse('only the worker holding this item can report on it');
      }

      const { text = null, outcome = null, key = null } = opts ?? {};

      if (text !== null && typeof text !== 'string') return refuse('text must be a string');
      if (key !== null && typeof key !== 'string') return refuse('key must be a string');
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }

      // A repeated key is a no-op, whatever else the report contains.
      if (key !== null && rec.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) {
        return refuse('report needs text, an outcome or both');
      }

      if (text !== null) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later ones are ignored, not refused.
      if (outcome !== null && rec.status === 'taken') {
        rec.status = outcome;
      }
      if (key !== null) {
        rec.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const rec = items.get(id);
      if (!rec) return refuse('not found');
      if (rec.status !== 'waiting') return refuse('only a waiting item can be cancelled');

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
      sweep(now());
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```