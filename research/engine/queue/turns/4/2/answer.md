```js
// work-queue.js: an in-memory queue of prompts for coding agents.
//
// Choices where the spec left room:
// - Item ids are strings from a counter: "1", "2", ...
// - While paused, poll() returns [] and take() refuses. add, report, cancel and expiry keep working.
// - Expiry is applied at the start of every call, so get() and poll() never show a stale status.
// - Blank checks use trim() only to decide emptiness. Stored and compared values are never trimmed.
// - Redaction applies an ordered list of patterns: whole blocks first, then headers, URL passwords,
//   token formats, and assignments last.
// - Wrong argument types are refused with a reason rather than thrown.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Each entry is [pattern, replacement]. Order matters: whole key blocks go first so their
// contents are not partly matched, and assignments go last.
const SECRET_PATTERNS = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...). With no END line, redact to end of text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi, REDACTED],

  // GitHub tokens of any length, with no leading boundary. The newer form can carry a JWT
  // after the prefix, so dotted segments are included.
  [/(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, REDACTED],

  // Basic credentials of any length, only inside an Authorization: header.
  [/(\bAuthorization[ \t]*:[ \t]*Basic[ \t]+)[A-Za-z0-9+\/=._~-]+/gi, '$1' + REDACTED],

  // Bearer tokens of 16 or more characters. The scheme word stays readable.
  [/(\bBearer[ \t]+)[A-Za-z0-9._~+\/=-]{16,}/gi, '$1' + REDACTED],

  // Passwords in URLs: scheme://user:password@host. The user name and host stay readable.
  [/((?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/]+(?=@)/g, '$1' + REDACTED],

  // Slack tokens and app tokens.
  [/(?<![A-Za-z0-9])(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}/g, REDACTED],

  // GitLab personal access tokens.
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm access tokens. "npm_config" is too short and is left alone.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Stripe secret and restricted keys. Publishable pk_ keys are left alone.
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],

  // OpenAI and Anthropic keys. "sk-learn" is too short and is left alone.
  [/(?<![A-Za-z0-9])sk-(?:(?:ant|proj|svcacct|admin)-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Google API keys.
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{35,}/g, REDACTED],

  // JSON Web Tokens: three dot-separated base64url segments, the first starting with eyJ.
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Assigned secrets: NAME=value, NAME: value, "NAME": "value".
  // The name must end in a secret word, joined as one token. The value runs to the first space,
  // quote, comma, semicolon or parenthesis, and is redacted only from 8 characters.
  // The (?<!\/\/) guard keeps a URL user name such as "token" in "https://token:..." readable.
  [/(?<![A-Za-z0-9_.-])(?<!\/\/)([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s'",;()]{8,}/gi, '$1' + REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function refuse(reason) {
  return { ok: false, reason };
}

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record; insertion order is queue order
  let counter = 0;
  let paused = false;

  // Brings statuses up to date. Only waiting items expire, and only once 24 hours have passed.
  const sweep = () => {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
    return t;
  };

  // Copies a record so callers cannot change queue state through what they hold.
  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add(input) {
      const { task, prompt } = input || {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') {
        return refuse('prompt must be a non-blank string');
      }

      const t = sweep();
      for (const rec of items.values()) {
        if (rec.task !== task) continue;
        if (rec.status === 'waiting') return refuse('task already waiting');
        if (rec.status === 'taken') return refuse('task already in progress');
      }

      counter += 1;
      const id = String(counter);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const rec of items.values()) {
        if (rec.status === 'waiting') waiting.push(snapshot(rec));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');
      if (isBlank(worker)) return refuse('worker must be a non-blank string');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
      if (paused) return refuse('queue is paused');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, payload) {
      const t = sweep();
      const { text, outcome, key } = payload || {};
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');

      const hasKey = key !== undefined && key !== null;
      if (hasKey) {
        if (typeof key !== 'string') return refuse('key must be a string');
        // A retry changes nothing, whatever its text or outcome.
        if (rec.keys.has(key)) return { ok: true };
      }

      if (rec.worker === null) return refuse('item was not taken');
      if (rec.worker !== worker) return refuse('item is held by another worker');

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      if (hasText) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands: only a taken item takes its status from a report.
      if (hasOutcome && rec.status === 'taken') {
        rec.status = outcome;
      }
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = items.get(id);
      if (!rec) return refuse('unknown item');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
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
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```

I couldn't execute this here, so it is untested. The header comment lists the judgement calls I made where the definition was open.