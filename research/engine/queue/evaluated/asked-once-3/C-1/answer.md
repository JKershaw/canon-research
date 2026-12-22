```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a record of what each worker reported.
// Every method is synchronous. Methods that can refuse return { ok: false, reason }.

const WAITING_LIMIT_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Specific token forms come first, then the generic name/value rule.
const CREDENTIAL_RULES = [
  // PEM private key blocks. A block cut off before its END line is redacted to the end of the text.
  [
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens: three base64url segments, the first two non-empty.
  [/(?<![A-Za-z0-9])eyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],
  // AWS access key ids.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],
  // Google API keys.
  [/(?<![A-Za-z0-9])AIza[\w-]{35}/g, REDACTED],
  // GitHub personal access tokens: any ghp_ prefix, however short, even after other letters.
  [/ghp_\w*/g, REDACTED],
  // Other GitHub token types.
  [/(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)\w{20,}/g, REDACTED],
  // GitLab personal access tokens.
  [/(?<![A-Za-z0-9])glpat-[\w-]{20,}/g, REDACTED],
  // npm access tokens.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  // Slack tokens.
  [/(?<![A-Za-z0-9])xox[abposr]-[\w-]{10,}/g, REDACTED],
  // Stripe secret, restricted and publishable keys.
  [/(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_\w{10,}/g, REDACTED],
  // OpenAI and Anthropic style "sk-" keys.
  [/(?<![A-Za-z0-9])sk-[\w-]{20,}/g, REDACTED],
  // Value of a Bearer or Basic authorization header. The scheme and header name are kept.
  [
    /(\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"',;]+/gi,
    '$1[REDACTED]',
  ],
  // Password in scheme://user:password@host. The scheme, user and host are kept.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g, '$1[REDACTED]'],
  // Values of 8 or more characters assigned with = or : to sensitive names. The name is kept.
  [
    /((?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?\s*[=:]\s*["']?)[^\s"'&,;]{8,}/gi,
    '$1[REDACTED]',
  ],
];

function redact(text) {
  return CREDENTIAL_RULES.reduce(
    (out, [pattern, replacement]) => out.replace(pattern, replacement),
    text,
  );
}

export function createQueue({ now = () => Date.now() } = {}) {
  const items = new Map();   // every item ever added, by id; never pruned
  const waiting = new Map(); // items still waiting, in creation order (oldest first)
  const active = new Map();  // task -> its item while that item is waiting or taken
  let sequence = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isAbsent = (value) => value === undefined || value === null;
  const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

  // Called when an item stops being waiting or taken.
  function release(item) {
    waiting.delete(item.id);
    if (active.get(item.task) === item) active.delete(item.task);
  }

  // Expires waiting items that have waited long enough. Runs even while paused.
  function sweep(t) {
    for (const item of waiting.values()) {
      if (t - item.createdAt >= WAITING_LIMIT_MS) {
        item.status = 'expired';
        release(item);
      }
    }
  }

  // Copy handed to callers, so they cannot change stored state.
  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  return {
    add(options) {
      const t = now();
      sweep(t);
      const { task, prompt } = options ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt must be a non-blank string');
      if (active.has(task)) return refuse('task already has a waiting or taken item');

      sequence += 1;
      const item = {
        id: `item-${sequence}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        createdAt: t,
        keys: new Set(),
      };
      items.set(item.id, item);
      waiting.set(item.id, item);
      active.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      const t = now();
      sweep(t);
      if (isBlank(worker)) return refuse('worker name must be a non-blank string');
      if (paused) return refuse('queue is paused');
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      waiting.delete(item.id);
      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, payload) {
      const t = now();
      sweep(t);
      const { text, outcome, key } = payload ?? {};

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (worker !== item.worker) return refuse('only the worker that took the item can report');

      const hasText = !isAbsent(text);
      const hasOutcome = !isAbsent(outcome);
      const hasKey = !isAbsent(key);
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (!hasText && !hasOutcome) return refuse('report needs text, an outcome or both');

      // A repeated key is accepted and changes nothing.
      if (hasKey && item.keys.has(key)) return { ok: true };

      // Everything is valid from here on, so the report is recorded.
      if (hasText) item.messages.push({ text: redact(text), at: t });
      if (hasOutcome && item.status === 'taken') {
        // The first outcome stands. Later outcomes are accepted and ignored.
        item.status = outcome;
        release(item);
      }
      if (hasKey) item.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'cancelled';
      release(item);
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
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```