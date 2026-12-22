```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OVER = new Set(['done', 'failed', 'cancelled', 'expired']);
const B = '(?<![A-Za-z0-9])'; // not directly preceded by a letter or digit

const refuse = (reason) => ({ ok: false, reason });

// Applied in order. Each entry replaces only the secret, keeping surrounding text.
const SECRET_RULES = [
  // Private key blocks, including ones cut off before their END line.
  {
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    sub: REDACTED,
  },
  // JSON Web Tokens: eyJ + 8+ chars, '.', part, '.', optional signature.
  {
    re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
    sub: REDACTED,
  },
  // Authorization: Basic values (scheme stays readable).
  {
    re: /(Authorization:\s*Basic\s+)[^\s"'`]+/gi,
    sub: `$1${REDACTED}`,
  },
  // Bearer values of 16+ characters; trailing '=' is replaced too.
  {
    re: /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi,
    sub: `$1${REDACTED}`,
  },
  // Passwords inside URLs (user name and scheme stay readable).
  {
    re: /([a-z][a-z0-9+.-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/gi,
    sub: `$1${REDACTED}`,
  },
  // Service keys and tokens.
  { re: /ghp_[A-Za-z0-9_]+/g, sub: REDACTED },
  { re: new RegExp(`${B}(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}glpat-[A-Za-z0-9_-]{10,}`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}npm_[A-Za-z0-9]{20,}`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}xox[a-z]-[A-Za-z0-9_-]{10,}`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}sk-[A-Za-z0-9_-]{16,}`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}(?:sk_live_|sk_test_|rk_live_|rk_test_)[A-Za-z0-9_]{10,}`, 'g'), sub: REDACTED },
  { re: new RegExp(`${B}AIza[A-Za-z0-9_-]{30,}`, 'g'), sub: REDACTED },
  // AWS access key IDs: the whole alphanumeric run must be exactly 20 characters.
  { re: new RegExp(`${B}(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])`, 'g'), sub: REDACTED },
  // Secret values of 8+ characters assigned with = or : to sensitive names.
  {
    re: /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|secret[_ -]?key))(["']?\s*[=:]\s*["']?)([^\s"'`&,;]{8,})/gi,
    sub: `$1$2${REDACTED}`,
  },
];

function redact(text) {
  let out = text;
  for (const { re, sub } of SECRET_RULES) out = out.replace(re, sub);
  return out;
}

export function createQueue({ now }) {
  const records = new Map();
  let seq = 0;
  let paused = false;

  const view = (r) => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire waiting items that are 24 hours old. Runs on every call, so it
  // applies even while the queue is paused. Taken items never expire.
  const sweep = (t) => {
    for (const r of records.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  };

  const ordered = () =>
    [...records.values()].sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq);

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('invalid task');
      if (typeof prompt !== 'string' || prompt.trim() === '') return refuse('empty prompt');
      for (const r of records.values()) {
        if (r.task === task && (r.status === 'waiting' || r.status === 'taken')) {
          return refuse('task already queued');
        }
      }
      const id = randomUUID();
      records.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
        seq: ++seq,
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return ordered().filter((r) => r.status === 'waiting').map(view);
    },

    take(id, worker) {
      sweep(now());
      if (typeof worker !== 'string' || worker.trim() === '') return refuse('invalid worker');
      const r = records.get(id);
      if (!r) return refuse('unknown item');
      if (paused) return refuse('paused');
      if (r.status !== 'waiting') return refuse('not waiting');
      r.status = 'taken';
      r.worker = worker;
      return { ok: true, item: view(r) };
    },

    report(id, worker, options) {
      const t = now();
      sweep(t);
      const r = records.get(id);
      if (!r) return refuse('unknown item');
      if (r.worker === null || typeof worker !== 'string' || worker !== r.worker) {
        return refuse('not the assigned worker');
      }
      const { text = null, outcome = null, key = null } = options ?? {};
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (text !== null && typeof text !== 'string') return refuse('invalid text');
      if (key !== null && typeof key !== 'string') return refuse('invalid key');
      // A repeated key is a no-op, whatever the rest of the report contains.
      if (key !== null && r.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) return refuse('empty report');

      if (key !== null) r.keys.add(key);
      if (text !== null) r.messages.push({ text: redact(text), at: t });
      // Only a taken item takes an outcome; the first outcome stands.
      if (outcome !== null && r.status === 'taken') r.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const r = records.get(id);
      if (!r) return refuse('unknown item');
      if (OVER.has(r.status)) return refuse('item is already over');
      r.status = 'cancelled';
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