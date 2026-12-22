```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const ACTIVE = new Set(['waiting', 'taken']);

// Applied in order. Each pattern replaces only the secret, keeping the surrounding text.
const REDACTIONS = [
  // Private key blocks, including ones cut off before the end marker
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  // JSON Web Tokens
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, '[REDACTED]'],
  // GitHub tokens (ghp_ is replaced even after a letter or digit)
  [/ghp_[A-Za-z0-9_]+|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, '[REDACTED]'],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, '[REDACTED]'],
  // AWS access key IDs
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, '[REDACTED]'],
  // Bearer tokens (16+ characters, trailing = signs replaced but not counted)
  [/(\bBearer\s+)[A-Za-z0-9_~+\/-]{16,}={0,}/gi, '$1[REDACTED]'],
  // Basic credentials after "Authorization:"
  [/(\bAuthorization:\s*Basic\s+)[A-Za-z0-9+\/_-]+={0,}/gi, '$1[REDACTED]'],
  // Passwords inside URLs; the user name stays readable
  [/(:\/\/[^\s\/:@]*:)[^\s\/@]+@/g, '$1[REDACTED]@'],
  // Secret-looking assignments of 8+ characters
  [/((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["'`]?)[^\s"'`,;()]{8,}/gi, '$1[REDACTED]'],
];

function redact(text) {
  return REDACTIONS.reduce((t, [pattern, replacement]) => t.replace(pattern, replacement), text);
}

const refuse = (reason) => ({ ok: false, reason });
const isString = (value) => typeof value === 'string';
const isBlank = (value) => value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record
  let paused = false;

  function sweep() {
    const time = now();
    for (const record of items.values()) {
      if (record.status === 'waiting' && time - record.addedAt >= DAY_MS) {
        record.status = 'expired';
      }
    }
  }

  function snapshot(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function taskIsBusy(task) {
    for (const record of items.values()) {
      if (record.task === task && ACTIVE.has(record.status)) return true;
    }
    return false;
  }

  return {
    add({ task, prompt } = {}) {
      sweep();
      if (!isString(task)) return refuse('task must be a string');
      if (!isString(prompt) || isBlank(prompt)) return refuse('prompt is empty');
      if (taskIsBusy(task)) return refuse('task already has an open item');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((record) => record.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      sweep();
      if (paused) return refuse('queue is paused');
      if (!isString(worker) || isBlank(worker)) return refuse('worker name is empty');

      const record = items.get(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse('item is not waiting');

      record.status = 'taken';
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, options) {
      const { text = null, outcome = null, key = null } = options ?? {};
      sweep();

      const record = items.get(id);
      if (!record) return refuse('not found');
      if (record.worker === null) return refuse('item has not been taken');
      if (worker !== record.worker) return refuse('only the worker who took the item can report');
      if (text !== null && !isString(text)) return refuse('text must be a string');
      if (key !== null && !isString(key)) return refuse('key must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== null && record.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) return refuse('nothing to report');

      if (text !== null) {
        record.messages.push({ text: redact(text), at: now() });
      }
      if (outcome !== null && record.status === 'taken') {
        record.status = outcome;
      }
      if (key !== null) {
        record.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const record = items.get(id);
      if (!record) return refuse('not found');
      if (record.status !== 'waiting') return refuse('only waiting items can be cancelled');

      record.status = 'cancelled';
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
      const record = items.get(id);
      return record ? snapshot(record) : null;
    },
  };
}
```