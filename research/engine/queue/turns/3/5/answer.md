```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Each rule is [pattern, replacer]. Order matters: whole-token and whole-block
// rules run first so later, looser rules never see partial secrets.
const REDACTION_RULES = [
  // Private key blocks of every kind (RSA, EC, OpenSSH, PGP, ...).
  // A block with no END line runs to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g,
    () => REDACTED,
  ],

  // GitHub tokens, however short, including forms with a JWT after the prefix.
  [
    /(?<![A-Za-z0-9_])(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g,
    () => REDACTED,
  ],

  // JSON Web Tokens: header.payload.signature (header and payload are base64url).
  [
    /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
    () => REDACTED,
  ],

  // GitLab personal access tokens.
  [/(?<![A-Za-z0-9_])glpat-[A-Za-z0-9_-]+/g, () => REDACTED],

  // npm access tokens.
  [/(?<![A-Za-z0-9_])npm_[A-Za-z0-9]+/g, () => REDACTED],

  // Slack tokens (xoxb-, xoxa-, xoxp-, xoxo-, xoxr-, xoxs-).
  [/(?<![A-Za-z0-9_])xox[abposr]-[A-Za-z0-9-]+/g, () => REDACTED],

  // OpenAI and Anthropic keys (sk-, sk-proj-, sk-ant-).
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]+/g, () => REDACTED],

  // Stripe secret, restricted and publishable keys.
  [/(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g, () => REDACTED],

  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, () => REDACTED],

  // Google API keys.
  [/AIza[0-9A-Za-z_-]{35}/g, () => REDACTED],

  // Basic authorization header, keeping the header name and scheme.
  [
    /(\bauthorization\s*:\s*["']?basic\s+)([A-Za-z0-9+/]+=*)/gi,
    (m, pre) => pre + REDACTED,
  ],

  // Bearer tokens, only from 16 characters, keeping the word "Bearer".
  [
    /(\bbearer\s+)([A-Za-z0-9\-._~+/]+=*)/gi,
    (m, pre, token) => (token.length >= 16 ? pre + REDACTED : m),
  ],

  // Passwords in URLs: scheme://user:PASSWORD@host. User and host stay readable.
  [
    /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:/@]*:)([^\s/@]+)(@)/g,
    (m, pre, password, at) => pre + REDACTED + at,
  ],

  // Assigned values whose setting name ends in password, passwd, secret, token,
  // API, or API/access/private/secret key. Values shorter than 8 characters are kept.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api|(?:api|access|private|secret)[_-]?key)["']?\s*[:=]\s*["']?)([^\s"'`,;&\[\]]{8,})/gi,
    (m, pre) => pre + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacer] of REDACTION_RULES) {
    out = out.replace(pattern, replacer);
  }
  return out;
}

const isNonBlank = (s) => typeof s === 'string' && s.trim() !== '';

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record, in insertion order
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  // Snapshot returned to callers, so they cannot mutate internal state.
  const view = (it) => ({
    id: it.id,
    task: it.task,
    prompt: it.prompt,
    status: it.status,
    worker: it.worker,
    messages: it.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire waiting items that have passed 24 hours since being added.
  // Taken items never expire.
  function sweep() {
    const t = now();
    for (const it of items.values()) {
      if (it.status === 'waiting' && t - it.addedAt >= DAY_MS) {
        it.status = 'expired';
      }
    }
  }

  return {
    add({ task, prompt } = {}) {
      sweep();
      if (typeof task !== 'string') return fail('task must be a string');
      if (!isNonBlank(prompt)) return fail('prompt is empty');

      for (const it of items.values()) {
        if (it.task === task && (it.status === 'waiting' || it.status === 'taken')) {
          return fail('task already has an item waiting or taken');
        }
      }

      const id = `item-${++seq}`;
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      });
      return { ok: true, id };
    },

    // While paused, no items are handed out.
    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((it) => it.status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      sweep();
      const it = items.get(id);
      if (!it) return fail('no such item');
      if (paused) return fail('queue is paused');
      if (!isNonBlank(worker)) return fail('worker name is empty');
      if (it.status !== 'waiting') return fail(`item is ${it.status}`);

      it.status = 'taken';
      it.worker = worker;
      return { ok: true, item: view(it) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      sweep();
      const it = items.get(id);
      if (!it) return fail('no such item');
      if (!isNonBlank(worker)) return fail('worker name is empty');
      if (it.worker !== worker) return fail('worker did not take this item');

      if (text !== undefined && text !== null && typeof text !== 'string') {
        return fail('text must be a string');
      }
      if (key !== undefined && key !== null && typeof key !== 'string') {
        return fail('key must be a string');
      }

      const hasText = typeof text === 'string';
      const hasOutcome = outcome !== undefined && outcome !== null;

      if (!hasText && !hasOutcome) return fail('report has no text or outcome');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return fail('outcome must be "done" or "failed"');
      }

      // A repeated key is a retry: accept it and change nothing.
      if (key != null && it.keys.has(key)) return { ok: true };

      const at = now();
      if (hasText) {
        it.messages.push({ text: redact(text), at });
      }
      // The first outcome stands; later outcomes only add messages.
      if (hasOutcome && it.status === 'taken') {
        it.status = outcome;
      }
      if (key != null) {
        it.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const it = items.get(id);
      if (!it) return fail('no such item');
      if (it.status !== 'waiting') return fail(`item is ${it.status}`);

      it.status = 'cancelled';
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
      const it = items.get(id);
      return it ? view(it) : null;
    },
  };
}
```