```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.

const EXPIRY_MS = 48 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns that are replaced in full. Order matters only in that
// the private key block is handled first, so its body is removed as a unit.
const TOKEN_PATTERNS = [
  // Private key blocks, including ones cut off before their END line
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  // JSON Web Tokens (header starts with "eyJ")
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  // GitHub
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  // GitLab
  /\bgl(?:pat|dt|rt|ptt|cbt|soat|oas)-[A-Za-z0-9_-]{20,}/g,
  // npm
  /\bnpm_[A-Za-z0-9]{30,}/g,
  // Slack
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  // OpenAI and Anthropic
  /\bsk-(?:ant-|proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g,
  // Stripe
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b/g,
  // Google API keys and OAuth access tokens
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bya29\.[0-9A-Za-z_-]{20,}/g,
];

// Only the secret part is replaced; the captured prefix is kept.
const BEARER_BASIC = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/-]{8,}=*/gi;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/gi;
const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi;

function redact(text) {
  let out = text;
  for (const re of TOKEN_PATTERNS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_BASIC, (_, scheme) => `${scheme} ${REDACTED}`);
  out = out.replace(URL_PASSWORD, (_, prefix) => `${prefix}${REDACTED}`);
  out = out.replace(ASSIGNMENT, (_, prefix) => `${prefix}${REDACTED}`);
  return out;
}

const isText = (s) => typeof s === 'string' && s.trim() !== '';
const isAbsent = (v) => v === undefined || v === null;

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // insertion order is oldest first
  let nextId = 1;
  let paused = false;

  // Expire waiting items that have been waiting for 48 hours or more.
  // Runs on every call, so it applies even while paused.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= EXPIRY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Public snapshot of an item, so callers cannot mutate internal state.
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
      sweep();
      if (!isText(task)) return { ok: false, reason: 'task must be a non-empty string' };
      if (!isText(prompt)) return { ok: false, reason: 'prompt must not be empty' };
      for (const rec of records.values()) {
        if (rec.task === task && (rec.status === 'waiting' || rec.status === 'taken')) {
          return { ok: false, reason: 'task already has an open item' };
        }
      }
      const id = nextId++;
      records.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...records.values()]
        .filter((rec) => rec.status === 'waiting')
        .map((rec) => view(rec));
    },

    take(id, worker) {
      sweep();
      if (paused) return { ok: false, reason: 'queue is paused' };
      if (!isText(worker)) return { ok: false, reason: 'worker must be a non-empty string' };
      const rec = records.get(id);
      if (!rec) return { ok: false, reason: 'unknown item' };
      if (rec.status !== 'waiting') return { ok: false, reason: 'item is not waiting' };
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      sweep();
      const rec = records.get(id);
      if (!rec) return { ok: false, reason: 'unknown item' };
      if (rec.worker === null || worker !== rec.worker) {
        return { ok: false, reason: 'only the worker who took the item can report' };
      }

      const hasText = !isAbsent(text);
      const hasOutcome = !isAbsent(outcome);
      const hasKey = !isAbsent(key);

      if (hasText && typeof text !== 'string') return { ok: false, reason: 'text must be a string' };
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return { ok: false, reason: 'outcome must be "done" or "failed"' };
      }
      if (!hasText && !hasOutcome) return { ok: false, reason: 'report needs text, an outcome or both' };
      if (hasKey && typeof key !== 'string') return { ok: false, reason: 'key must be a string' };

      // A repeated key is a no-op, whatever the contents.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      const at = now();
      if (hasText) rec.messages.push({ text: redact(text), at });
      // The first outcome stands; later ones are ignored, not refused.
      if (hasOutcome && rec.status === 'taken') rec.status = outcome;
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = records.get(id);
      if (!rec) return { ok: false, reason: 'unknown item' };
      if (rec.status !== 'waiting') {
        return { ok: false, reason: 'only a waiting item can be cancelled' };
      }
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
      sweep();
      const rec = records.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```