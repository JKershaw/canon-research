```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and records what each worker reports back.

const REDACTED = '[REDACTED]';
const DAY_MS = 24 * 60 * 60 * 1000;

// Prefixed keys. These are redacted only when they do not directly follow
// a letter or digit, so ordinary words such as "task-management" survive.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,                 // GitLab personal access tokens
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g,             // Slack tokens (xapp- is deliberately not matched)
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,  // Stripe secret and restricted keys (pk_ is not matched)
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,                    // OpenAI, Anthropic and other sk- keys
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,                     // npm tokens
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,                   // Google API keys
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}/g,                // AWS access key IDs
];

// An assignment to a credential-like setting. The name must end in one of the
// key words, be followed by an optional quote and a single = or :, and the
// value must be at least 8 characters, ending at whitespace, a quote, a
// backtick, a comma, a semicolon or a parenthesis.
const ASSIGNMENT =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[:=](?![:=>])\s*)(["'`]?)([^\s"'`,;()]{8,})/gi;

function redact(input) {
  let s = input;

  // Private key blocks of every kind. An unterminated block runs to the end.
  s = s.replace(
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|(?![\s\S]))/g,
    REDACTED,
  );

  // GitHub tokens, redacted whole, including the form with an embedded JWT.
  // Redacted anywhere, however short the remainder.
  s = s.replace(/(?:gh[pousr]_|github_pat_)(?:eyJ[\w-]+\.[\w-]+\.[\w-]+|\w*)/g, REDACTED);

  // JSON Web Tokens, redacted anywhere.
  s = s.replace(/eyJ[\w-]+\.[\w-]+(?:\.[\w-]+)?/g, REDACTED);

  // Basic credentials, only in an Authorization header (quotes allowed).
  s = s.replace(
    /(\bAuthorization["']?\s*:\s*["']?Basic\s+)[A-Za-z0-9+\/=]+/gi,
    `$1${REDACTED}`,
  );

  // Bearer tokens of at least 16 characters. The word "Bearer" stays.
  s = s.replace(/(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`);

  // Password in a URL: from the colon after the user name up to the first @.
  s = s.replace(
    /(\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^@\s]+@/g,
    `$1${REDACTED}@`,
  );

  // Assigned credential values.
  s = s.replace(ASSIGNMENT, `$1$2${REDACTED}`);

  // Prefixed keys.
  for (const pattern of PREFIXED_KEYS) {
    s = s.replace(pattern, REDACTED);
  }

  return s;
}

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : () => Date.now();

  const items = new Map(); // id -> internal item record
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Marks waiting items that have reached 24 hours as expired.
  // Called at the start of every method, so expiry is always current.
  function sweep() {
    const t = clock();
    for (const item of items.values()) {
      if (item.status === 'waiting' && t - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
  }

  function snapshot(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function hasActiveItemFor(task) {
    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return true;
      }
    }
    return false;
  }

  const isBlank = (s) => s.trim() === '';

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return refuse('invalid task');
    if (typeof prompt !== 'string') return refuse('invalid prompt');
    if (isBlank(prompt)) return refuse('empty prompt');
    if (hasActiveItemFor(task)) return refuse('task already queued');

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: clock(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === 'waiting') waiting.push(snapshot(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string') return refuse('invalid worker');
    if (isBlank(worker)) return refuse('empty worker');

    const item = items.get(id);
    if (!item) return refuse('not found');
    if (paused) return refuse('paused');
    if (item.status !== 'waiting') return refuse(`not waiting: ${item.status}`);

    item.status = 'taken';
    item.worker = worker;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, opts) {
    sweep();
    const { text, outcome, key } = opts ?? {};

    if (typeof worker !== 'string') return refuse('invalid worker');
    if (isBlank(worker)) return refuse('empty worker');

    const item = items.get(id);
    if (!item) return refuse('not found');

    // Only the worker that took the item may report on it.
    if (item.worker === null || item.worker !== worker) {
      return refuse('not the worker that took this item');
    }

    const hasOutcome = outcome === 'done' || outcome === 'failed';
    if (outcome !== undefined && outcome !== null && !hasOutcome) {
      return refuse('invalid outcome');
    }
    if (text !== undefined && text !== null && typeof text !== 'string') {
      return refuse('invalid text');
    }
    if (key !== undefined && key !== null && typeof key !== 'string') {
      return refuse('invalid key');
    }

    const hasKey = typeof key === 'string';
    const hasText = typeof text === 'string';

    // A retry with an already recorded key changes nothing.
    if (hasKey && item.keys.has(key)) return { ok: true };

    if (!hasText && !hasOutcome) return refuse('nothing to report');

    if (hasText) {
      item.messages.push({ text: redact(text), at: clock() });
    }
    // The first outcome stands; later outcomes only add messages.
    if (hasOutcome && item.status === 'taken') {
      item.status = outcome;
    }
    if (hasKey) {
      item.keys.add(key);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse('not found');
    if (item.status !== 'waiting') return refuse(`not waiting: ${item.status}`);

    item.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep();
    const item = items.get(id);
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```