```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Each pattern is global, and each replacement keeps any
// surrounding text (scheme, user name, setting name, Bearer, quotes) readable.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their end marker.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, a dot, a part, a dot, a signature that may be empty.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED], // always replaced, even after a letter or digit
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: 16 or more token characters, trailing "=" signs replaced too.
  [/(\bBearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, '$1' + REDACTED],

  // Authorization: Basic values.
  [/(\bAuthorization:[ \t]*Basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi, '$1' + REDACTED],

  // Passwords inside URLs: scheme://user:PASSWORD@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]+:)[^\s@\/]+(?=@)/g, '$1' + REDACTED],

  // Assigned secrets: a name ending in password/passwd/secret/token or an API/access/private/secret key,
  // followed by = or :, with an optional quote after the name and an optional quote or backtick before the value.
  // The value runs until a space, line break, quote, backtick, comma, semicolon or round bracket.
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*)(["'`]?)[^\s"'`,;()]{8,}/gi,
    '$1$2' + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const notBlank = (s) => typeof s === 'string' && s.trim() !== '';

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  // Expires old waiting items and returns the current time. Every method calls this first.
  const sweep = () => {
    const t = now();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
    return t;
  };

  const hasActiveItem = (task) => {
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return true;
      }
    }
    return false;
  };

  const snapshot = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add({ task, prompt } = {}) {
      const t = sweep();
      if (typeof task !== 'string') return refuse('invalid task');
      if (typeof prompt !== 'string' || prompt.trim() === '') return refuse('empty prompt');
      if (hasActiveItem(task)) return refuse('task already queued');

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        seq: ++seq,
        reportKeys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((item) => item.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(snapshot);
    },

    take(id, worker) {
      sweep();
      if (!notBlank(worker)) return refuse('invalid worker');
      if (paused) return refuse('paused');
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse('not waiting');

      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, report = {}) {
      const t = sweep();
      const { text = null, outcome = null, key = null } = report ?? {};

      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (!notBlank(worker) || item.worker !== worker) return refuse('not the worker');

      const hasText = text !== null;
      const hasOutcome = outcome !== null;
      const hasKey = key !== null;

      if (hasText && typeof text !== 'string') return refuse('invalid text');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') return refuse('invalid outcome');
      if (hasKey && typeof key !== 'string') return refuse('invalid key');

      // A repeated key is acknowledged and changes nothing, whatever its contents.
      if (hasKey && item.reportKeys.has(key)) return { ok: true };

      if (!hasText && !hasOutcome) return refuse('nothing to report');

      if (hasKey) item.reportKeys.add(key);
      if (hasText) item.messages.push({ text: redact(text), at: t });
      // The first outcome stands; later ones are ignored without being refused.
      if (hasOutcome && item.status === 'taken') item.status = outcome;

      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse('not waiting');

      item.status = 'cancelled';
      return { ok: true };
    },

    pause() {
      sweep();
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep();
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```