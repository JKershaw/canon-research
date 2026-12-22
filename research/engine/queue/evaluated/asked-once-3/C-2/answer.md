```javascript
// work-queue.mjs
// An in-memory queue of prompts for coding agents. Every method is synchronous.
//
// Choices where the spec left room:
// - Ids are strings from a counter, unique for the life of the queue.
// - Returned items are copies, so callers cannot change queue state by mutating them.
// - Expiry is applied lazily. Every method first expires overdue waiting items
//   using the current time, so nothing observable is ever stale.
// - Expiry is measured from when the item was added. An item is expired once it
//   has been waiting for at least 24 hours.
// - Message text is redacted on the way in. Task and prompt are stored as given.

const WAITING_LIMIT_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Credentials recognised by their form. Each match is replaced whole.
const FORM_PATTERNS = [
  // PEM private key blocks, including blocks cut off before the END line.
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?(?:-----|$)[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  // JSON Web Tokens: base64url header and payload, both starting "eyJ", then a signature.
  /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  // AWS access key ids (long-term AKIA and temporary ASIA).
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}/g,
  // Google API keys.
  /AIza[0-9A-Za-z_-]{35}/g,
  // GitHub. ghp_ is redacted at any length, even directly after other letters.
  /ghp_[A-Za-z0-9_]*/g,
  /gh[ousr]_[A-Za-z0-9]{36,}/g,
  /github_pat_[A-Za-z0-9_]{22,}/g,
  // GitLab personal access tokens.
  /glpat-[A-Za-z0-9_-]{20,}/g,
  // npm access tokens.
  /npm_[A-Za-z0-9]{36,}/g,
  // Slack tokens.
  /\bxox[abeprs]-[A-Za-z0-9-]{10,}/g,
  // Stripe secret, restricted and publishable keys.
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  // OpenAI and Anthropic style "sk-" keys. The lookbehind stops matches inside
  // ordinary words such as "task-manager".
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g,
];

// Bearer and Basic authorization values. The scheme is kept, the value is dropped.
const AUTH_VALUE = /\b(Bearer|Basic)([ \t]+)[^\s"'<>,;]+/gi;

// The password in scheme://user:password@host. Scheme, user and host are kept.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+@/g;

// A value of 8 or more characters assigned with = or : to a name ending in
// password, passwd, secret, token, api key, access key, private key or secret key.
// Group 1 keeps the name and separator. Group 2 is the opening quote, if any.
const ASSIGNED_SECRET = new RegExp(
  '([\\w.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["\']?\\s*[=:]\\s*)' +
    '(?:(["\'])(.{8,}?)\\2|([^\\s"\'&,;]{8,}))',
  'gi',
);

function redact(text) {
  let out = text;
  for (const pattern of FORM_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(AUTH_VALUE, (_, scheme, space) => scheme + space + REDACTED);
  out = out.replace(URL_PASSWORD, (_, head) => head + REDACTED + '@');
  out = out.replace(ASSIGNED_SECRET, (_, prefix, quote) =>
    prefix + (quote ? quote + REDACTED + quote : REDACTED),
  );
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const byAge = (a, b) => a.createdAt - b.createdAt || a.seq - b.seq;

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function');
  }

  const records = new Map(); // id -> record. Records are never removed.
  const waiting = new Set(); // records currently waiting
  const activeByTask = new Map(); // task -> record that is waiting or taken
  let seq = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string' && s.trim() !== '';
  const present = (v) => v !== undefined && v !== null;

  // Move a record to a terminal status and release its task.
  function retire(rec, status) {
    rec.status = status;
    if (activeByTask.get(rec.task) === rec) {
      activeByTask.delete(rec.task);
    }
  }

  // Expire waiting items that have waited for the limit. Runs even when paused.
  function sweep(t) {
    for (const rec of waiting) {
      if (t - rec.createdAt >= WAITING_LIMIT_MS) {
        waiting.delete(rec);
        retire(rec, 'expired');
      }
    }
  }

  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  return {
    add(input) {
      const t = now();
      sweep(t);

      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (prompt.trim() === '') return refuse('blank prompt');
      if (activeByTask.has(task)) return refuse('task already queued');

      seq += 1;
      const rec = {
        id: String(seq),
        seq,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        createdAt: t,
        takenAt: null,
      };
      records.set(rec.id, rec);
      waiting.add(rec);
      activeByTask.set(task, rec);
      return { ok: true, id: rec.id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...waiting].sort(byAge).map(snapshot);
    },

    take(id, worker) {
      const t = now();
      sweep(t);

      if (!isText(worker)) return refuse('worker name required');
      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (paused) return refuse('queue is paused');
      if (rec.status !== 'waiting') return refuse('item is not waiting');

      waiting.delete(rec);
      rec.status = 'taken';
      rec.worker = worker;
      rec.takenAt = t;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, report) {
      const t = now();
      sweep(t);

      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (rec.worker === null) return refuse('item has not been taken');
      if (worker !== rec.worker) return refuse('not the worker that took this item');

      const { text, outcome, key } = report ?? {};
      const hasText = present(text);
      const hasOutcome = present(outcome);
      const hasKey = present(key);

      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      // A key already used by an accepted report makes this a no-op.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      if (hasText) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // Only the first outcome counts. While the item is taken, the outcome
      // sets its final status. Later outcomes are accepted and ignored.
      if (hasOutcome && rec.status === 'taken') {
        retire(rec, outcome);
      }
      if (hasKey) {
        rec.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const rec = records.get(id);
      if (!rec) return refuse('no such item');
      if (rec.status !== 'waiting') return refuse('item is not waiting');

      waiting.delete(rec);
      retire(rec, 'cancelled');
      return { ok: true };
    },

    pause() {
      sweep(now());
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep(now());
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep(now());
      const rec = records.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```