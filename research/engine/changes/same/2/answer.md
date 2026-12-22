```javascript
import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential rules, applied in order. Context-bearing rules (Bearer, Basic,
// URL passwords, assignments) run before bare service-key rules so that the
// scheme, user name or setting name stays readable around the secret.
const RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],
  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],
  // Bearer values of 16+ characters; trailing '=' is replaced but not counted.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/g, '$1[REDACTED]'],
  // Basic authorization values.
  [/(Authorization:[ \t]*Basic[ \t]+)\S+/g, '$1[REDACTED]'],
  // Passwords inside URLs (scheme://user:password@host).
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g, '$1[REDACTED]'],
  // Values of 8+ characters assigned to names ending in a secret-like word.
  [/([A-Za-z0-9_.-]*?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s"',;&]{8,}/gi, '$1[REDACTED]'],
  // Service keys. ghp_ is always replaced; the others are not replaced when
  // they directly follow a letter or digit.
  [/ghp_[A-Za-z0-9_-]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_)[A-Za-z0-9_-]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // AWS access key IDs: exactly 16 characters, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
];

function redact(text) {
  let out = text;
  for (const [re, replacement] of RULES) {
    out = out.replace(re, replacement);
  }
  return out;
}

const isBlank = (s) => s.trim() === '';
const has = (v) => v !== null && v !== undefined;

export function createQueue({ now = Date.now } = {}) {
  // id -> internal record. Records are never handed out directly.
  const items = new Map();
  let seq = 0;
  let paused = false;

  // Expire items that have been waiting for 24 hours. Run before every
  // operation so that results always reflect the current time.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  }

  // Public snapshot of an item, so callers cannot mutate internal state.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function find(id) {
    return typeof id === 'string' ? items.get(id) : undefined;
  }

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') {
      return { ok: false, reason: 'task must be a string' };
    }
    if (typeof prompt !== 'string' || isBlank(prompt)) {
      return { ok: false, reason: 'prompt is empty' };
    }
    for (const r of items.values()) {
      if (r.task === task && (r.status === 'waiting' || r.status === 'taken')) {
        return { ok: false, reason: 'task already has an open item' };
      }
    }
    let id;
    do {
      id = randomUUID();
    } while (items.has(id));

    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      seq: ++seq,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((r) => r.status === 'waiting')
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string' || isBlank(worker)) {
      return { ok: false, reason: 'worker name is empty' };
    }
    const r = find(id);
    if (!r) return { ok: false, reason: 'no such item' };
    if (paused) return { ok: false, reason: 'queue is paused' };
    if (r.status !== 'waiting') return { ok: false, reason: `item is ${r.status}` };

    r.status = 'taken';
    r.worker = worker;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, opts) {
    sweep();
    const r = find(id);
    if (!r) return { ok: false, reason: 'no such item' };
    if (opts !== undefined && opts !== null && typeof opts !== 'object') {
      return { ok: false, reason: 'report must be an object' };
    }
    const { text = null, key = null, outcome = null } = opts ?? {};

    if (r.worker === null) return { ok: false, reason: 'item has not been taken' };
    if (worker !== r.worker) {
      return { ok: false, reason: 'not the worker who took this item' };
    }
    if (has(text) && typeof text !== 'string') {
      return { ok: false, reason: 'text must be a string' };
    }
    if (has(key) && typeof key !== 'string') {
      return { ok: false, reason: 'key must be a string' };
    }
    if (has(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return { ok: false, reason: 'outcome must be done or failed' };
    }
    // A repeated key is a no-op, even if its contents differ.
    if (has(key) && r.keys.has(key)) return { ok: true };
    if (!has(text) && !has(outcome)) {
      return { ok: false, reason: 'report needs text or an outcome' };
    }

    const at = now();
    if (has(text)) {
      r.messages.push({ text: redact(text), at });
    }
    // The first outcome stands; later ones are ignored.
    if (has(outcome) && r.status === 'taken') {
      r.status = outcome;
    }
    if (has(key)) r.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = find(id);
    if (!r) return { ok: false, reason: 'no such item' };
    if (r.status !== 'waiting') return { ok: false, reason: `item is ${r.status}` };
    r.status = 'cancelled';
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
    const r = find(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```