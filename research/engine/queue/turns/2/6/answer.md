```javascript
// work-queue.js
//
// In-memory queue of prompts for coding agents. Every method is synchronous.
//
// Decisions where the definition left room:
// - Task and worker names are trimmed before use. Blank names are refused.
//   Prompts are stored exactly as given, but must not be blank.
// - A waiting item expires once `now() - addedAt >= 24h`. Expiry is checked
//   lazily at the start of every call.
// - While paused, add, report and cancel still work. poll() returns [] and
//   take() is refused.
// - Ended items (done, failed, cancelled, expired) stay in the store forever.
// - Report keys are trimmed. A blank key is refused rather than silently ignored.
// - Redaction is pattern-based and errs toward removing too much.

const REDACTED = '[REDACTED]';
const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi;
const AUTH_HEADER = /(\bAuthorization:\s*(?:(?:Bearer|Basic|Digest|token)\s+)?)\S+/gi;
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]+=*/gi;
const TOKEN_FORMS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,               // OpenAI / Anthropic style keys
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,          // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,        // GitHub fine-grained tokens
  /\bglpat-[A-Za-z0-9_-]{20,}/g,            // GitLab tokens
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,       // Slack tokens
  /\bAKIA[0-9A-Z]{16}\b/g,                  // AWS access key IDs
  /\bAIza[0-9A-Za-z_-]{35}/g,               // Google API keys
  /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, // JWTs
];
const ASSIGNED_SECRET =
  /((?:password|passwd|passphrase|secret|client[_-]?secret|token|access[_-]?token|auth[_-]?token|api[_-]?key|apikey|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"'`,;&]+)/gi;

function redact(text) {
  let out = text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(URL_PASSWORD, (_, lead) => lead + REDACTED)
    .replace(AUTH_HEADER, (_, lead) => lead + REDACTED)
    .replace(BEARER, (_, lead) => lead + REDACTED);
  for (const re of TOKEN_FORMS) out = out.replace(re, REDACTED);
  return out.replace(ASSIGNED_SECRET, (_, lead) => lead + REDACTED);
}

const refuse = (reason) => ({ ok: false, reason });
const obj = (x) => (x !== null && typeof x === 'object' ? x : {});
const clean = (s) => (typeof s === 'string' && s.trim() !== '' ? s.trim() : null);

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  let nextId = 1;
  let paused = false;
  const records = new Map();      // id -> record, never deleted
  const active = new Set();       // waiting or taken records, in add order
  const activeByTask = new Map(); // task -> the waiting or taken record for it

  // Public view: a copy, so callers cannot change internal state.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function finish(r, status) {
    r.status = status;
    active.delete(r);
    if (activeByTask.get(r.task) === r) activeByTask.delete(r.task);
  }

  // Expire waiting items that have gone unclaimed for 24 hours.
  // Taken items are never expired here.
  function sweep(t) {
    for (const r of active) {
      if (r.status === 'waiting' && t - r.addedAt >= TTL_MS) finish(r, 'expired');
    }
  }

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = obj(input);
      if (typeof task !== 'string' || task.trim() === '') {
        return refuse('task must be a non-empty string');
      }
      if (typeof prompt !== 'string' || prompt.trim() === '') {
        return refuse('prompt must be a non-empty string');
      }
      const name = task.trim();
      if (activeByTask.has(name)) return refuse('task already queued or in progress');

      const r = {
        id: nextId++,
        task: name,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      };
      records.set(r.id, r);
      active.add(r);
      activeByTask.set(name, r);
      return { ok: true, id: r.id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      const out = [];
      for (const r of active) {
        if (r.status === 'waiting') out.push(view(r));
      }
      return out;
    },

    take(id, worker) {
      sweep(now());
      const w = clean(worker);
      if (w === null) return refuse('worker must be a non-empty string');
      const r = records.get(id);
      if (!r) return refuse('not found');
      if (r.status !== 'waiting') return refuse(`item is ${r.status}`);
      if (paused) return refuse('queue is paused');

      r.status = 'taken';
      r.worker = w;
      return { ok: true, item: view(r) };
    },

    report(id, worker, input) {
      const t = now();
      sweep(t);
      const w = clean(worker);
      if (w === null) return refuse('worker must be a non-empty string');
      const r = records.get(id);
      if (!r) return refuse('not found');
      if (r.worker === null) return refuse('item was never taken');
      if (r.worker !== w) return refuse('item is held by another worker');

      const { text, outcome, key } = obj(input);
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key != null && clean(key) === null) return refuse('key must be a non-empty string');

      const hasText = typeof text === 'string' && text.trim() !== '';
      const hasOutcome = outcome != null;
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      const k = key != null ? key.trim() : null;
      if (k !== null && r.keys.has(k)) return { ok: true }; // retry: change nothing

      if (hasText) r.messages.push({ text: redact(text), at: t });
      // Only the first outcome counts. A taken item takes its first outcome;
      // a finished item ignores later ones.
      if (hasOutcome && r.status === 'taken') finish(r, outcome);
      if (k !== null) r.keys.add(k);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const r = records.get(id);
      if (!r) return refuse('not found');
      if (r.status !== 'waiting') return refuse(`item is ${r.status}`);
      finish(r, 'cancelled');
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
      const r = records.get(id);
      return r ? view(r) : null;
    },
  };
}
```