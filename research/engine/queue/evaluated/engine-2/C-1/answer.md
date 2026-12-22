```javascript
// work-queue.mjs
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Credential redaction
// ---------------------------------------------------------------------------

// Private key blocks. A block cut off before its END line runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// JSON Web Tokens: "eyJ", 8+ more chars, ".", part, ".", signature (may be empty).
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens. Each pattern consumes the whole run after its prefix.
// ghp_ is always replaced; the others are left alone when preceded by a letter or digit.
const SERVICE_TOKENS = [
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

// AWS access key IDs: a standalone alphanumeric run of exactly 20 characters.
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// Bearer values: 16+ token characters, then any trailing "=" signs. Scheme is kept.
// Matched case-insensitively, since lowercase "bearer" is common in practice.
const BEARER = /(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;

// Basic credentials: any value after "Authorization: Basic". Scheme and header are kept.
const BASIC = /(\bAuthorization:\s*Basic\s+)[A-Za-z0-9+\/=_.~-]+/gi;

// Passwords inside URLs: scheme://user:PASSWORD@host. Only the password is replaced.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g;

// Assignments of 8+ characters to a secret-like name, with "=" or ":".
// The name prefix needs no matching, since only the value is replaced.
// Optional opening quote is kept; the value stops at quotes, delimiters and brackets.
const ASSIGNMENT =
  /((?:password|passwd|secret[_ -]?key|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key)\s*[=:]\s*["']?)[^\s"'`,;&<>()[\]{}]{8,}/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED).replace(JWT, REDACTED);
  for (const re of SERVICE_TOKENS) out = out.replace(re, REDACTED);
  return out
    .replace(AWS_KEY, REDACTED)
    .replace(BEARER, (_m, scheme) => scheme + REDACTED)
    .replace(BASIC, (_m, scheme) => scheme + REDACTED)
    .replace(URL_PASSWORD, (_m, prefix) => prefix + REDACTED)
    .replace(ASSIGNMENT, (_m, prefix) => prefix + REDACTED);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

/**
 * In-memory work queue for prompts awaiting coding agents.
 * All methods are synchronous. Refusals return { ok: false, reason }.
 *
 * Expiry is applied lazily: every method first marks overdue waiting items as
 * expired, so an item expires once its 24 hours have passed, paused or not.
 */
export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  // Insertion order is add order, so iterating the Map gives oldest first.
  const records = new Map();
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isActive = (status) => status === 'waiting' || status === 'taken';

  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Return a copy so callers cannot mutate internal state.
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
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string' || prompt.trim() === '') {
      return refuse('prompt must not be empty');
    }
    for (const rec of records.values()) {
      if (rec.task === task && isActive(rec.status)) {
        return refuse('task already has an item waiting or taken');
      }
    }
    const id = randomUUID();
    records.set(id, {
      id,
      task,
      prompt, // kept exactly as given
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(), // keys of accepted reports
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...records.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt) // stable, so ties keep add order
      .map(snapshot);
  }

  function take(id, worker) {
    sweep();
    if (paused) return refuse('queue is paused');
    if (typeof worker !== 'string' || worker.trim() === '') {
      return refuse('worker name is required');
    }
    const rec = records.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, options = {}) {
    sweep();
    const { text = null, outcome = null, key = null } = options ?? {};

    // Argument validation. An invalid outcome is refused even if the key is a repeat.
    if (text !== null && typeof text !== 'string') return refuse('text must be a string');
    if (key !== null && typeof key !== 'string') return refuse('key must be a string');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be "done" or "failed"');
    }

    const rec = records.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.worker === null) return refuse('item has not been taken');
    if (worker !== rec.worker) return refuse('only the worker that took the item can report');

    // A repeated key is a no-op success, whatever the contents.
    if (key !== null && rec.keys.has(key)) return { ok: true };

    if (text === null && outcome === null) {
      return refuse('report needs text, an outcome or both');
    }

    if (text !== null) {
      rec.messages.push({ text: redact(text), at: now() });
    }
    // Only the first outcome counts: it applies while the item is still taken.
    if (outcome !== null && rec.status === 'taken') {
      rec.status = outcome;
    }
    if (key !== null) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
    rec.status = 'cancelled';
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
    const rec = records.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```