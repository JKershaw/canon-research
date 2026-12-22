```javascript
// work-queue.mjs
// In-memory work queue for prompts handed to coding agents.
// Every method is synchronous. Methods that can refuse return { ok: false, reason }.
// Expiry is applied lazily: every call first sweeps waiting items older than 24h.

import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Private keys and JWTs run first so later rules don't see their pieces.
const REDACTION_RULES = [
  // Private key blocks, including ones cut off before the END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-*[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-*|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8+ chars, dot, second part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. The lookbehind means "straight after a letter or digit"
  // leaves a match alone, except for ghp_, which is always replaced.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk_live_|sk_test_|rk_live_|rk_test_)[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 characters after the prefix, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Authorization: Basic <value>. The scheme and header name stay readable.
  [/(\bAuthorization:\s*Basic\s+)\S+/gi, '$1' + REDACTED],

  // Bearer <16+ chars>. Trailing '=' signs are replaced and don't count towards the 16.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/g, '$1' + REDACTED],

  // Passwords inside URLs: scheme://user:PASSWORD@host. Only the password is replaced.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g, '$1' + REDACTED],

  // name=value or name: value where name ends in password, passwd, secret, token,
  // or an API, access, private or secret key. Value must be 8+ characters.
  // '@' is excluded from values so that URL hosts after a redacted password survive.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)\s*[=:]\s*)[^\s"'<>&;,@]{8,}/gi,
    '$1' + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTION_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isString = (v) => typeof v === 'string';
const isBlank = (s) => s.trim() === '';
const isNullish = (v) => v === null || v === undefined;
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  // id -> internal record (never handed out directly)
  const items = new Map();
  // task -> id of its single active (waiting or taken) item
  const active = new Map();
  let seq = 0;
  let paused = false;

  // Moves an item out of the active state and frees its task slot.
  function release(rec, status) {
    rec.status = status;
    if (active.get(rec.task) === rec.id) active.delete(rec.task);
  }

  // Expires any waiting item that has been waiting for 24 hours or more.
  // Runs regardless of pause state.
  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        release(rec, 'expired');
      }
    }
  }

  // Start of every public method: read the clock once and sweep.
  function tick() {
    const t = now();
    sweep(t);
    return t;
  }

  // Returns a detached copy so callers cannot mutate internal state.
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

  function add(input) {
    tick();
    const { task, prompt } = input ?? {};
    if (!isString(task)) return refuse('invalid task');
    if (!isString(prompt)) return refuse('invalid prompt');
    if (isBlank(prompt)) return refuse('empty prompt');
    if (active.has(task)) return refuse('task already has an active item');

    const t = now();
    const id = randomUUID();
    const rec = {
      id,
      task,
      prompt, // kept exactly as given
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      seq: ++seq,
      keys: new Set(),
    };
    items.set(id, rec);
    active.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    tick();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    tick();
    if (!isString(worker) || isBlank(worker)) return refuse('invalid worker');
    if (paused) return refuse('queue is paused');
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse('item is not waiting');
    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    const t = tick();
    if (!isString(worker) || isBlank(worker)) return refuse('invalid worker');

    const opts = options ?? {};
    if (typeof opts !== 'object') return refuse('invalid report');
    const { text, outcome, key } = opts;
    if (!isNullish(text) && !isString(text)) return refuse('invalid text');
    if (!isNullish(key) && !isString(key)) return refuse('invalid key');
    if (!isNullish(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }

    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.worker !== worker) return refuse('only the worker who took the item can report');

    // A repeated key succeeds without changing anything, even with no content.
    if (!isNullish(key) && rec.keys.has(key)) return { ok: true };

    const hasText = !isNullish(text);
    const hasOutcome = !isNullish(outcome);
    if (!hasText && !hasOutcome) return refuse('report needs text, an outcome or both');

    if (hasText) {
      rec.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands. Only a taken item takes an outcome.
    if (hasOutcome && rec.status === 'taken') {
      release(rec, outcome);
    }
    if (!isNullish(key)) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    tick();
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse('item is not waiting');
    release(rec, 'cancelled');
    return { ok: true };
  }

  function pause() {
    tick();
    paused = true;
    return { ok: true };
  }

  function resume() {
    tick();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    tick();
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```