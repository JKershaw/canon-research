```javascript
import { randomUUID } from 'node:crypto';

const WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// Token and key formats. Order matters: PEM blocks come first so their
// base64 bodies are never inspected by the other patterns.
const KEY_PATTERNS = [
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
  // JSON Web Tokens (the signature segment may be empty)
  /eyJ[\w-]+\.[\w-]+\.[\w-]*/g,
  // GitHub ghp_ tokens are redacted even when joined to another word
  /ghp_[A-Za-z0-9]{16,}/g,
  // Other prefixes count only when no letter or digit comes right before them
  /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]{16,}/g,
  /(?<![A-Za-z0-9])(?:glpat|gldt|glrt|glcbt|glptt|glsoat)-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{16,}/g,
  /(?<![A-Za-z0-9])xox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_[A-Za-z0-9_]{16,}/g,
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g,
];

const BEARER = /\b(Bearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;
const BASIC_HEADER = /(\bAuthorization[ \t]*:[ \t]*Basic[ \t]+)[^\s'",;]+/gi;
// A bare "Basic" value is redacted only when it looks like base64
const BASIC_BARE = /(\bBasic[ \t]+)(?=[A-Za-z0-9+\/]*[0-9+\/=])[A-Za-z0-9+\/]{8,}={0,2}/gi;
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi;
const ASSIGNED =
  /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|([^\s"',;&]{8,}))/gi;

function redact(text) {
  let out = text;
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(BEARER, (_, head) => head + REDACTED);
  out = out.replace(BASIC_HEADER, (_, head) => head + REDACTED);
  out = out.replace(BASIC_BARE, (_, head) => head + REDACTED);
  out = out.replace(URL_PASSWORD, (_, head) => head + REDACTED);
  out = out.replace(ASSIGNED, (_, head, dq, sq) => {
    if (dq !== undefined) return `${head}"${REDACTED}"`;
    if (sq !== undefined) return `${head}'${REDACTED}'`;
    return head + REDACTED;
  });
  return out;
}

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

export function createQueue({ now = Date.now } = {}) {
  const records = new Map();
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isBlank = (s) => typeof s !== 'string' || s.trim() === '';

  // Expiry is evaluated against the clock on every call. Pausing does not
  // stop the clock, so paused time counts toward the 24-hour limit.
  function sweep(t) {
    for (const rec of records.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= WAIT_LIMIT_MS) {
        rec.status = 'expired';
      }
    }
  }

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return fail('invalid task');
      if (task.trim() === '') return fail('empty task');
      if (typeof prompt !== 'string') return fail('invalid prompt');
      if (prompt.trim() === '') return fail('empty prompt');

      const name = task.trim();
      for (const rec of records.values()) {
        if (rec.task !== name) continue;
        if (rec.status === 'waiting') return fail('task already waiting');
        if (rec.status === 'taken') return fail('task already taken');
      }

      const id = randomUUID();
      records.set(id, {
        id,
        task: name,
        prompt, // stored exactly as given
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        seenKeys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...records.values()]
        .filter((rec) => rec.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt) // stable, so ties keep insertion order
        .map(view);
    },

    take(id, worker) {
      const t = now();
      sweep(t);
      if (isBlank(worker)) return fail('blank worker');
      if (paused) return fail('paused');
      const rec = records.get(id);
      if (!rec) return fail('not found');
      if (rec.status === 'expired') return fail('expired');
      if (rec.status !== 'waiting') return fail('not waiting');
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts = {}) {
      const t = now();
      sweep(t);
      const rec = records.get(id);
      if (!rec) return fail('not found');
      if (rec.worker === null) return fail('not taken');
      if (worker !== rec.worker) return fail('not the worker');

      const { text, outcome, key } = opts ?? {};
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasKey = key !== undefined && key !== null;

      if (hasText && typeof text !== 'string') return fail('invalid text');
      if (hasOutcome && !OUTCOMES.has(outcome)) return fail('invalid outcome');
      if (hasKey && typeof key !== 'string') return fail('invalid key');
      if (!hasText && !hasOutcome) return fail('nothing to report');

      // A repeated key changes nothing. Keys are recorded only on acceptance,
      // so a refused report does not use up its key.
      if (hasKey && rec.seenKeys.has(key)) return { ok: true };

      if (hasText) rec.messages.push({ text: redact(text), at: t });
      // The first outcome sticks; later ones are accepted but ignored.
      if (hasOutcome && rec.status === 'taken') rec.status = outcome;
      if (hasKey) rec.seenKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = records.get(id);
      if (!rec) return fail('not found');
      if (rec.status === 'expired') return fail('expired');
      if (rec.status !== 'waiting') return fail('not waiting');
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
      sweep(now());
      const rec = records.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```

I haven't run this. Choices I made where the spec left room:

- **Expiry** is checked lazily against `now()` on every call, so no timers are needed. Pausing doesn't stop the clock.
- **Task names** are trimmed before they are stored and compared. Blank tasks are refused.
- **Length floors** on prefixed tokens (for example, 16 characters after `ghp_`) are my picks, since the spec doesn't set them.
- **Bare `Basic` values** are redacted only when they look like base64 (they contain a digit, `+`, `/`, or `=`). A value after `Authorization: Basic` is always redacted.
- **`null` fields** in `report` count as absent.
- **Order of checks in `report`:** worker first, then field shapes, then the duplicate-key check. A refused report never uses up its key.