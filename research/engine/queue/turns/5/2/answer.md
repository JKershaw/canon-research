```javascript
// work-queue.js
//
// An in-memory queue of prompts for coding agents, with a record of what each
// worker reported. Synchronous, dependency-free, ES module.
//
// Choices where the definition left things open:
// - Ids are strings from a counter ("1", "2", ...) in the order items were added.
// - poll() lists waiting items oldest first. It returns [] while paused.
// - pause() stops take() and poll(). Reports and cancels still work.
//   Expiry follows the wall clock, so a pause does not stop the 24-hour timer.
// - get(), poll(), take() and report() return copies, so callers cannot alter queue state.
// - Every method first expires any waiting item that has reached 24 hours.

const REDACTED = '[REDACTED]';
const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// Credential rules, applied in order. Each entry is [pattern, replacement].
// "(?<![A-Za-z0-9])" means the prefix must not directly follow a letter or digit.
const RULES = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...).
  // With no END line, the block runs to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    REDACTED,
  ],

  // GitHub tokens. ghp_ is redacted anywhere; the other prefixes need a boundary.
  // Each token ends at the first non-word character unless a JWT is embedded.
  [
    /ghp_(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)/g,
    REDACTED,
  ],

  // JSON Web Tokens, redacted anywhere.
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],

  // GitLab (10 or more characters after the prefix).
  [/(?<![A-Za-z0-9])gl(?:pat|rt|dt|cbt|soat|imt|ptt|oat|ft)-[\w-]{10,}/g, REDACTED],

  // Slack bot, user, legacy and similar tokens (xapp- and webhook URLs are not matched).
  [/(?<![A-Za-z0-9])xox[abcdeoprs]-[\w-]{10,}/g, REDACTED],

  // Stripe secret and restricted keys (publishable pk_ keys are not matched).
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],

  // OpenAI and Anthropic keys (sk-, sk-proj-, sk-ant-): sk- plus 16 or more characters.
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],

  // npm tokens (20 or more characters after the prefix).
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[A-Z0-9]{16}/g, REDACTED],

  // Google API keys (30 or more characters after AIza).
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],

  // Basic credentials, only inside an Authorization header. Quotes around the
  // name or value are allowed. The scheme word stays readable.
  [
    /(\bAuthorization["'`]?\s*:\s*["'`]?\s*Basic\s+)[^\s"'`,;()]+/gi,
    `$1${REDACTED}`,
  ],

  // Bearer tokens of 16 or more characters. The word Bearer stays readable.
  [/(\bBearer\s+)[\w.~+\/=-]{16,}/gi, `$1${REDACTED}`],

  // Passwords in URLs. The password runs to the first @. The scheme, user name and host stay readable.
  [
    /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@]+(?=@)/g,
    `$1${REDACTED}`,
  ],

  // Assigned secrets. The setting name must end in one of the listed words, joined
  // by _ or - where it has more than one word. The name is followed by a single
  // = or : (spaces and line breaks allowed), not by =>, == or :=.
  // The value must be 8 or more characters and ends at a space, quote, backtick,
  // comma, semicolon or parenthesis.
  [
    /((?:api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key|password|passwd|secret|token)["'`]?\s*(?:=(?![=>])|:(?!=))\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isName = (s) => typeof s === 'string' && s.trim() !== '';
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  const items = new Map();   // id -> record. Never removed.
  const waiting = new Map(); // id -> record for waiting items, in the order added.
  const active = new Map();  // task -> id of its waiting or taken item.
  let lastId = 0;
  let paused = false;

  // Public snapshot of a record. Copies messages so callers cannot change state.
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Frees the task slot if this item still holds it.
  const release = (rec) => {
    if (active.get(rec.task) === rec.id) active.delete(rec.task);
  };

  // Expires waiting items that have been waiting for 24 hours or more.
  // Taken items are never swept.
  const sweep = (t) => {
    for (const rec of waiting.values()) {
      if (t - rec.addedAt >= DAY_MS) {
        waiting.delete(rec.id);
        rec.status = 'expired';
        release(rec);
      }
    }
  };

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return fail('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') return fail('empty prompt');

      const t = clock();
      sweep(t);
      if (active.has(task)) return fail('task already queued');

      const id = String(++lastId);
      const rec = {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      };
      items.set(id, rec);
      waiting.set(id, rec);
      active.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep(clock());
      if (paused) return [];
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      sweep(clock());
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (!isName(worker)) return fail('bad worker');
      if (rec.status === 'taken') return fail('already taken');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);
      if (paused) return fail('paused');

      waiting.delete(id);
      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, options) {
      // A taken item never expires, so no sweep is needed here.
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (rec.worker === null) return fail('not taken');
      if (worker !== rec.worker) return fail('not the worker');

      const { text, outcome, key } = options ?? {};

      // A retry with a recorded key changes nothing, whatever it carries.
      if (typeof key === 'string' && rec.keys.has(key)) return { ok: true };

      if (key != null && typeof key !== 'string') return fail('bad key');
      if (text != null && typeof text !== 'string') return fail('bad text');
      if (outcome != null && !OUTCOMES.has(outcome)) return fail('bad outcome');

      const hasText = typeof text === 'string';
      const hasOutcome = outcome != null;
      if (!hasText && !hasOutcome) return fail('nothing to report');

      if (hasText) {
        rec.messages.push({ text: redact(text), at: clock() });
      }
      // The first outcome stands. Later outcomes add no status change.
      if (hasOutcome && rec.status === 'taken') {
        rec.status = outcome;
        release(rec);
      }
      if (typeof key === 'string') rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(clock());
      const rec = items.get(id);
      if (!rec) return fail('not found');
      if (rec.status !== 'waiting') return fail(`item is ${rec.status}`);

      waiting.delete(id);
      rec.status = 'cancelled';
      release(rec);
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
      sweep(clock());
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```