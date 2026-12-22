```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const ACTIVE = new Set(['waiting', 'taken']);

const fail = (reason) => ({ ok: false, reason });

const isBlank = (s) => typeof s !== 'string' || s.trim() === '';

// Credential patterns, applied in order. Each replacement keeps any
// surrounding context (schemes, user names, setting names) readable.
const REDACTIONS = [
  // Private key blocks, including ones cut off before the END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?(?:-----)?[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],

  // JSON Web Tokens.
  [/\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g, REDACTED],

  // GitHub.
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, REDACTED],

  // GitLab.
  [/\bgl(?:pat|ptt|rt|dt|cbt)-[\w-]{20,}/g, REDACTED],

  // npm.
  [/\bnpm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack.
  [/\bxox[abposr]-[\w-]{10,}/g, REDACTED],
  [/\bxapp-[\w-]{10,}/g, REDACTED],

  // Stripe.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  [/\bwhsec_[A-Za-z0-9]{10,}/g, REDACTED],

  // OpenAI and Anthropic (sk-, sk-proj-, sk-ant-, ...).
  [/\bsk-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bsk-ant-[\w-]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/\bAIza[\w-]{35}/g, REDACTED],
  [/\bya29\.[\w-]{20,}/g, REDACTED],

  // Authorization header values: keep the scheme, replace the secret.
  [
    /(\bauthorization["']?\s*[:=]\s*["']?(?:(?:bearer|basic|token)\s+)?)[^\s"',;]+/gi,
    `$1${REDACTED}`,
  ],

  // Bearer and Basic values outside a header. The lookahead requires a
  // digit or symbol so ordinary words after "basic" are left alone.
  [
    /(\b(?:bearer|basic)\s+)(?=[\w.~+\/-]*[\d.+\/=~_-])[\w.~+\/-]{12,}=*/gi,
    `$1${REDACTED}`,
  ],

  // Passwords inside URLs: scheme://user:password@host.
  [/(\b[a-z][a-z\d+.-]*:\/\/[^\/\s:@]*:)[^\s\/@]+(?=@)/gi, `$1${REDACTED}`],

  // Assignments of 8+ character values to names ending in a secret word.
  [
    /(\b[\w.-]*(?:password|passwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|secret[_ -]?key)\s*[=:]\s*)("[^"\r\n]{8,}"|'[^'\r\n]{8,}'|[^\s"'`,;&]{8,})/gi,
    (match, prefix, value) => {
      const q = value[0];
      if (q === '"' || q === "'") {
        return prefix + q + REDACTED + value.slice(-1);
      }
      return prefix + REDACTED;
    },
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now = () => Date.now() } = {}) {
  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  // Expire waiting items older than 24 hours. Runs before every operation,
  // so expiry applies even while the queue is paused.
  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
  }

  // Return a copy so callers cannot mutate internal state.
  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function hasActiveItemFor(task) {
    for (const rec of items.values()) {
      if (rec.task === task && ACTIVE.has(rec.status)) return true;
    }
    return false;
  }

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return fail('bad-task');
      if (isBlank(prompt)) return fail('bad-prompt');
      if (hasActiveItemFor(task)) return fail('task-active');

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
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...items.values()]
        .filter((rec) => rec.status === 'waiting')
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(snapshot);
    },

    take(id, worker) {
      sweep(now());
      if (paused) return fail('paused');
      if (isBlank(worker)) return fail('bad-worker');
      const rec = items.get(id);
      if (!rec) return fail('not-found');
      if (rec.status !== 'waiting') return fail('not-waiting');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, report = {}) {
      const t = now();
      sweep(t);
      const rec = items.get(id);
      if (!rec) return fail('not-found');
      if (rec.worker === null) return fail('not-taken');
      if (worker !== rec.worker) return fail('wrong-worker');

      const { text, outcome, key } = report ?? {};

      if (key !== undefined && typeof key !== 'string') return fail('bad-key');
      // A repeated key is a no-op, whatever the contents.
      if (key !== undefined && rec.keys.has(key)) return { ok: true };

      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return fail('bad-outcome');
      }
      if (text !== undefined && typeof text !== 'string') return fail('bad-text');
      if (text === undefined && outcome === undefined) return fail('empty-report');

      if (key !== undefined) rec.keys.add(key);
      if (text !== undefined) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later ones are recorded but ignored.
      if (outcome !== undefined && rec.status === 'taken') {
        rec.status = outcome;
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = items.get(id);
      if (!rec) return fail('not-found');
      if (rec.status !== 'waiting') return fail('not-waiting');

      rec.status = 'cancelled';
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
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```