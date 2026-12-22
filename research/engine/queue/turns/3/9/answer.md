```js
// Work queue: prompts for coding agents, held in memory until a worker takes
// them, with a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns, applied in order. Each replaces only the secret itself.
// Lookbehinds stop prefixes matching inside longer words.
const RULES = [
  // Private key blocks of every kind (PEM, OpenSSH, PGP, ...). A block with
  // no END line is redacted through to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi,
    REDACTED,
  ],

  // Password in a URL: scheme://user:password@host keeps user and host.
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]+:)[^\s@\/]+@/gi, `$1${REDACTED}@`],

  // GitHub, redacted whole however short. The dotted part covers the newer
  // form with a JSON Web Token embedded after the prefix.
  [/(?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g, REDACTED],

  // GitLab personal, project, runner and deploy tokens.
  [/(?<![A-Za-z0-9])gl(?:pat|ptt|rt|dt)-[A-Za-z0-9_-]+/g, REDACTED],

  // npm: "npm_" plus 36 characters. Shorter npm_* names such as
  // npm_package_name are not tokens and are left alone.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack bot, user, app and refresh tokens.
  [/(?<![A-Za-z0-9])xox[abposr]-[A-Za-z0-9-]+/g, REDACTED],

  // OpenAI and Anthropic keys (sk-, sk-proj-, sk-ant-...).
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe secret, restricted and publishable keys.
  [/(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g, REDACTED],

  // AWS access key IDs. The secret key is caught by the assignment rule.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35,}/g, REDACTED],
  [/(?<![A-Za-z0-9])ya29\.[0-9A-Za-z_-]+/g, REDACTED],

  // JSON Web Tokens: header.payload.signature, with the header starting eyJ.
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Bearer tokens of 16 or more characters. The word "Bearer" stays readable.
  [
    /\b(bearer\s+)([A-Za-z0-9._~+\/-]+=*)/gi,
    (match, prefix, token) => (token.length >= 16 ? prefix + REDACTED : match),
  ],

  // Basic authorization headers: redacted whenever the header is named.
  [/(\bauthorization["']?\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+\/]+=*/gi, `$1${REDACTED}`],

  // Bare Basic credentials: at least 8 characters with a digit or base64
  // symbol, so prose such as "basic usage" survives.
  [
    /\b(basic\s+)([A-Za-z0-9+\/]{8,}=*)/gi,
    (match, prefix, token) => (/[0-9+\/=]/.test(token) ? prefix + REDACTED : match),
  ],

  // Assigned secrets. The setting name ends in password, passwd, secret,
  // token, API, access key, private key or secret key, in any case and with
  // any prefix. Values under 8 characters are left alone; quotes are kept.
  [
    /(?<![A-Za-z0-9])([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|api|access[_-]?key|private[_-]?key|secret[_-]?key))(["']?\s*[:=]\s*)(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s"'`,;&]+))/gi,
    (match, name, sep, dq, sq, bare) => {
      const value = dq ?? sq ?? bare;
      if (value.length < 8) return match;
      const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '';
      return `${name}${sep}${quote}${REDACTED}${quote}`;
    },
  ],
];

function redact(text) {
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

export function createQueue({ now }) {
  const items = new Map();
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string';
  const isFilled = (s) => isText(s) && s.trim() !== '';
  const find = (id) => items.get(String(id));

  // A waiting item expires 24 hours after it was added. Taken items never do.
  function expireStale() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

  // Copies only, so callers cannot change queue state.
  const view = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ ...m })),
  });

  return {
    add(input) {
      expireStale();
      const { task, prompt } = input ?? {};
      if (!isText(task)) return refuse('task must be a string');
      if (!isFilled(prompt)) return refuse('prompt is empty');
      for (const item of items.values()) {
        if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
          return refuse('task already has an open item');
        }
      }
      const id = String(nextId++);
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

    // Waiting items, oldest first. Empty while paused.
    poll() {
      expireStale();
      if (paused) return [];
      return [...items.values()].filter((i) => i.status === 'waiting').map(view);
    },

    take(id, worker) {
      expireStale();
      if (!isFilled(worker)) return refuse('worker name is empty');
      if (paused) return refuse('queue is paused');
      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, input) {
      expireStale();
      const { text, outcome, key } = input ?? {};
      if (!isFilled(worker)) return refuse('worker name is empty');
      const item = find(id);
      if (!item) return refuse('no such item');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (text != null && !isText(text)) return refuse('text must be a string');
      if (key != null && !isText(key)) return refuse('key must be a string');
      if (text == null && outcome == null) return refuse('report has no text or outcome');
      if (item.worker !== worker) return refuse('only the worker that took the item can report');

      // A retry of an already recorded report changes nothing.
      if (key != null && item.keys.has(key)) return { ok: true };
      if (key != null) item.keys.add(key);

      if (text != null) item.messages.push({ text: redact(text), at: now() });

      // Only the first outcome counts, so it applies only while still taken.
      if (outcome != null && item.status === 'taken') item.status = outcome;

      return { ok: true };
    },

    cancel(id) {
      expireStale();
      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      item.status = 'cancelled';
      return { ok: true };
    },

    // While paused, take and poll hand out nothing. Adds, reports, cancels
    // and expiry keep working.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      expireStale();
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```