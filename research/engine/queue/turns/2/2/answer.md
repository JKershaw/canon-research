```javascript
// work-queue.js
import { randomUUID } from 'node:crypto';

// Choices made where the spec leaves room:
// - A waiting item expires once it is 24 hours old (elapsed >= 24h). Taken items never expire.
// - Expiry is checked lazily at the start of every call, so no timers are needed.
// - An empty or whitespace-only task is refused, because task is the key for the one-at-a-time rule.
// - poll() returns waiting items oldest first, and an empty array while paused.
// - pause() holds hand-out only: take() is refused and poll() is empty. add(), report() and cancel()
//   keep working so in-flight work can finish.
// - Only the worker holding an item can report on it, and only after it was taken.
// - A key is recorded only when its report is accepted, so refused reports can be retried.
// - Every object returned is a fresh copy, so callers cannot change queue state by mutating results.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Applied in order. Each entry is [pattern, replacement].
const CREDENTIAL_PATTERNS = [
  // PEM private keys. An unterminated block is redacted through the end of the text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // Password inside a URL: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+@/gi, `$1${REDACTED}@`],

  // Bearer headers: keep the scheme word, redact the token
  [/\b(Bearer)\s+[A-Za-z0-9._~+\/=-]+/gi, `$1 ${REDACTED}`],

  // Well-known key and token formats
  [/\bsk-(?:ant-)?[A-Za-z0-9_-]{12,}/g, REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})/g, REDACTED],
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, REDACTED],

  // Assignments such as password=..., "token": "...", api_key: ...
  // The name and separator are kept; the value is redacted.
  [
    /((?<![A-Za-z0-9])(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"'&,;]+)/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const nonBlank = (value) => typeof value === 'string' && value.trim() !== '';
const refuse = (reason) => ({ ok: false, reason });

// Public copy of an internal record. Internal bookkeeping fields are not exposed.
const view = (rec) => ({
  id: rec.id,
  task: rec.task,
  prompt: rec.prompt,
  status: rec.status,
  worker: rec.worker,
  messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
});

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, for every item ever added (never removed)
  const live = new Map(); // task -> record, only while the item is waiting or taken
  let paused = false;

  // Moves a record out of its live status and drops it from the per-task index.
  const settle = (rec, status) => {
    rec.status = status;
    if (live.get(rec.task) === rec) live.delete(rec.task);
  };

  // Expires waiting items that have gone 24 hours without being taken.
  const sweep = (t) => {
    for (const rec of [...live.values()]) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        settle(rec, 'expired');
      }
    }
  };

  return {
    add(input) {
      const t = now();
      sweep(t);

      const { task, prompt } = input ?? {};
      if (!nonBlank(task)) return refuse('task required');
      if (!nonBlank(prompt)) return refuse('prompt required');

      const current = live.get(task);
      if (current) return refuse(`task already ${current.status}`);

      const rec = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      };
      records.set(rec.id, rec);
      live.set(task, rec);
      return { ok: true, id: rec.id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...live.values()].filter((rec) => rec.status === 'waiting').map(view);
    },

    take(id, worker) {
      sweep(now());

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (!nonBlank(worker)) return refuse('worker required');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);
      if (paused) return refuse('paused');

      rec.status = 'taken';
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (!nonBlank(worker)) return refuse('worker required');
      if (rec.worker === null) return refuse('item was never taken');
      if (worker !== rec.worker) return refuse('not the worker holding this item');

      const { text, outcome, key } = opts ?? {};

      if (key !== undefined && key !== null) {
        if (!nonBlank(key)) return refuse('key must be a non-empty string');
        // A retry of a report already recorded on this item changes nothing.
        if (rec.keys.has(key)) return { ok: true };
      }

      if (text !== undefined && text !== null && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome !== undefined && outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be done or failed');
      }

      const hasText = nonBlank(text);
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (!hasText && !hasOutcome) return refuse('report needs text or outcome');

      if (key !== undefined && key !== null) rec.keys.add(key);
      if (hasText) rec.messages.push({ text: redact(text), at: t });
      // The first outcome stands: only a taken item takes its status from a report.
      if (hasOutcome && rec.status === 'taken') settle(rec, outcome);

      return { ok: true };
    },

    cancel(id) {
      sweep(now());

      const rec = records.get(id);
      if (!rec) return refuse('not found');
      if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

      settle(rec, 'cancelled');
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
      return rec ? view(rec) : null;
    },
  };
}
```