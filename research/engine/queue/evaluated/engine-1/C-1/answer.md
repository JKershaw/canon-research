```javascript
// work-queue.mjs
// An in-memory queue of prompts for coding agents, with a record of what each worker reported.
// Every method is synchronous. Refusals return { ok: false, reason } instead of throwing.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential redaction. Entries run in order. Private key blocks go first so nothing inside
// them is matched piecemeal. ghp_ tokens go before the bare JWT rule so an embedded JWT is
// removed along with its prefix.
const REDACTORS = [
  // Private key blocks of any kind, PGP included. With no END line, run to the end of the text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, REDACTED],

  // GitHub ghp_ tokens, anywhere. The newer form may embed a JWT.
  [/ghp_(?:eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*|[A-Za-z0-9_]+)/g, REDACTED],

  // JSON Web Tokens, anywhere. The first two parts must each be followed by a dot.
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Other key prefixes: redacted only when not glued to a preceding letter or digit.
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[abeoprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer tokens: keep the word, redact a token of 16 or more characters.
  [/(?<![A-Za-z0-9])(Bearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, (_, kept) => kept + REDACTED],

  // Basic credentials, only in an Authorization header. The name and value may be quoted.
  [/((?<![A-Za-z0-9])["']?Authorization["']?\s*:\s*["']?Basic\s+)[^\s"'`,;()]+/gi, (_, kept) => kept + REDACTED],

  // A URL whose user name ends in a secret setting's name: everything after the colon goes.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@"'`]*(?:password|passwd|secret|token|(?:api|access|private|secret)[-_]?key)):[^\s"'`,;()]+/gi,
    (_, kept) => kept + ':' + REDACTED],

  // URL password: from the colon to the first @, provided it contains no slash.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@"'`]*:)[^\s\/@"'`]+@/g, (_, kept) => kept + REDACTED + '@'],

  // Assigned secrets: a setting name, then = or :, then a value of 8 or more characters.
  // The value ends at whitespace, a quote, a backtick, a comma, a semicolon or a parenthesis.
  [/((?:password|passwd|secret|token|(?:api|access|private|secret)[-_]?key)["']?\s*[=:]\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    (_, kept) => kept + REDACTED],
];

function redact(text) {
  return REDACTORS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const isName = (s) => typeof s === 'string' && s.trim() !== '';

export function createQueue({ now }) {
  const items = new Map();          // id -> internal item, in the order added
  const activeByTask = new Map();   // task -> id of its item that is waiting or taken
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  function find(id) {
    if (typeof id !== 'string' && typeof id !== 'number') return undefined;
    return items.get(String(id));
  }

  function finish(item, status) {
    item.status = status;
    if (activeByTask.get(item.task) === item.id) activeByTask.delete(item.task);
  }

  // Expire a waiting item once 24 hours have passed since it was added.
  // Taken items never expire. Every read of an item goes through here first.
  function refresh(item, t) {
    if (item && item.status === 'waiting' && t >= item.addedAt + DAY_MS) {
      finish(item, 'expired');
    }
    return item;
  }

  // Callers get copies, so they cannot change stored state.
  function view(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string' || prompt.trim() === '') return refuse('prompt is empty');

      const t = now();
      const busy = activeByTask.get(task);
      if (busy !== undefined) {
        refresh(items.get(busy), t);
        if (activeByTask.has(task)) return refuse('task already has an item waiting or taken');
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
        addedAt: t,
      });
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    // Pausing stops hand-out only. Prompts can still be added, workers can still report,
    // and expiry still runs.
    poll() {
      const t = now();
      const waiting = [];
      for (const item of items.values()) {
        refresh(item, t);
        if (item.status === 'waiting') waiting.push(view(item));
      }
      return paused ? [] : waiting;
    },

    take(id, worker) {
      if (!isName(worker)) return refuse('worker name is empty');
      const item = refresh(find(id), now());
      if (!item) return refuse('no such item');
      if (paused) return refuse('queue is paused');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      item.status = 'taken';
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, details) {
      const { text, outcome, key } = details ?? {};
      if (!isName(worker)) return refuse('worker name is empty');

      const t = now();
      const item = refresh(find(id), t);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== worker) return refuse('item is held by another worker');

      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasKey && item.keys.has(key)) return { ok: true }; // retry: change nothing

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }
      if (!hasText && !hasOutcome) return refuse('report has neither text nor outcome');

      if (hasText) item.messages.push({ text: redact(text), at: t });
      // The first outcome stands. Later reports only add messages.
      if (hasOutcome && item.status === 'taken') finish(item, outcome);
      if (hasKey) item.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = refresh(find(id), now());
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      finish(item, 'cancelled');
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
      const item = refresh(find(id), now());
      return item ? view(item) : null;
    },
  };
}
```