```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.
//
// Design choices where the spec left room:
// - Pause stops handing out work (poll returns [], take is refused). Reports,
//   adds, cancels and expiry keep working so nothing is lost while paused.
// - Expiry is applied lazily: every method first marks stale waiting items
//   as expired, so the state a caller sees is always current.
// - Returned items are copies, so callers cannot mutate queue state.
// - Item ids are strings. Worker names are trimmed before use.
// - Reports from a worker are checked against the worker that took the item.
//   Retries are detected by key, and only accepted reports record a key.

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);
const ACTIVE = new Set(['waiting', 'taken']);

// Applied in order. Private key blocks go first so their bodies are removed
// before any other pattern can match inside them.
const REDACTIONS = [
  // PEM private key blocks; an unterminated block runs to the end of the text
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  // Bearer authorization headers (the whole credential is replaced)
  [/\bBearer\s+[A-Za-z0-9._~+\/=-]+/gi, '[REDACTED]'],
  // Passwords in URLs: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+@/gi, '$1[REDACTED]@'],
  // Passwords and secrets in assignments: password=..., "api_key": ...
  [/((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|token)\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1[REDACTED]'],
  // Well-known token formats
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  [/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[REDACTED]'],
];

function redact(text) {
  let out = text;
  for (const [re, replacement] of REDACTIONS) {
    out = out.replace(re, replacement);
  }
  return out;
}

const isText = (s) => typeof s === 'string' && s.trim() !== '';
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = () => Date.now() } = {}) {
  // id -> { item, addedAt, keys: Set of report keys already recorded }
  // Map preserves insertion order, so polling returns items oldest first.
  const records = new Map();
  let seq = 0;
  let paused = false;

  function sweep(t) {
    for (const rec of records.values()) {
      if (rec.item.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.item.status = 'expired';
      }
    }
  }

  function copy(item) {
    return { ...item, messages: item.messages.map((m) => ({ ...m })) };
  }

  function normWorker(worker) {
    return typeof worker === 'string' ? worker.trim() : '';
  }

  return {
    add(args = {}) {
      const t = now();
      sweep(t);
      const { task, prompt } = args ?? {};
      if (!isText(task)) return fail('task required');
      if (!isText(prompt)) return fail('prompt required');
      for (const { item } of records.values()) {
        if (item.task === task && ACTIVE.has(item.status)) {
          return fail('task already queued or in progress');
        }
      }
      const id = `item-${++seq}`;
      records.set(id, {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: t,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...records.values()]
        .filter((rec) => rec.item.status === 'waiting')
        .map((rec) => copy(rec.item));
    },

    take(id, worker) {
      sweep(now());
      if (paused) return fail('paused');
      const w = normWorker(worker);
      if (!w) return fail('worker required');
      const rec = records.get(id);
      if (!rec) return fail('no such item');
      if (rec.item.status !== 'waiting') {
        return fail(rec.item.status === 'expired' ? 'expired' : 'not waiting');
      }
      rec.item.status = 'taken';
      rec.item.worker = w;
      return { ok: true, item: copy(rec.item) };
    },

    report(id, worker, report = {}) {
      const t = now();
      sweep(t);
      const w = normWorker(worker);
      if (!w) return fail('worker required');
      const rec = records.get(id);
      if (!rec) return fail('no such item');
      // Only the worker that took the item may report on it, even after it ends.
      if (rec.item.worker !== w) return fail('not the worker holding this item');

      const { text, outcome, key } = report ?? {};
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasText = text !== undefined && text !== null;
      if (hasOutcome && !OUTCOMES.has(outcome)) return fail('bad outcome');
      if (hasText && typeof text !== 'string') return fail('bad text');
      const textPresent = hasText && isText(text);
      if (!textPresent && !hasOutcome) return fail('nothing to report');
      const hasKey = key !== undefined && key !== null;
      if (hasKey && !isText(key)) return fail('bad key');

      // A key already recorded on this item marks a retry: accept, change nothing.
      if (hasKey && rec.keys.has(key)) return { ok: true };

      if (textPresent) {
        rec.item.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later reports only add messages.
      if (hasOutcome && rec.item.status === 'taken') {
        rec.item.status = outcome;
      }
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = records.get(id);
      if (!rec) return fail('no such item');
      if (rec.item.status !== 'waiting') return fail('not waiting');
      rec.item.status = 'cancelled';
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
      const rec = records.get(id);
      return rec ? copy(rec.item) : null;
    },
  };
}
```