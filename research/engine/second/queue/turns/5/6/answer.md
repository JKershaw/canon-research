```javascript
// work-queue.mjs
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// Each rule is [pattern, replacer]. Rules run in order.
const SECRET_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*?PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*?PRIVATE KEY-----|$)/g,
    () => REDACTED,
  ],
  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, () => REDACTED],
  // ghp_ tokens are always replaced, even when glued to a letter or digit.
  [/ghp_[A-Za-z0-9_-]*/g, () => REDACTED],
  // Other service keys and tokens, left alone when preceded by a letter or digit.
  [
    /(?<![A-Za-z0-9])(?:gh[ousr]_[A-Za-z0-9_-]*|github_pat_[A-Za-z0-9_]+|glpat-[A-Za-z0-9_-]{10,}|npm_[A-Za-z0-9]{20,}|xox[a-z]-[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}|AIza[A-Za-z0-9_-]{30,})/g,
    () => REDACTED,
  ],
  // AWS access key IDs: exactly 16 characters after the prefix.
  [/(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, () => REDACTED],
  // Bearer values: 16+ token characters; trailing '=' signs are part of the secret.
  [
    /((?<![A-Za-z0-9])Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi,
    (_, pre) => pre + REDACTED,
  ],
  // Authorization: Basic values.
  [/(Authorization:\s*Basic\s+)\S+/gi, (_, pre) => pre + REDACTED],
  // Passwords inside URLs: keep scheme and user name, replace the password.
  [
    /((?<![A-Za-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi,
    (_, pre) => pre + REDACTED,
  ],
  // Assignments of 8+ character values to secret-looking names.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[ _-]?key)\s*[=:]\s*)(["']?)[^\s"']{8,}/gi,
    (_, pre, quote) => pre + quote + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacer] of SECRET_RULES) {
    out = out.replace(pattern, replacer);
  }
  return out;
}

const isText = (value) => typeof value === 'string';
const isBlank = (value) => value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record, in add order
  let paused = false;

  // Expire waiting items that have been waiting for a day. Runs on every call,
  // so expiry happens even while paused.
  function sweep() {
    const t = now();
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
      messages: item.messages.map((m) => ({ ...m })),
    };
  }

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (!isText(task)) return { ok: false, reason: 'invalid task' };
      if (!isText(prompt) || isBlank(prompt)) return { ok: false, reason: 'empty prompt' };

      for (const item of items.values()) {
        if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
          return { ok: false, reason: 'task already queued' };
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
        addedAt: now(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((item) => item.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt)
        .map(snapshot);
    },

    take(id, worker) {
      sweep();
      if (!isText(worker) || isBlank(worker)) return { ok: false, reason: 'invalid worker' };
      if (paused) return { ok: false, reason: 'paused' };

      const item = items.get(id);
      if (!item) return { ok: false, reason: 'not found' };
      if (item.status !== 'waiting') return { ok: false, reason: 'not waiting' };

      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, input) {
      sweep();
      const { text = null, outcome = null, key = null } = input ?? {};

      const item = items.get(id);
      if (!item) return { ok: false, reason: 'not found' };
      if (!isText(worker) || isBlank(worker)) return { ok: false, reason: 'invalid worker' };
      if (item.worker === null || worker !== item.worker) {
        return { ok: false, reason: 'not the worker' };
      }

      if (text !== null && !isText(text)) return { ok: false, reason: 'invalid text' };
      if (key !== null && !isText(key)) return { ok: false, reason: 'invalid key' };
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return { ok: false, reason: 'invalid outcome' };
      }

      // A repeated key is accepted silently and changes nothing.
      if (key !== null && item.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) return { ok: false, reason: 'empty report' };

      if (text !== null) {
        item.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands; later ones are ignored.
      if (outcome !== null && item.status === 'taken') {
        item.status = outcome;
      }
      if (key !== null) item.keys.add(key);

      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return { ok: false, reason: 'not found' };
      if (item.status !== 'waiting') return { ok: false, reason: 'not waiting' };
      item.status = 'cancelled';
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
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```