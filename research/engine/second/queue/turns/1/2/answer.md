```javascript
// work-queue.js
// In-memory queue of prompts for coding-agent workers, with a per-item report log.
//
// Choices where the definition was open:
// - Task names are trimmed and the trimmed name is the uniqueness key. Blank tasks are refused.
// - An item expires once it has waited 24 hours or more (>= EXPIRY_MS).
// - Returned items are copies, so callers cannot mutate queue state.
// - Basic credentials are redacted only in an Authorization context. A bare "Bearer" is
//   redacted only when the value is 16+ characters, so prose such as "Bearer authentication" survives.
// - Assignment values are redacted if they are 8+ characters. Quoted values are redacted in full.

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// A token must not be glued to letters, digits, "_" or "-" on either side.
const EDGE_L = '(?<![A-Za-z0-9_-])';
const EDGE_R = '(?![A-Za-z0-9_-])';
const tokenRe = (body) => new RegExp(`${EDGE_L}(?:${body})${EDGE_R}`, 'g');

const TOKEN_PATTERNS = [
  // Private key blocks. If the END line is missing, everything after BEGIN is removed.
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,

  // JSON Web Tokens: header.payload.signature (the signature may be empty).
  tokenRe(String.raw`eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*`),

  // GitHub
  tokenRe(String.raw`gh[pousr]_[A-Za-z0-9]{36,}`),
  tokenRe(String.raw`github_pat_[A-Za-z0-9_]{22,}`),

  // GitLab
  tokenRe(String.raw`(?:glpat|glptt|glrt|gldt|glcbt|glimt|glsoat|glft)-[A-Za-z0-9_-]{20,}`),

  // npm
  tokenRe(String.raw`npm_[A-Za-z0-9]{36,}`),

  // Slack
  tokenRe(String.raw`xox[abposr]-[A-Za-z0-9-]{10,}`),
  tokenRe(String.raw`xapp-[A-Za-z0-9-]{10,}`),
  /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9\/_-]+/g,

  // OpenAI and Anthropic (sk-..., sk-proj-..., sk-ant-...)
  tokenRe(String.raw`sk-[A-Za-z0-9_-]{20,}`),

  // Stripe
  tokenRe(String.raw`(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}`),
  tokenRe(String.raw`whsec_[A-Za-z0-9]{10,}`),

  // AWS access key IDs. Secret keys are caught by the assignment rule.
  tokenRe(String.raw`(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}`),

  // Google API keys and OAuth access tokens
  tokenRe(String.raw`AIza[0-9A-Za-z_-]{35}`),
  tokenRe(String.raw`ya29\.[0-9A-Za-z_-]{20,}`),
];

// A value character: anything except whitespace, quotes, and delimiters.
// "[" and "]" are excluded so that an already-inserted [REDACTED] is never matched again.
const VALUE = String.raw`[^\s"'&;,)\]}\[]`;

const SECRET_NAME =
  '(?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)';

// Authorization header values. The header name and scheme stay readable.
const AUTHORIZATION = new RegExp(
  String.raw`(\bauthorization["']?\s*[:=]\s*["']?)((?:bearer|basic|token)\s+)?(${VALUE}{8,})`,
  'gi',
);

// A bare Bearer token outside a header. It must be long enough to be a real token.
const BARE_BEARER = /(\bbearer\s+)[A-Za-z0-9_~+\/-]{16,}=*/gi;

// Passwords inside URLs: scheme://user:PASSWORD@host
const URL_PASSWORD = /(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g;

// Assignments to secret-looking names, e.g. DB_PASSWORD=..., "apiKey": "...", token: ...
const ASSIGNMENT = new RegExp(
  String.raw`(${SECRET_NAME}["']?\s*[:=]\s*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|${VALUE}{8,})`,
  'gi',
);

function redact(text) {
  let out = TOKEN_PATTERNS.reduce((s, re) => s.replace(re, REDACTED), text);

  out = out.replace(AUTHORIZATION, (_, head, scheme) => head + (scheme ?? '') + REDACTED);
  out = out.replace(BARE_BEARER, (_, scheme) => scheme + REDACTED);
  out = out.replace(URL_PASSWORD, (_, head) => head + REDACTED);

  out = out.replace(ASSIGNMENT, (_, head, dq, sq) => {
    if (dq !== undefined) return `${head}"${REDACTED}"`;
    if (sq !== undefined) return `${head}'${REDACTED}'`;
    return head + REDACTED;
  });

  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') throw new TypeError('now must be a function');

  const items = new Map();        // id -> record, for every item ever added
  const waiting = new Map();      // id -> record, for items still waiting
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isText = (v) => typeof v === 'string' && v.trim() !== '';

  // Moves a record to a final or taken status and keeps the indexes in step.
  function finish(record, status) {
    waiting.delete(record.id);
    if (activeByTask.get(record.task) === record.id) activeByTask.delete(record.task);
    record.status = status;
  }

  // Expires waiting items that have been waiting for 24 hours. Runs on every call,
  // whether or not the queue is paused. Taken items are never in `waiting`, so they never expire.
  function sweep(t) {
    for (const record of waiting.values()) {
      if (t - record.addedAt >= EXPIRY_MS) finish(record, 'expired');
    }
  }

  // Returns a copy so callers cannot change internal state.
  function view(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  return {
    add(input) {
      const t = now();
      sweep(t);

      const { task, prompt } = input ?? {};
      if (!isText(task)) return fail('task must be a non-blank string');
      if (!isText(prompt)) return fail('prompt must be a non-blank string');

      const key = task.trim();
      if (activeByTask.has(key)) return fail('task already has an active item');

      seq += 1;
      const id = `job-${seq}`;
      const record = {
        id,
        seq,
        task: key,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      };

      items.set(id, record);
      waiting.set(id, record);
      activeByTask.set(key, id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...waiting.values()]
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(view);
    },

    take(id, worker) {
      sweep(now());
      if (!isText(worker)) return fail('worker must be a non-blank string');
      if (paused) return fail('queue is paused');

      const record = items.get(id);
      if (!record) return fail('unknown item');
      if (record.status !== 'waiting') return fail(`item is ${record.status}`);

      waiting.delete(id);
      record.status = 'taken';
      record.worker = worker;
      return { ok: true, item: view(record) };
    },

    report(id, worker, body) {
      const t = now();
      sweep(t);

      const record = items.get(id);
      if (!record) return fail('unknown item');
      if (record.worker === null) return fail('item has not been taken');
      if (worker !== record.worker) return fail('only the worker who took the item can report on it');
      if (body === null || typeof body !== 'object') return fail('report must be an object');

      const { text, outcome, key } = body;
      if (text !== undefined && typeof text !== 'string') return fail('text must be a string');
      if (outcome !== undefined && outcome !== null && !OUTCOMES.has(outcome)) {
        return fail('outcome must be done or failed');
      }
      if (key !== undefined && key !== null && typeof key !== 'string') return fail('key must be a string');

      const hasText = typeof text === 'string';
      const hasOutcome = OUTCOMES.has(outcome);
      if (!hasText && !hasOutcome) return fail('report needs text or an outcome');

      // A repeated key is accepted as a no-op.
      if (key != null && record.keys.has(key)) return { ok: true };

      if (hasText) record.messages.push({ text: redact(text), at: t });

      // Only the first outcome counts. Later ones are ignored without an error.
      if (hasOutcome && record.status === 'taken') finish(record, outcome);

      if (key != null) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const record = items.get(id);
      if (!record) return fail('unknown item');
      if (record.status !== 'waiting') return fail(`item is ${record.status}`);

      finish(record, 'cancelled');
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
      const record = items.get(id);
      return record ? view(record) : null;
    },
  };
}
```