```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a record of what each
// worker reported. All methods are synchronous and refuse with
// { ok: false, reason } instead of throwing.

import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Private key blocks of any kind (RSA, EC, OpenSSH, PGP, ...). Redacted whole.
// A block with no END line runs through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// Token formats. Order matters: GitHub runs first so that a JWT embedded
// after a GitHub prefix is removed along with the rest of that token.
const TOKEN_PATTERNS = [
  // GitHub, including the newer form with a JWT after the prefix.
  // No minimum length: any fragment after the prefix is redacted whole.
  /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{20,}/g, // npm
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, // Stripe
  /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI and Anthropic (sk-ant-...)
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key id
  /\bAIza[0-9A-Za-z_-]{35}\b/g, // Google API key
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g, // JSON Web Token
];

// "Bearer <token>": only the token is replaced, and only from 16 characters.
const BEARER = /\b(bearer\s+)([A-Za-z0-9._~+\/-]{16,}=*)/gi;

// "Authorization: Basic <base64>": only the credential is replaced.
const BASIC_HEADER =
  /\b(authorization["']?\s*[:=]\s*["']?basic\s+)([A-Za-z0-9+\/]+=*)/gi;

// scheme://user:password@host: only the password is replaced.
const URL_PASSWORD = /\b((?:[a-z][a-z0-9+.-]*):\/\/[^\s:\/@]*:)([^\s\/@]+)@/gi;

// Assigned settings whose name ends in password, passwd, secret, token,
// API, access key, private key or secret key (any case, any prefix).
// Values are matched bare, in double quotes or in single quotes.
const SETTING_VALUE = new RegExp(
  '([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api(?:[_. -]?key)?|' +
    'access[_. -]?key|private[_. -]?key|secret[_. -]?key))' +
    '(["\']?\\s*[=:]\\s*)' +
    '(?:"([^"\\n]*)"|\'([^\'\\n]*)\'|([^\\s"\',;&]+))',
  'gi'
);

function redactAssignments(text) {
  return text.replace(SETTING_VALUE, (match, name, sep, dq, sq, bare) => {
    const value = dq ?? sq ?? bare;
    // Short values are left alone so ordinary wording survives.
    if (value.length < 8) return match;
    if (dq !== undefined) return `${name}${sep}"${REDACTED}"`;
    if (sq !== undefined) return `${name}${sep}'${REDACTED}'`;
    return `${name}${sep}${REDACTED}`;
  });
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(BASIC_HEADER, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}@`);
  out = redactAssignments(out);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  // id -> { item, addedAt, keys }
  // `keys` holds the report keys already recorded on this item. It lives
  // outside the item so that the public item shape stays exactly as specified.
  const entries = new Map();

  // Choice: while paused, take refuses and poll returns nothing. Adding,
  // reporting and cancelling still work, and expiry keeps running on the clock.
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string' && s.trim() !== '';
  const isAbsent = (v) => v === undefined || v === null;

  // Expiry is applied lazily, from the clock, at the start of every method.
  // A waiting item expires once 24 hours have passed since it was added.
  function sweep(t) {
    for (const e of entries.values()) {
      if (e.item.status === 'waiting' && t - e.addedAt >= DAY_MS) {
        e.item.status = 'expired';
      }
    }
  }

  // Callers get copies, so they cannot change the queue's records.
  function copy(item) {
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
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isText(prompt)) return refuse('prompt must be a non-blank string');

      const t = now();
      sweep(t);

      // Task names are compared exactly as given. Blank task names are allowed.
      for (const e of entries.values()) {
        if (
          e.item.task === task &&
          (e.item.status === 'waiting' || e.item.status === 'taken')
        ) {
          return refuse('task already waiting or taken');
        }
      }

      const id = randomUUID();
      entries.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: t,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      const waiting = [];
      for (const e of entries.values()) {
        if (e.item.status === 'waiting') waiting.push(copy(e.item));
      }
      return waiting;
    },

    take(id, worker) {
      sweep(now());
      if (!isText(worker)) return refuse('worker must be a non-blank string');

      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (paused) return refuse('queue is paused');
      if (e.item.status !== 'waiting') return refuse(`item is ${e.item.status}`);

      e.item.status = 'taken';
      e.item.worker = worker;
      return { ok: true, item: copy(e.item) };
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      const t = now();
      sweep(t);

      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (!isText(worker)) return refuse('worker must be a non-blank string');

      // Only an item that a worker has taken can take reports.
      if (e.item.worker === null) return refuse(`item is ${e.item.status}`);
      if (worker !== e.item.worker) {
        return refuse('item is held by another worker');
      }

      const hasKey = !isAbsent(key);
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');

      // A retry of a recorded key changes nothing.
      if (hasKey && e.keys.has(key)) return { ok: true };

      const hasText = !isAbsent(text);
      if (hasText && typeof text !== 'string') return refuse('text must be a string');

      const hasOutcome = !isAbsent(outcome);
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }

      if (!hasText && !hasOutcome) return refuse('nothing to report');

      // Empty or whitespace-only text still counts as text.
      if (hasText) e.item.messages.push({ text: redact(text), at: t });

      // The first outcome stands. Later reports are recorded but do not
      // change the status.
      if (hasOutcome && e.item.status === 'taken') e.item.status = outcome;

      if (hasKey) e.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const e = entries.get(id);
      if (!e) return refuse('no such item');
      if (e.item.status !== 'waiting') return refuse(`item is ${e.item.status}`);
      e.item.status = 'cancelled';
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
      const e = entries.get(id);
      return e ? copy(e.item) : null;
    },
  };
}
```