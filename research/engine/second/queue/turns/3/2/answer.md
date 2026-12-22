```javascript
const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Assigned secrets: a name ending in a secret-like word, then = or :, then the value.
// Quoted values keep their quotes. Values shorter than 8 characters are left alone.
const ASSIGNMENT = /([A-Za-z0-9_.\-]*(?:password|passwd|secret|token|api[_\-]?key|access[_\-]?key|private[_\-]?key|secret[_\-]?key)["']?[ \t]*[=:][ \t]*)(?:(["'])(.*?)\2|([^\s"'`,;&]+))/gi;

function assignmentReplacer(match, prefix, quote, quoted, bare) {
  if (quote !== undefined) {
    return quoted.length >= 8 ? `${prefix}${quote}${REDACTED}${quote}` : match;
  }
  return bare.length >= 8 ? `${prefix}${REDACTED}` : match;
}

// Applied in order. Each entry is [pattern, replacement].
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. ghp_ is always replaced; the others must not follow a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix, within a run of exactly 20.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values of 16 or more characters. Only the value is replaced.
  [/(\bBearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`],

  // Authorization: Basic values. Only the value is replaced.
  [/(Authorization:[ \t]*Basic[ \t]+)[^\s"'`]+/gi, `$1${REDACTED}`],

  // Passwords inside URLs. The scheme, user name and @ stay readable.
  [/([A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/g, `$1${REDACTED}`],

  // Assigned secrets.
  [ASSIGNMENT, assignmentReplacer],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now } = {}) {
  const clock = typeof now === 'function' ? now : Date.now;

  // id -> internal record. Map keeps insertion order, and ids only increase.
  const items = new Map();
  let nextId = 1;
  let paused = false;

  // Expire any waiting item that has been waiting for 24 hours. Runs on every
  // method call, and applies even while paused.
  function sweep() {
    const t = clock();
    for (const it of items.values()) {
      if (it.status === 'waiting' && t - it.addedAt >= DAY_MS) {
        it.status = 'expired';
      }
    }
  }

  // Public snapshot of an item. Copies, so callers cannot change internal state.
  function view(it) {
    return {
      id: it.id,
      task: it.task,
      prompt: it.prompt,
      status: it.status,
      worker: it.worker,
      messages: it.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return fail('task must be a string');
    if (typeof prompt !== 'string' || prompt.trim() === '') return fail('prompt is empty');

    for (const it of items.values()) {
      if (it.task === task && (it.status === 'waiting' || it.status === 'taken')) {
        return fail('task already has an active item');
      }
    }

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
    return [...items.values()]
      .filter((it) => it.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.id - b.id)
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (paused) return fail('queue is paused');
    if (typeof worker !== 'string' || worker.trim() === '') return fail('worker name is empty');
    const it = items.get(id);
    if (!it) return fail('not found');
    if (it.status !== 'waiting') return fail('item is not waiting');
    it.status = 'taken';
    it.worker = worker;
    return { ok: true, item: view(it) };
  }

  function report(id, worker, opts) {
    sweep();
    const { text = null, outcome = null, key = null } = opts ?? {};

    const it = items.get(id);
    if (!it) return fail('not found');
    if (it.worker === null || worker !== it.worker) {
      return fail('only the worker who took this item can report on it');
    }
    if (text !== null && typeof text !== 'string') return fail('text must be a string');
    if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be "done" or "failed"');
    }
    if (key !== null && typeof key !== 'string') return fail('key must be a string');
    if (text === null && outcome === null) return fail('report needs text or an outcome');

    // A repeated key is accepted as a no-op.
    if (key !== null && it.keys.has(key)) return { ok: true };

    if (text !== null) {
      it.messages.push({ text: redact(text), at: clock() });
    }
    // The first outcome stands. Later outcomes are ignored once the item is no longer taken.
    if (outcome !== null && it.status === 'taken') {
      it.status = outcome;
    }
    if (key !== null) it.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const it = items.get(id);
    if (!it) return fail('not found');
    if (it.status !== 'waiting') return fail('only waiting items can be cancelled');
    it.status = 'cancelled';
    return { ok: true };
  }

  function pause() {
    sweep();
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep();
    const it = items.get(id);
    return it ? view(it) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```