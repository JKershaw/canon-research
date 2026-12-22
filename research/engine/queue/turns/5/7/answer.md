```javascript
// work-queue.mjs
//
// An in-memory queue of prompts for coding agents, with a record of what each
// worker reported. Every method is synchronous. Refusals return
// { ok: false, reason } instead of throwing.
//
// Choices where the spec left room:
// - pause() stops poll() from returning anything and stops take(). add,
//   report, cancel and get keep working so in-flight workers can finish.
// - Expiry is checked against now() on every call, so a waiting item that is
//   24 hours old is marked expired by the next call to any method.
// - Ids are sequential strings ("w1", "w2", ...) scoped to one queue.
// - get() and poll() return copies, so callers cannot change queue state.

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Rules run in order. Private key blocks go first so their contents are removed
// whole. GitHub tokens go before the generic JWT rule so that a GitHub token
// with an embedded JWT is removed in one piece. Assignments go last so they see
// the text after the other credentials have already been replaced.
// ---------------------------------------------------------------------------

const RULES = [
  // Private key blocks of every kind, including PGP. A block with no END line
  // is redacted through to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    () => REDACTED,
  ],

  // GitHub tokens, redacted whole at any length. ghp_ tokens are redacted even
  // after a letter or digit. The other prefixes are redacted only when they do
  // not follow a letter or digit, so "highs_and_lows" survives. The body is a
  // JWT if one is embedded, otherwise letters, digits and underscores.
  [
    /(?:(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)|ghp_)(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|[A-Za-z0-9_]+)/g,
    () => REDACTED,
  ],

  // JSON Web Tokens, redacted anywhere.
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, () => REDACTED],

  // Prefixed keys. Each must not directly follow a letter or digit. Each needs
  // enough characters after the prefix to count as a key, so short look-alikes
  // such as "sk-learn" and "npm_config" survive.
  // Slack bot, user, app-level-less, refresh and similar tokens (xapp- is not matched).
  [/(?<![A-Za-z0-9])xox[abcdeoprs]-[A-Za-z0-9-]{10,}/g, () => REDACTED],
  // GitLab personal, deploy, pipeline trigger, runner and similar tokens.
  [
    /(?<![A-Za-z0-9])(?:glpat|gldt|glptt|glrt|glsoat|glcbt|glimt)-[A-Za-z0-9_-]{10,}/g,
    () => REDACTED,
  ],
  // npm access tokens.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, () => REDACTED],
  // Stripe secret (sk_) and restricted (rk_) keys. Publishable (pk_) keys are not matched.
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, () => REDACTED],
  // OpenAI, Anthropic and other sk- keys. This also matches ordinary-looking
  // words of 16 or more characters after "sk-".
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  // AWS access key ids.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, () => REDACTED],
  // Google API keys. Google OAuth secrets (GOCSPX-) and tokens (ya29.) are not matched.
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g, () => REDACTED],

  // Bearer tokens, redacted from 16 characters. The word "Bearer" stays readable.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, (m, head) => head + REDACTED],

  // Basic credentials, redacted however short, but only inside an Authorization
  // header. The header name and value may be quoted.
  [
    /(\bAuthorization["'`]?\s*:\s*["'`]?\s*Basic\s+)[^\s"'`,;()]+/gi,
    (m, head) => head + REDACTED,
  ],

  // Passwords in URLs. The password runs to the first "@". The scheme, user name
  // and host stay readable.
  [
    /(?<![A-Za-z0-9+.\-])([A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s@]+(?=@)/g,
    (m, head) => head + REDACTED,
  ],

  // Assigned secrets. The setting's name must end in password, passwd, secret,
  // token, api key, access key, private key or secret key, in any case, with
  // "_" or "-" allowed inside those words. The name is followed by optional
  // quote, optional spaces, a single "=" or ":" and the value. The value ends at
  // whitespace, quote, backtick, comma, semicolon or parenthesis. It is redacted
  // only from 8 characters.
  [
    /(?<![A-Za-z0-9_-])([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key))(["'`]?\s*[=:]\s*(?![=:>]))(["'`]?)([^\s"'`,;()]+)/gi,
    (m, name, closing, quote, value) =>
      value.length >= 8 ? name + closing + quote + REDACTED : m,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacer] of RULES) {
    out = out.replace(pattern, replacer);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const blank = (s) => typeof s !== 'string' || s.trim() === '';
  const present = (v) => v !== undefined && v !== null;

  // Reads the clock once and expires any waiting item that is 24 hours old.
  // Expiry happens at exactly 24 hours (>=), so the item can no longer be taken then.
  function tick() {
    const t = clock();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= EXPIRY_MS) {
        rec.status = 'expired';
      }
    }
    return t;
  }

  // Public copy of an item. Internal bookkeeping (addedAt, keys) is not exposed.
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

  return {
    add(args) {
      const t = tick();
      const { task, prompt } = args ?? {};

      if (typeof task !== 'string') return fail('task must be a string');
      if (blank(prompt)) return fail('prompt is empty');

      for (const rec of items.values()) {
        if (
          rec.task === task &&
          (rec.status === 'waiting' || rec.status === 'taken')
        ) {
          return fail('task already has an item waiting or in progress');
        }
      }

      const id = `w${++seq}`;
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      });
      return { ok: true, id };
    },

    poll() {
      tick();
      if (paused) return [];
      return [...items.values()]
        .filter((rec) => rec.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      tick();
      if (blank(worker)) return fail('worker name is empty');
      if (paused) return fail('queue is paused');

      const rec = items.get(id);
      if (!rec) return fail('no such item');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, options) {
      const t = tick();
      const { text, outcome, key } = options ?? {};

      if (blank(worker)) return fail('worker name is empty');

      const rec = items.get(id);
      if (!rec) return fail('no such item');
      // Covers items nobody has taken: their worker is null.
      if (rec.worker !== worker) {
        return fail('only the worker that took this item can report on it');
      }

      const hasText = present(text);
      const hasOutcome = present(outcome);
      const hasKey = present(key);

      if (hasText && typeof text !== 'string') return fail('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return fail('outcome must be done or failed');
      }
      if (hasKey && typeof key !== 'string') return fail('key must be a string');

      // A retry with a recorded key changes nothing, whatever it carries.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      if (!hasText && !hasOutcome) return fail('report needs text or an outcome');

      if (hasText) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands. Later outcomes are ignored, but messages are still recorded.
      if (hasOutcome && rec.status === 'taken') {
        rec.status = outcome;
      }
      if (hasKey) rec.keys.add(key);

      return { ok: true };
    },

    cancel(id) {
      tick();
      const rec = items.get(id);
      if (!rec) return fail('no such item');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);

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
      tick();
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```