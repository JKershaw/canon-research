```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Private keys and JWTs go first so that their contents
// are not partly matched by the later rules.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  {
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    to: REDACTED,
  },
  // JSON Web Tokens: eyJ + 8 or more chars, then two more dot-separated parts.
  {
    re: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
    to: REDACTED,
  },
  // Service keys and tokens. ghp_ is always replaced; the rest are left
  // alone when they come straight after a letter or digit.
  { re: /ghp_[A-Za-z0-9_]+/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, to: REDACTED },
  { re: /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, to: REDACTED },
  // AWS access key IDs: the run of letters and digits must be exactly 20 long.
  { re: /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, to: REDACTED },
  // Bearer values of 16+ characters; trailing "=" is replaced but not counted.
  { re: /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, to: `$1${REDACTED}` },
  // Basic authorization values; the scheme stays readable.
  { re: /(Authorization:\s*Basic\s+)[^\s"'<>]+/gi, to: `$1${REDACTED}` },
  // Passwords inside URLs; scheme and user name stay readable.
  { re: /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g, to: `$1${REDACTED}` },
  // Values of 8+ characters assigned with = or : to a secret-like name.
  {
    re: /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi,
    to: `$1${REDACTED}`,
  },
];

function redact(text) {
  let out = text;
  for (const { re, to } of REDACTIONS) out = out.replace(re, to);
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const isText = (v) => typeof v === 'string';
const isBlank = (v) => v.trim() === '';

export function createQueue({ now }) {
  const items = new Map();          // id -> record
  const activeByTask = new Map();   // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  // Leaves the active-task index once an item is no longer waiting or taken.
  function release(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expires waiting items older than 24 hours. Runs before every operation,
  // and regardless of pause state.
  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        release(rec);
      }
    }
  }

  // Returns a copy so callers cannot alter internal state.
  function view(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    const t = now();
    sweep(t);
    if (!isText(task)) return refuse('invalid task');
    if (!isText(prompt)) return refuse('invalid prompt');
    if (isBlank(prompt)) return refuse('empty prompt');
    if (activeByTask.has(task)) return refuse('task already queued');

    const rec = {
      id: randomUUID(),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      seq: ++seq,
      keys: new Set(),
    };
    items.set(rec.id, rec);
    activeByTask.set(task, rec.id);
    return { ok: true, id: rec.id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => b.addedAt - a.addedAt || b.seq - a.seq)
      .map(view);
  }

  function take(id, worker) {
    sweep(now());
    if (!isText(worker) || isBlank(worker)) return refuse('invalid worker');
    if (paused) return refuse('paused');
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    if (rec.status !== 'waiting') return refuse('not waiting');

    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    const { text = null, outcome = null, key = null } = options ?? {};
    const t = now();
    sweep(t);

    const rec = items.get(id);
    if (!rec) return refuse('not found');
    if (!isText(worker)) return refuse('invalid worker');
    if (rec.worker === null) return refuse('not taken');
    if (rec.worker !== worker) return refuse('not the worker');

    // The outcome is checked even for duplicate keys.
    if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (text != null && !isText(text)) return refuse('invalid text');
    if (key != null && !isText(key)) return refuse('invalid key');

    // A repeated key succeeds without changing anything.
    if (key != null && rec.keys.has(key)) return { ok: true };

    if (text == null && outcome == null) return refuse('nothing to report');

    if (text != null) rec.messages.push({ text: redact(text), at: t });

    // The first outcome stands; later ones are ignored.
    if (outcome != null && rec.status === 'taken') {
      rec.status = outcome;
      release(rec);
    }

    if (key != null) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse('not found');
    if (rec.status !== 'waiting') return refuse('not waiting');

    rec.status = 'cancelled';
    release(rec);
    return { ok: true };
  }

  function pause() {
    sweep(now());
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep(now());
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```