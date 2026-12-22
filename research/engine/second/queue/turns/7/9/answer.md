```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Credential redaction
// ---------------------------------------------------------------------------

// Private key blocks, including ones cut off before their END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;

// JSON Web Tokens: eyJ + 8 or more chars, '.', part, '.', signature (may be empty).
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens. Tokens that follow a letter or digit are left alone,
// except ghp_, which is always replaced.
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

// AWS access key IDs: exactly 16 more capitals/digits, not part of a longer run.
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// "Bearer" values of 16+ characters; trailing '=' signs are replaced too.
const BEARER = /(\bbearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// "Authorization: Basic" values; only the value is replaced.
const BASIC_AUTH = /(\bauthorization:\s*basic\s+)[A-Za-z0-9+\/_-]+=*/gi;

// Passwords inside URLs: scheme://user:PASSWORD@host
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/gi;

// Assigned secrets (= or :) of 8+ characters to names ending in a secret word.
// An optional quote right after the name, and an optional quote or backtick
// right before the value, are kept and do not count towards the value.
const NAMED_SECRET =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*["'`]?)[^\s"'`,;()]{8,}/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const re of SERVICE_TOKENS) out = out.replace(re, REDACTED);
  out = out.replace(AWS_KEY, REDACTED);
  out = out.replace(BEARER, (_, scheme) => scheme + REDACTED);
  out = out.replace(BASIC_AUTH, (_, scheme) => scheme + REDACTED);
  out = out.replace(URL_PASSWORD, (_, head) => head + REDACTED);
  out = out.replace(NAMED_SECRET, (_, head) => head + REDACTED);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const fail = (reason) => ({ ok: false, reason });
const isString = (v) => typeof v === 'string';
const isBlank = (s) => s.trim() === '';

/**
 * In-memory work queue for prompts destined for coding agents.
 * All methods are synchronous. Refusals return { ok: false, reason }.
 *
 * @param {{ now?: () => number }} options  now() returns milliseconds.
 */
export function createQueue({ now = () => Date.now() } = {}) {
  const items = [];                 // every record, in insertion order
  const byId = new Map();           // id -> record
  const activeByTask = new Map();   // task -> id of its waiting/taken item
  let paused = false;

  function release(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Runs before every method: expires stale waiting items (even when paused)
  // and returns the current time for timestamps.
  function tick() {
    const t = now();
    for (const rec of items) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        release(rec);
      }
    }
    return t;
  }

  // Public copy so callers cannot mutate internal state.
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

  return {
    add(input) {
      const t = tick();
      const { task, prompt } = input ?? {};
      if (!isString(task)) return fail('task must be a string');
      if (!isString(prompt) || isBlank(prompt)) return fail('prompt is empty');
      if (activeByTask.has(task)) return fail('task already has an active item');

      const rec = {
        id: randomUUID(),
        task,
        prompt,            // kept exactly as given
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),   // report keys from accepted reports
      };
      items.push(rec);
      byId.set(rec.id, rec);
      activeByTask.set(task, rec.id);
      return { ok: true, id: rec.id };
    },

    poll() {
      tick();
      if (paused) return [];
      return items
        .filter((r) => r.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt)   // stable: ties keep insertion order
        .map(snapshot);
    },

    take(id, worker) {
      tick();
      if (!isString(worker) || isBlank(worker)) return fail('worker name is empty');
      if (paused) return fail('queue is paused');
      const rec = byId.get(id);
      if (!rec) return fail('unknown item');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, report) {
      const t = tick();
      const rec = byId.get(id);
      if (!rec) return fail('unknown item');
      if (!isString(worker) || worker !== rec.worker) {
        return fail('only the worker who took the item can report');
      }

      const opts = report ?? {};
      const text = opts.text ?? null;
      const outcome = opts.outcome ?? null;
      const key = opts.key ?? null;

      if (text !== null && !isString(text)) return fail('text must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return fail('outcome must be "done" or "failed"');
      }
      if (key !== null && !isString(key)) return fail('key must be a string');

      // Repeated key: succeed without changing anything.
      if (key !== null && rec.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) return fail('report needs text or an outcome');

      if (text !== null) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later ones are ignored, not refused.
      if (outcome !== null && rec.status === 'taken') {
        rec.status = outcome;
        release(rec);
      }
      if (key !== null) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      tick();
      const rec = byId.get(id);
      if (!rec) return fail('unknown item');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
      rec.status = 'cancelled';
      release(rec);
      return { ok: true };
    },

    pause() {
      tick();
      paused = true;
      return { ok: true };
    },

    resume() {
      tick();
      paused = false;
      return { ok: true };
    },

    get(id) {
      tick();
      const rec = byId.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```