```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns, applied in the order listed by redact().
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
const SERVICE_TOKENS = [
  // ghp_ is replaced even when it follows a letter or digit.
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk_live_|sk_test_|rk_live_|rk_test_)[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;
const BEARER = /\bBearer(\s+)([A-Za-z0-9._~+\/-]+)(=*)/g;
const BASIC_AUTH = /(Authorization:\s+Basic\s+)[^\s"',;]+/g;
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s\/@]+@/g;
const ASSIGNMENT =
  /((?:[A-Za-z0-9_.\-])*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)([^\s"'\[\],;&]{8,})/gi;

function redact(text) {
  let t = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  t = t.replace(JWT, REDACTED);
  for (const re of SERVICE_TOKENS) t = t.replace(re, REDACTED);
  t = t.replace(AWS_KEY, REDACTED);

  t = t.replace(BEARER, (match, space, value) => {
    const trailingDots = value.match(/\.+$/)?.[0] ?? '';
    const core = value.slice(0, value.length - trailingDots.length);
    if (core.length < 16) return match;
    return `Bearer${space}${REDACTED}${trailingDots}`;
  });

  t = t.replace(BASIC_AUTH, `$1${REDACTED}`);
  t = t.replace(URL_PASSWORD, `$1${REDACTED}@`);
  t = t.replace(ASSIGNMENT, `$1${REDACTED}`);
  return t;
}

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record
  const activeTasks = new Map(); // task -> id of its waiting or taken item
  let sequence = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isMissing = (value) => value === null || value === undefined;

  function release(rec) {
    if (activeTasks.get(rec.task) === rec.id) activeTasks.delete(rec.task);
  }

  // Applied at the start of every method so expiry holds even while paused.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        release(rec);
      }
    }
  }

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
    sweep();
    if (typeof task !== 'string') return fail('task must be a string');
    if (typeof prompt !== 'string' || prompt.trim() === '') return fail('prompt is empty');
    if (activeTasks.has(task)) return fail('task already has an active item');

    const rec = {
      id: randomUUID(),
      seq: ++sequence,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      reportKeys: new Set(),
    };
    items.set(rec.id, rec);
    activeTasks.set(task, rec.id);
    return { ok: true, id: rec.id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string' || worker.trim() === '') return fail('worker name is empty');
    const rec = items.get(id);
    if (!rec) return fail('unknown item');
    if (paused) return fail('queue is paused');
    if (rec.status !== 'waiting') return fail('item is not waiting');
    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, opts) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail('unknown item');
    if (rec.worker === null || worker !== rec.worker) {
      return fail('only the worker who took the item can report');
    }

    const { text, outcome, key } = opts ?? {};
    if (!isMissing(text) && typeof text !== 'string') return fail('text must be a string');
    if (!isMissing(key) && typeof key !== 'string') return fail('key must be a string');
    if (!isMissing(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return fail('outcome must be "done" or "failed"');
    }
    if (!isMissing(key) && rec.reportKeys.has(key)) return { ok: true };

    const hasText = !isMissing(text);
    const hasOutcome = !isMissing(outcome);
    if (!hasText && !hasOutcome) return fail('report needs text or an outcome');

    if (!isMissing(key)) rec.reportKeys.add(key);
    if (hasText) rec.messages.push({ text: redact(text), at: now() });
    // Only the first outcome counts: once the item is no longer taken, it is ignored.
    if (hasOutcome && rec.status === 'taken') {
      rec.status = outcome;
      release(rec);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = items.get(id);
    if (!rec) return fail('unknown item');
    if (rec.status !== 'waiting') return fail('only a waiting item can be cancelled');
    rec.status = 'cancelled';
    release(rec);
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
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```