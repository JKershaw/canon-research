```javascript
// work-queue.mjs
import { randomUUID } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// Ordered: PEM blocks first so their bodies are removed whole, then
// bearer headers, URL passwords, known token formats, and finally
// labelled assignments. Each replacement keeps the label and drops the secret.
const REDACTIONS = [
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g, '[REDACTED]'],
  [/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/gi, '$1[REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED]'],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED]'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[REDACTED]'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, '[REDACTED]'],
  [
    /((?:password|passwd|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|refresh[_-]?token|token)\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s"',;&]+)/gi,
    (_, label) => label + '[REDACTED]',
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function isBlank(value) {
  return typeof value !== 'string' || value.trim() === '';
}

function cleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name === '' ? null : name;
}

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== 'function') {
    throw new TypeError('createQueue: now must be a function');
  }

  const items = new Map();        // id -> internal record, in add order; never pruned
  const waiting = new Set();      // ids whose status is "waiting", in add order
  const activeByTask = new Map(); // task -> id of its item while waiting or taken
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Ends an item's hold on its task and records its final status.
  function settle(item, status) {
    item.status = status;
    waiting.delete(item.id);
    if (activeByTask.get(item.task) === item.id) {
      activeByTask.delete(item.task);
    }
  }

  // Expires waiting items that were never taken within the TTL.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const id of waiting) {
      const item = items.get(id);
      if (t - item.addedAt >= TTL_MS) {
        settle(item, 'expired');
      }
    }
  }

  // Public snapshot. Callers never get references to internal state.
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
      sweep();
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return refuse('task is required');
      if (isBlank(prompt)) return refuse('prompt is required');

      const name = task.trim();
      if (activeByTask.has(name)) {
        return refuse('task already has an item waiting or taken');
      }

      const id = randomUUID();
      items.set(id, {
        id,
        task: name,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      waiting.add(id);
      activeByTask.set(name, id);
      return { ok: true, id };
    },

    // Waiting items in add order. Empty while paused, so a worker that polls
    // never sees work it cannot take.
    poll() {
      sweep();
      if (paused) return [];
      return [...waiting].map((id) => view(items.get(id)));
    },

    take(id, worker) {
      sweep();
      const name = cleanName(worker);
      if (!name) return refuse('worker name is required');

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      if (paused) return refuse('queue is paused');

      item.status = 'taken';
      item.worker = name;
      waiting.delete(id);
      return { ok: true, item: view(item) };
    },

    report(id, worker, details) {
      sweep();
      const name = cleanName(worker);
      if (!name) return refuse('worker name is required');

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== name) return refuse('item is held by another worker');

      const { text, outcome, key } = details ?? {};
      if (text != null && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome != null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key != null && typeof key !== 'string') {
        return refuse('key must be a string');
      }

      const hasText = typeof text === 'string' && text.trim() !== '';
      const hasOutcome = outcome != null;
      if (!hasText && !hasOutcome) {
        return refuse('report needs text or an outcome');
      }

      // A retry of an accepted report changes nothing.
      if (key != null && item.keys.has(key)) {
        return { ok: true };
      }

      if (key != null) item.keys.add(key);
      if (hasText) {
        item.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands. Later reports from the same worker
      // only add messages.
      if (hasOutcome && item.status === 'taken') {
        settle(item, outcome);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      settle(item, 'cancelled');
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
      sweep();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```

Choices I made where the definition was open:

- **Pause** stops `poll` from returning anything and refuses `take`. Adds, reports and cancels still work, and the 24-hour expiry clock keeps running.
- **Reports** are accepted only from the worker that holds the item. Reports on a waiting item are refused.
- **Blank tasks** are refused, like blank prompts and worker names, because the one-item-per-task rule depends on task identity.
- **Redaction** keeps the label and any username and replaces only the secret value, so `password=[REDACTED]` and `https://bob:[REDACTED]@host`.
- **Keys** are recorded only when a report is accepted. A retry is checked against the same validation as the original.
- **Expiry** happens at exactly 24 hours after `add`.