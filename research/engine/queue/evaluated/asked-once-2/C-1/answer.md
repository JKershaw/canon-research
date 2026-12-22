```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credential redaction. Rules run in order: specific token forms first, so a
// secret is replaced once, and the generic name=value rule runs last.
// Replacements that keep surrounding text use "$1" to preserve the captured prefix.
const REDACTION_RULES = [
  // PEM private key blocks, including blocks cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: base64url segments, header starting with "eyJ" (encoded '{"').
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // GitHub. ghp_ is matched at any length, even directly after other letters or digits.
  [/github_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/gh[pousr]_[A-Za-z0-9]+/g, REDACTED],

  // GitLab personal, deploy, runner, pipeline trigger and similar tokens.
  [/gl(?:pat|dt|rt|ptt|cbt|imt|soat)-[A-Za-z0-9_-]+/g, REDACTED],

  // npm access tokens (fixed 36-character body).
  [/npm_[A-Za-z0-9]{36}/g, REDACTED],

  // Slack tokens.
  [/xox[abposr]-[A-Za-z0-9-]+/g, REDACTED],

  // Anthropic before OpenAI: Anthropic keys also fit the generic OpenAI shape.
  [/sk-ant-[A-Za-z0-9_-]+/g, REDACTED],
  [/sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe secret, restricted, publishable and webhook keys.
  [/(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g, REDACTED],
  [/whsec_[A-Za-z0-9]+/g, REDACTED],

  // AWS access key IDs.
  [/(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/AIza[0-9A-Za-z_-]{35}/g, REDACTED],
  [/ya29\.[0-9A-Za-z_-]+/g, REDACTED],

  // Bearer tokens of 16 or more characters; keeps the "Bearer " text.
  [/\b(bearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`],

  // Basic authorization header values; keeps the header text.
  [/(\bauthorization["']?\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+\/]+=*/gi, `$1${REDACTED}`],

  // Passwords in URLs of the form scheme://user:password@host.
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:@\/]*:)[^\s@\/]+(?=@)/gi, `$1${REDACTED}`],

  // Values of 8+ characters assigned with = or : to credential-like names.
  // Keeps the name, separator and any quotes; the value is replaced.
  [
    /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*)("[^"\r\n]{8,}"|'[^'\r\n]{8,}'|[^\s"',;&@()<>\[\]{}]{8,})/gi,
    (_match, head, value) => {
      const quote = value[0] === '"' || value[0] === "'" ? value[0] : '';
      return head + quote + REDACTED + quote;
    },
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTION_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const records = new Map();      // id -> record, in creation order (oldest first)
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isAbsent = (value) => value === undefined || value === null;

  function release(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expire waiting items that have waited 24 hours or more. Taken items never expire.
  // Runs at the start of every method, so expiry is applied before any decision.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === 'waiting' && t - rec.createdAt >= DAY_MS) {
        rec.status = 'expired';
        release(rec);
      }
    }
  }

  // Public snapshot: copies, so callers cannot mutate queue state.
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

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== 'string') return refuse('task must be a string');
    if (typeof prompt !== 'string') return refuse('prompt must be a string');
    if (prompt.trim() === '') return refuse('prompt is empty');
    if (activeByTask.has(task)) return refuse('task already has an active item');

    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt, // stored as given; prompts are never redacted
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Set(),
      createdAt: now(),
    });
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const rec of records.values()) {
      if (rec.status === 'waiting') waiting.push(view(rec));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (typeof worker !== 'string' || worker.trim() === '') {
      return refuse('worker name is blank');
    }
    if (paused) return refuse('queue is paused');
    const rec = records.get(id);
    if (!rec) return refuse('no such item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

    rec.status = 'taken';
    rec.worker = worker; // kept for good; exact-match comparison in report()
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    sweep();
    const { text, outcome, key } = options ?? {};
    const rec = records.get(id);
    if (!rec) return refuse('no such item');
    if (rec.worker === null || worker !== rec.worker) {
      return refuse('only the worker that took the item can report on it');
    }

    const hasText = !isAbsent(text);
    const hasOutcome = !isAbsent(outcome);
    const hasKey = !isAbsent(key);

    if (hasKey && typeof key !== 'string') return refuse('key must be a string');
    // A key already accepted for this item is a no-op, whatever this report contains.
    if (hasKey && rec.keys.has(key)) return { ok: true };

    if (hasText && typeof text !== 'string') return refuse('text must be a string');
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('outcome must be done or failed');
    }
    if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

    // Accepted: only now is the key used up, so refused reports never consume it.
    if (hasKey) rec.keys.add(key);
    if (hasText) rec.messages.push({ text: redact(text), at: now() });
    // The first outcome stands: only a taken item takes an outcome.
    if (hasOutcome && rec.status === 'taken') {
      rec.status = outcome;
      release(rec);
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse('no such item');
    if (rec.status !== 'waiting') return refuse(`item is ${rec.status}`);

    rec.status = 'cancelled';
    release(rec);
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
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```