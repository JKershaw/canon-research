```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// Applied in order: whole blocks first, then provider tokens, then header and URL
// credentials, then assigned values last so they see already-redacted text.
const REDACTIONS = [
  // Private key blocks of any kind (PEM, OpenSSH, PGP). With no END line, run to end of text.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi, REDACTED],

  // GitHub tokens: any length after the prefix, may embed a JWT (dot-separated),
  // and may directly follow other letters or digits (no boundary required).
  [/gh[pousr]_[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*|github_pat_[A-Za-z0-9_]+/g, REDACTED],

  // GitLab personal access tokens
  [/glpat-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm tokens
  [/npm_[A-Za-z0-9]{36,}/g, REDACTED],

  // Slack tokens
  [/xox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],

  // OpenAI (sk-...) and Anthropic (sk-ant-...) keys
  [/\bsk-(?:ant-|proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe secret and restricted keys (publishable pk_ keys are left alone)
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],

  // Google API keys
  [/AIza[0-9A-Za-z_-]{35}/g, REDACTED],

  // AWS access key IDs (secret keys are caught by the assignment rule)
  [/(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],

  // JSON Web Tokens
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Basic authorization headers, any length
  [/(Authorization:\s*Basic\s+)[A-Za-z0-9+\/=]+/gi, `$1${REDACTED}`],

  // Bearer tokens, from 16 characters
  [/(\bBearer\s+)[A-Za-z0-9._~+\/=-]{16,}/gi, `$1${REDACTED}`],

  // Passwords in URLs: keep scheme, user name and host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/]*:)([^\s@\/]+)(?=@)/gi, `$1${REDACTED}`],
];

// Assigned values, e.g. DB_PASSWORD=..., "api-key": "...", AWS_SECRET_ACCESS_KEY=...
// The setting name must end in one of the credential words; the value ends at
// whitespace, quote, comma, semicolon or parenthesis. Values under 8 chars are kept.
const ASSIGNED = /([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)([^\s"',;()]+)/gi;

function redact(text) {
  let out = text;
  for (const [re, replacement] of REDACTIONS) {
    out = out.replace(re, replacement);
  }
  out = out.replace(ASSIGNED, (match, lead, value) =>
    value.length >= 8 ? lead + REDACTED : match
  );
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isText = (s) => typeof s === 'string' && s.trim() !== '';

  // Public copy of a record, so callers cannot mutate internal state.
  const view = (r) => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map((m) => ({ ...m })),
  });

  // Expire waiting items that have passed their 24-hour window.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === 'waiting' && t - r.addedAt >= DAY_MS) {
        r.status = 'expired';
      }
    }
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== 'string') return fail('task must be a string');
    if (!isText(prompt)) return fail('missing prompt');
    for (const r of items.values()) {
      if (r.task === task && (r.status === 'waiting' || r.status === 'taken')) {
        return fail('task already active');
      }
    }
    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  // Waiting items, oldest first. Nothing is offered while paused.
  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()].filter((r) => r.status === 'waiting').map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return fail('missing worker');
    const r = items.get(id);
    if (!r) return fail('not found');
    if (paused) return fail('paused');
    if (r.status !== 'waiting') return fail('not waiting');
    r.status = 'taken';
    r.worker = worker;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    if (!isText(worker)) return fail('missing worker');
    const r = items.get(id);
    if (!r) return fail('not found');
    if (r.worker === null) return fail('not taken');
    if (r.worker !== worker) return fail('not the worker');

    if (key != null && typeof key !== 'string') return fail('bad key');
    // A retry with a recorded key changes nothing, whatever it carries.
    if (key != null && r.keys.has(key)) return { ok: true };

    if (text != null && typeof text !== 'string') return fail('bad text');
    if (outcome != null && !OUTCOMES.has(outcome)) return fail('bad outcome');

    const hasText = text != null;
    const hasOutcome = outcome != null;
    if (!hasText && !hasOutcome) return fail('nothing to report');

    if (hasText) {
      r.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands; later outcomes only add messages.
    if (hasOutcome && r.status === 'taken') {
      r.status = outcome;
    }
    if (key != null) r.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = items.get(id);
    if (!r) return fail('not found');
    if (r.status !== 'waiting') return fail('not waiting');
    r.status = 'cancelled';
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
    const r = items.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```