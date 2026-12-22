```javascript
// work-queue.js: an in-memory queue of prompts for coding agents.
//
// Choices where the spec left room:
// - While paused, take() is refused and poll() returns []. add(), report() and
//   cancel() still work, so workers that already hold items can finish them.
//   Pausing does not stop the 24-hour expiry clock.
// - A waiting item expires once more than 24 hours have passed since add().
// - Worker names are trimmed when stored and compared. A name that is empty
//   after trimming is refused.
// - Refusals carry short lowercase reasons. Bad input never throws.
// - get(), poll() and take() return copies, so callers cannot change queue state.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Structural patterns (private key blocks, URL passwords,
// bearer headers, password assignments) run before the bare token formats.
const SECRET_PATTERNS = [
  // PEM private key blocks, including one truncated before its END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],
  // Password in a URL: scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+@/gi, `$1${REDACTED}@`],
  // Bearer authorization headers.
  [/\bBearer\s+[A-Za-z0-9._~+\/-]{8,}=*/gi, REDACTED],
  // Command-line flags: --password hunter2
  [/(?<![\w-])--?(?:password|passwd|token|secret|api[_-]?key)\s+("[^"\n]*"|'[^'\n]*'|[^\s"']+)/gi, (m) => m.replace(/\s+(?:"[^"\n]*"|'[^'\n]*'|[^\s"']+)$/, ` ${REDACTED}`)],
  // Assignments: password=..., "passwd: ...", db_password = ..., api_key: ...
  [/\b([\w-]*(?:password|passwd|api[_-]?key|access[_-]?token|auth[_-]?token|secret|token)\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s"',;&]+)/gi, `$1${REDACTED}`],
  // Known token formats.
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, REDACTED],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue requires a now() function');
  }

  const items = new Map();   // id -> internal record (records are never removed)
  const waiting = new Set(); // ids of waiting items, in the order they were added
  const live = new Map();    // task -> id of its waiting or taken item
  let paused = false;
  let nextId = 1;

  const refuse = (reason) => ({ ok: false, reason });
  const filled = (s) => typeof s === 'string' && s.trim() !== '';
  const isAbsent = (v) => v === undefined || v === null;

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

  // Ends an item's active life and frees its task slot.
  function finish(rec, status) {
    rec.status = status;
    waiting.delete(rec.id);
    if (live.get(rec.task) === rec.id) live.delete(rec.task);
  }

  // Expires waiting items that have gone more than 24 hours without a taker.
  // Taken items are never swept.
  function sweep(t) {
    for (const id of [...waiting]) {
      const rec = items.get(id);
      if (t - rec.addedAt > DAY_MS) finish(rec, 'expired');
    }
  }

  function add(args) {
    const { task, prompt } = args ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (!filled(prompt)) return refuse('prompt must not be empty');

    const t = now();
    sweep(t);
    if (live.has(task)) return refuse('task already has an active item');

    const id = String(nextId++);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Set(),
    });
    waiting.add(id);
    live.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...waiting].map((id) => view(items.get(id)));
  }

  function take(id, worker) {
    if (!filled(worker)) return refuse('worker must not be empty');

    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (paused) return refuse('queue is paused');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

    rec.status = 'taken';
    rec.worker = worker.trim();
    waiting.delete(rec.id);
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, input) {
    const { text, outcome, key } = input ?? {};

    if (!filled(worker)) return refuse('worker must not be empty');
    if (!isAbsent(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be done or failed');
    }
    if (!isAbsent(text) && typeof text !== 'string') return refuse('text must be a string');
    if (!isAbsent(key) && typeof key !== 'string') return refuse('key must be a string');

    const hasText = typeof text === 'string' && text.trim() !== '';
    const hasOutcome = outcome === 'done' || outcome === 'failed';
    if (!hasText && !hasOutcome) return refuse('nothing to report');

    const t = now();
    sweep(t);
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.worker === null) return refuse(`item is ${rec.status}`);
    if (rec.worker !== worker.trim()) return refuse('item is held by another worker');

    // A repeated key is a retry: acknowledge it and change nothing.
    if (!isAbsent(key)) {
      if (rec.keys.has(key)) return { ok: true };
      rec.keys.add(key);
    }

    if (hasText) rec.messages.push({ text: redact(text), at: t });
    // The first outcome stands. Only a taken item can take one.
    if (hasOutcome && rec.status === 'taken') finish(rec, outcome);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
    finish(rec, 'cancelled');
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return {
    add,
    poll,
    take,
    report,
    cancel,
    pause() {
      paused = true;
      return { ok: true };
    },
    resume() {
      paused = false;
      return { ok: true };
    },
    get,
  };
}
```