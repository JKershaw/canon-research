```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
// A service key must not follow a letter or digit directly.
const NOT_AFTER_ALNUM = '(?<![A-Za-z0-9])';

// Applied in order. Each rule is [pattern, replacement].
// Replacements that use $1/$2/$3 keep the surrounding scheme, name, or setting intact.
const REDACTION_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, '.', one or more chars, '.', possibly empty signature.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Bearer values: 16 or more characters; trailing '=' signs are replaced but not counted.
  [/(\bBearer\s+)([A-Za-z0-9._~+\/-]{16,}=*)/gi, '$1' + REDACTED],

  // Authorization: Basic values.
  [/(\bAuthorization:\s*Basic\s+)(\S+)/gi, '$1' + REDACTED],

  // Passwords inside URLs: scheme://user:password@host
  [/(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\/\s:@]*:)([^\/\s@]+)(@)/g, '$1' + REDACTED + '$3'],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED], // always replaced, even after a letter or digit
  [new RegExp(`${NOT_AFTER_ALNUM}(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}glpat-[A-Za-z0-9_-]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}npm_[A-Za-z0-9]{20,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}xox[a-z]-[A-Za-z0-9_-]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}sk-[A-Za-z0-9_-]{16,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}`, 'g'), REDACTED],
  [new RegExp(`${NOT_AFTER_ALNUM}AIza[A-Za-z0-9_-]{30,}`, 'g'), REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits, not part of a longer run.
  [new RegExp(`${NOT_AFTER_ALNUM}(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`, 'g'), REDACTED],

  // Secret values assigned with = or : to names ending in a sensitive word (any case).
  // Values are 8 or more characters. The name and any opening quote are kept.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)\s*[=:]\s*)(["']?)[^\s"'&,;]{8,}/gi,
    '$1$2' + REDACTED,
  ],
];

function redact(text) {
  return REDACTION_RULES.reduce((s, [pattern, replacement]) => s.replace(pattern, replacement), text);
}

const isNonBlank = (s) => typeof s === 'string' && s.trim() !== '';

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue needs a now() function');
  }

  const records = new Map();     // id -> internal record, in add order
  const openByTask = new Map();  // task -> id of its waiting or taken item
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  function release(rec) {
    if (openByTask.get(rec.task) === rec.id) openByTask.delete(rec.task);
  }

  // Expires items that have waited 24 hours. Runs on every call, paused or not.
  // Taken items never expire.
  function sweep(t) {
    for (const rec of records.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        release(rec);
      }
    }
  }

  // Public snapshot, so callers cannot change internal state.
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
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') return refuse('prompt is empty');
      if (openByTask.has(task)) return refuse('task already has an open item');

      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      });
      openByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...records.values()]
        .filter((r) => r.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt)
        .map(view);
    },

    take(id, worker) {
      sweep(now());
      if (paused) return refuse('queue is paused');
      if (!isNonBlank(worker)) return refuse('worker name must be a non-blank string');
      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);
      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (rec.worker === null || worker !== rec.worker) {
        return refuse('only the worker who took this item can report on it');
      }

      const text = opts?.text ?? null;
      const outcome = opts?.outcome ?? null;
      const key = opts?.key ?? null;

      if (text !== null && typeof text !== 'string') return refuse('text must be a string');
      if (key !== null && typeof key !== 'string') return refuse('key must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }

      // A repeated key is a no-op, whatever its contents.
      if (key !== null && rec.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) return refuse('report needs text or an outcome');

      if (key !== null) rec.keys.add(key);
      if (text !== null) rec.messages.push({ text: redact(text), at: t });
      // The first outcome stands. Later ones are ignored without being refused.
      if (outcome !== null && rec.status === 'taken') {
        rec.status = outcome;
        release(rec);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

      rec.status = 'cancelled';
      release(rec);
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
      const rec = records.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```