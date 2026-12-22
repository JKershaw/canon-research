```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential patterns, applied in order to report text only.
// Whole-match rules replace the entire match. Value-only rules keep the
// scheme, user name or setting name and replace just the secret.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;

const REDACTION_RULES = [
  // Whole-match rules.
  [PRIVATE_KEY_BLOCK, () => REDACTED],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, () => REDACTED],

  // Service keys and tokens. ghp_ is always replaced; the others must not
  // follow a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, () => REDACTED],

  // AWS access key IDs: the whole letter/digit run must be exactly 20 long.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, () => REDACTED],

  // Value-only rules.
  [
    /(\bauthorization:[ \t]*basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi,
    (_, head) => head + REDACTED,
  ],
  [
    /\b(bearer[ \t]+)([^\s"'`,;()]+)/gi,
    (match, head, value) =>
      value.replace(/=+$/, '').length >= 16 ? head + REDACTED : match,
  ],
  [
    /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/g,
    (_, head) => head + REDACTED,
  ],
  [
    /([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key))(["']?)([ \t]*[=:][ \t]*)(["`']?)([^\s"'`,;()]+)/gi,
    (match, name, q1, sep, q2, value) =>
      value.length >= 8 ? `${name}${q1}${sep}${q2}${REDACTED}` : match,
  ],
];

function redact(text) {
  return REDACTION_RULES.reduce((out, [re, replacer]) => out.replace(re, replacer), text);
}

const isPresent = (v) => v !== null && v !== undefined;
const isBlank = (s) => s.trim() === '';

export function createQueue({ now }) {
  if (typeof now !== 'function') {
    throw new TypeError('now must be a function returning milliseconds');
  }

  // id -> internal record. Only the public fields are ever returned.
  const items = new Map();
  let seq = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Every method first reads the clock and expires overdue waiting items,
  // including while paused. Returns the time read for use in the method.
  function tick() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === 'waiting' && t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
      }
    }
    return t;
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

  function hasActiveTask(task) {
    for (const rec of items.values()) {
      if (rec.task === task && (rec.status === 'waiting' || rec.status === 'taken')) {
        return true;
      }
    }
    return false;
  }

  function add(input) {
    const t = tick();
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string') return refuse('prompt must be a string');
    if (isBlank(prompt)) return refuse('prompt is empty');
    if (hasActiveTask(task)) return refuse('task already has an active item');

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: t,
      seq: seq++,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    tick();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    tick();
    if (paused) return refuse('queue is paused');
    if (typeof worker !== 'string' || isBlank(worker)) {
      return refuse('worker name is required');
    }
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse('item is not waiting');

    rec.status = 'taken';
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, input) {
    const t = tick();
    const { text = null, outcome = null, key = null } = input ?? {};
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.worker === null) return refuse('item has not been taken');
    if (worker !== rec.worker) return refuse('only the worker that took the item can report');

    const hasText = isPresent(text);
    const hasOutcome = isPresent(outcome);
    const hasKey = isPresent(key);

    if (hasText && typeof text !== 'string') return refuse('text must be a string');
    if (hasKey && typeof key !== 'string') return refuse('key must be a string');
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be "done" or "failed"');
    }

    // A repeated key is a successful no-op, even with no content.
    if (hasKey && rec.keys.has(key)) return { ok: true };

    if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

    if (hasKey) rec.keys.add(key);
    if (hasText) rec.messages.push({ text: redact(text), at: t });
    // The first outcome stands; later ones are recorded as ignored.
    if (hasOutcome && rec.status === 'taken') rec.status = outcome;

    return { ok: true };
  }

  function cancel(id) {
    tick();
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse('only a waiting item can be cancelled');
    rec.status = 'cancelled';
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
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```