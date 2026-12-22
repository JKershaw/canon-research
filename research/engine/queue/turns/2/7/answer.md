```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Ordered pairs of [pattern, replacement]. Order matters: private key blocks
// and URL credentials are handled before the looser patterns that could
// otherwise match part of them.
const SECRET_PATTERNS = [
  // PEM private keys, including truncated blocks with no END line
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],
  // Passwords in URLs: scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, `$1${REDACTED}@`],
  // Bearer tokens in headers or free text
  [/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, REDACTED],
  // Credential assignments: password=..., token: "...", api_key = ...
  [
    /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token|client[_-]?secret)\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&,;]+)/gi,
    `$1${REDACTED}`,
  ],
  // Well-known token formats
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, REDACTED],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const fail = (reason) => ({ ok: false, reason });
const isBlank = (v) => typeof v !== 'string' || v.trim() === '';
const copyItem = (item) => ({
  ...item,
  messages: item.messages.map((m) => ({ ...m })),
});

export function createQueue({ now }) {
  // id -> { item, addedAt, keys: Set<string> }
  // Internal bookkeeping (addedAt, report keys) stays out of the item shape.
  const records = new Map();
  let paused = false;

  // Brings time-based state up to date. Every method calls this first so that
  // no caller can observe a waiting item that has already passed its 24 hours.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.item.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.item.status = 'expired';
      }
    }
  }

  function add({ task, prompt } = {}) {
    if (isBlank(task)) return fail('task is empty');
    if (isBlank(prompt)) return fail('prompt is empty');

    const name = task.trim();
    sweep();
    for (const { item } of records.values()) {
      if (item.task === name && (item.status === 'waiting' || item.status === 'taken')) {
        return fail('task already queued');
      }
    }

    const id = randomUUID();
    records.set(id, {
      item: { id, task: name, prompt, status: 'waiting', worker: null, messages: [] },
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const { item } of records.values()) {
      if (item.status === 'waiting') waiting.push(copyItem(item));
    }
    return waiting;
  }

  function take(id, worker) {
    if (isBlank(worker)) return fail('worker is empty');
    sweep();
    if (paused) return fail('paused');

    const rec = records.get(id);
    if (!rec) return fail('unknown item');
    if (rec.item.status !== 'waiting') return fail(`not waiting: ${rec.item.status}`);

    rec.item.status = 'taken';
    rec.item.worker = worker.trim();
    return { ok: true, item: copyItem(rec.item) };
  }

  function report(id, worker, opts) {
    if (isBlank(worker)) return fail('worker is empty');
    const { text, outcome, key } = opts ?? {};

    if (text !== undefined && text !== null && typeof text !== 'string') {
      return fail('text must be a string');
    }
    if (key !== undefined && key !== null && typeof key !== 'string') {
      return fail('key must be a string');
    }
    if (outcome !== undefined && outcome !== null && outcome !== 'done' && outcome !== 'failed') {
      return fail('bad outcome');
    }

    const hasText = typeof text === 'string' && text.trim() !== '';
    const hasOutcome = outcome === 'done' || outcome === 'failed';
    if (!hasText && !hasOutcome) return fail('nothing to report');

    sweep();
    const rec = records.get(id);
    if (!rec) return fail('unknown item');

    // Only the worker that took the item may report, before or after its outcome.
    // A waiting item has no worker, so it is always refused here.
    const name = worker.trim();
    if (rec.item.worker !== name) return fail('not the worker for this item');

    // A repeated key is a retry: acknowledge it and change nothing.
    const k = typeof key === 'string' ? key : null;
    if (k !== null && rec.keys.has(k)) return { ok: true };

    if (hasText) {
      rec.item.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands; later outcomes are recorded nowhere.
    if (hasOutcome && rec.item.status === 'taken') {
      rec.item.status = outcome;
    }
    if (k !== null) rec.keys.add(k);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return fail('unknown item');
    if (rec.item.status !== 'waiting') return fail(`not waiting: ${rec.item.status}`);
    rec.item.status = 'cancelled';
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
    const rec = records.get(id);
    return rec ? copyItem(rec.item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```