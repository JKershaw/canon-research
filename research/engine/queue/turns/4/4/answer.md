```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Redaction patterns. Order matters:
// - private key blocks go first, so their bodies are removed whole;
// - GitHub tokens go before the generic token patterns, so a JWT embedded
//   after a GitHub prefix is consumed as part of the token;
// - the assignment and URL rules run last, on whatever is left.

const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g;

// GitHub tokens: no minimum length, no leading boundary, and dot-separated
// segments so a trailing full stop in prose is not swallowed.
const GITHUB_TOKEN = /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g;

const TOKEN_PATTERNS = [
  // GitLab personal, trigger, runner, deploy and similar tokens
  /(?<![A-Za-z0-9])gl(?:pat|ptt|rt|cbt|dt|imt|oas|soat|ft)-[A-Za-z0-9_-]{20,}/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g,
  // Slack
  /(?<![A-Za-z0-9])xox[abposre]-[A-Za-z0-9-]{10,}/g,
  // OpenAI and Anthropic (sk-, sk-proj-, sk-ant-, ...)
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g,
  // Stripe secret and restricted keys (pk_ publishable keys are left alone)
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g,
  // AWS access key IDs
  /(?<![A-Za-z0-9])(?:A3T[A-Z0-9]|AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|AIPA|ANPA|ANVA|APKA|AROA|ASCA)[A-Z0-9]{16}/g,
  // Google API keys
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g,
  // JSON Web Tokens (header.payload.signature, signature may be empty)
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
];

// Bearer tokens of 16+ characters; the word "Bearer" stays readable.
const BEARER = /(?<![A-Za-z0-9])(Bearer[ \t]+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// Basic credentials of any length, only inside an Authorization header.
const BASIC = /(\bAuthorization[ \t]*:[ \t]*Basic[ \t]+)[^\s"',;()]+/gi;

// Password in a URL: scheme://user:PASSWORD@host. User and host stay readable.
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi;

// Assigned values for settings whose names end in password, passwd, secret,
// token, or an api/access/private/secret key. The value ends at a space,
// quote, comma, semicolon or parenthesis (but not &), and values shorter
// than 8 characters are left alone.
const ASSIGNED_VALUE =
  /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*["']?)([^\s"',;()]{8,})/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_TOKEN, REDACTED);
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(BASIC, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}`);
  out = out.replace(ASSIGNED_VALUE, `$1${REDACTED}`);
  return out;
}

const fail = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now }) {
  const items = new Map();        // id -> record; records are never removed
  const waiting = new Set();      // ids of waiting items, in the order added
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  // Snapshot returned to callers, so they cannot mutate queue state.
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Move an item out of the active states and free its task name.
  const settle = (rec, status) => {
    rec.status = status;
    waiting.delete(rec.id);
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  };

  // Expire waiting items that have gone a full day without being taken.
  // Taken items are never in the waiting set, so they never expire.
  const sweep = () => {
    const t = now();
    for (const id of waiting) {
      const rec = items.get(id);
      if (t - rec.addedAt >= DAY_MS) settle(rec, 'expired');
    }
  };

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return fail('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') return fail('prompt is empty');
      if (activeByTask.has(task)) return fail('task already has an item waiting or taken');

      const rec = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      items.set(rec.id, rec);
      waiting.add(rec.id);
      activeByTask.set(task, rec.id);
      return { ok: true, id: rec.id };
    },

    // Waiting items in the order they were added. Empty while paused.
    poll() {
      sweep();
      if (paused) return [];
      return [...waiting].map((id) => view(items.get(id)));
    },

    take(id, worker) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail('no such item');
      if (!isName(worker)) return fail('worker name is empty');
      if (paused) return fail('queue is paused');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);

      rec.worker = worker;
      rec.status = 'taken';
      waiting.delete(rec.id);
      return { ok: true, item: view(rec) };
    },

    report(id, worker, input) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail('no such item');
      if (!isName(worker)) return fail('worker name is empty');
      if (rec.worker !== worker) return fail('item is not held by this worker');

      const { text, outcome, key } = input ?? {};
      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== 'string') return fail('key must be a string');
      // A retry with a recorded key changes nothing and is accepted.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return fail('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return fail('outcome must be done or failed');
      }
      if (!hasText && !hasOutcome) return fail('nothing to report');

      if (hasKey) rec.keys.add(key);
      if (hasText) rec.messages.push({ text: redact(text), at: now() });
      // The first outcome stands: only a taken item takes one.
      if (hasOutcome && rec.status === 'taken') settle(rec, outcome);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return fail('no such item');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
      settle(rec, 'cancelled');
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
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```