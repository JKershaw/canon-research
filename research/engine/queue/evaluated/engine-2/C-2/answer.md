```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);
const OPEN_STATUSES = new Set(['waiting', 'taken']);

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Private key blocks, including ones cut off before their END line (then they run to the end of the text).
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g;

// JSON Web Tokens: "eyJ", 8+ further characters, a dot, a second part, a dot, and a possibly empty signature.
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens. Every prefix except ghp_ must not come straight after a letter or digit.
const SERVICE_KEYS = [
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gho|ghu|ghs|ghr)_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

// AWS access key IDs: exactly 16 capitals/digits after the prefix, and no longer run of letters or digits.
const AWS_KEY = /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// Authorization values: the scheme (or user name, or setting name) is kept, only the secret is replaced.
const BEARER = /(\bBearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/g;
const BASIC = /(Authorization:[ \t]*Basic[ \t]+)\S+/g;
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g;

// Assignments of 8+ character values to names ending in a secret-like word, in any letter case.
const SECRET_ASSIGNMENT =
  /([A-Za-z0-9_.\-]*(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)['"]?[ \t]*[=:][ \t]*['"]?)[^\s"'&,;]{8,}/gi;

function redact(text) {
  let out = text;
  out = out.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const re of SERVICE_KEYS) out = out.replace(re, REDACTED);
  out = out.replace(AWS_KEY, REDACTED);
  out = out.replace(BEARER, (_, pre) => pre + REDACTED);
  out = out.replace(BASIC, (_, pre) => pre + REDACTED);
  out = out.replace(URL_PASSWORD, (_, pre) => pre + REDACTED);
  out = out.replace(SECRET_ASSIGNMENT, (_, pre) => pre + REDACTED);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  // Insertion order of a Map is the order items were added, so it is also "oldest first".
  const items = new Map();
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const absent = (value) => value === null || value === undefined;

  // Callers only ever receive copies, never internal records.
  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  // Runs before every operation, regardless of pause state.
  function expireStale() {
    const t = clock();
    for (const r of items.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  }

  function openItemFor(task) {
    for (const r of items.values()) {
      if (r.task === task && OPEN_STATUSES.has(r.status)) return r;
    }
    return null;
  }

  return {
    add(input) {
      expireStale();
      const { task, prompt } = input ?? {};

      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (prompt.trim() === '') return refuse('prompt must not be empty');
      if (openItemFor(task)) return refuse('task already has an open item');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: clock(),
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      expireStale();
      if (paused) return [];
      return [...items.values()]
        .filter((r) => r.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt) // stable, so ties keep insertion order
        .map(snapshot);
    },

    take(id, worker) {
      expireStale();
      const r = items.get(id);
      if (!r) return refuse('not found');
      if (typeof worker !== 'string' || worker.trim() === '') {
        return refuse('worker name must not be empty');
      }
      if (paused) return refuse('queue is paused');
      if (r.status !== 'waiting') return refuse(`item is ${r.status}`);

      r.status = 'taken';
      r.worker = worker;
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, input) {
      expireStale();
      const { text = null, outcome = null, key = null } = input ?? {};

      const r = items.get(id);
      if (!r) return refuse('not found');
      if (typeof worker !== 'string' || r.worker === null || worker !== r.worker) {
        return refuse('only the worker who took this item can report on it');
      }
      if (!absent(text) && typeof text !== 'string') return refuse('text must be a string');
      if (!absent(key) && typeof key !== 'string') return refuse('key must be a string');
      if (!absent(outcome) && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }

      // A repeated key is a no-op, whatever else the report contains.
      if (!absent(key) && r.keys.has(key)) return { ok: true };

      if (absent(text) && absent(outcome)) {
        return refuse('report needs text, an outcome or both');
      }

      const at = clock();
      if (!absent(text)) {
        r.messages.push({ text: redact(text), at });
      }
      // The first outcome stands: only a taken item takes one.
      if (!absent(outcome) && r.status === 'taken') {
        r.status = outcome;
      }
      if (!absent(key)) r.keys.add(key);

      return { ok: true };
    },

    cancel(id) {
      expireStale();
      const r = items.get(id);
      if (!r) return refuse('not found');
      if (r.status !== 'waiting') return refuse(`item is ${r.status}`);

      r.status = 'cancelled';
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
      expireStale();
      const r = items.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```