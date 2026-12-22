```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order to report text before it is stored.
const REDACTION_RULES = [
  // Private key blocks. A block cut off before its end runs to the end of the text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Values after "Authorization: Basic". Only the value is replaced.
  [/(authorization:[ \t]*basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi, `$1${REDACTED}`],

  // Values of 16+ characters after "Bearer". Trailing "=" signs are replaced too but not counted.
  [/(\bbearer\s+)[^\s"'`,;()=]{16,}=*/gi, `$1${REDACTED}`],

  // Service keys and tokens. Only ghp_ is replaced when it follows a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: the whole letter/digit run must be exactly prefix + 16 characters.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Passwords inside URLs. The user name, scheme and "@" stay readable.
  [/([a-z][a-z0-9+.\-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/gi, `$1${REDACTED}`],

  // Assigned secrets. Keeps any quote after the name or before the value and replaces only the value.
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*["'`]?)[^\s"'`,;()]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTION_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();
  let paused = false;
  let sequence = 0;

  const refuse = (reason) => ({ ok: false, reason });
  const isText = (value) => typeof value === 'string';
  const isBlank = (value) => !isText(value) || value.trim() === '';

  // Public view of an item. Callers never receive internal state.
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

  // Runs before every operation. Expires waiting items, even while paused.
  function tick() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'waiting' && time - item.addedAt >= DAY_MS) {
        item.status = 'expired';
      }
    }
    return time;
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    const time = tick();

    if (!isText(task)) return refuse('invalid task');
    if (isBlank(prompt)) return refuse('empty prompt');

    for (const item of items.values()) {
      if (item.task === task && (item.status === 'waiting' || item.status === 'taken')) {
        return refuse('task already queued');
      }
    }

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: time,
      sequence: sequence++,
      reportKeys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    tick();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.sequence - b.sequence)
      .map(snapshot);
  }

  function take(id, worker) {
    const time = tick();

    if (isBlank(worker)) return refuse('invalid worker');
    if (paused) return refuse('paused');

    const item = items.get(id);
    if (!item) return refuse('not found');
    if (item.status !== 'waiting') return refuse('not waiting');

    item.status = 'taken';
    item.worker = worker;
    item.takenAt = time;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, options) {
    const time = tick();
    const { text = null, outcome = null, key = null } = options ?? {};

    const item = items.get(id);
    if (!item) return refuse('not found');
    if (item.worker === null) return refuse('not taken');
    if (worker !== item.worker) return refuse('not the worker');

    if (text !== null && !isText(text)) return refuse('invalid text');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (key !== null && !isText(key)) return refuse('invalid key');

    // A repeated key changes nothing and is not an error.
    if (key !== null && item.reportKeys.has(key)) return { ok: true };

    if (text === null && outcome === null) return refuse('empty report');

    if (text !== null) {
      item.messages.push({ text: redact(text), at: time });
    }
    // The first outcome stands. Later outcomes are ignored without being refused.
    if (outcome !== null && item.status === 'taken') {
      item.status = outcome;
    }
    if (key !== null) {
      item.reportKeys.add(key);
    }
    return { ok: true };
  }

  function cancel(id) {
    tick();
    const item = items.get(id);
    if (!item) return refuse('not found');
    if (item.status !== 'waiting') return refuse('not waiting');

    item.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    tick();
    paused = true;
    return { ok: true };
  }

  function resume() {
    tick();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    tick();
    const item = items.get(id);
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```