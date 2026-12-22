```javascript
/**
 * In-memory work queue for prompts handed to coding agents.
 *
 * Choices where the definition left room:
 * - Ids are positive integers, unique within a queue.
 * - An item that has not been taken reports `worker: null`.
 * - poll() lists waiting items oldest first.
 * - pause() stops poll() from listing anything and stops take() from handing
 *   anything out. add(), report(), cancel() and get() keep working, and waiting
 *   items still age toward expiry while paused.
 * - Methods return copies, so callers cannot alter stored state.
 * - Redaction runs in a fixed order: whole private key blocks first, then
 *   token formats, then auth headers, URL passwords and assigned values.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Private key blocks of any kind (RSA, EC, DSA, OpenSSH, PKCS#8, encrypted,
// PGP "PRIVATE KEY BLOCK"). Redacted through the END line, or to the end of
// the text when there is no END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/gi;

// Setting names ending in password, passwd, secret, token, API key, access key,
// private key or secret key, in any case and with any prefix. The value is the
// quoted string or the bare run after the operator.
const ASSIGNED_SECRET =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[:=]\s*)(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"',;&]+))/gi;

function redactAssignedSecret(match, prefix, dq, sq, bare) {
  const value = dq ?? sq ?? bare;
  if (value.length < 8) return match; // short values are ordinary wording
  const quote = dq !== undefined ? '"' : sq !== undefined ? "'" : '';
  return `${prefix}${quote}${REDACTED}${quote}`;
}

const RULES = [
  // Private key blocks first, so nothing inside them survives.
  [PRIVATE_KEY_BLOCK, REDACTED],

  // GitHub classic and fine-grained tokens, redacted whole however short.
  // Dots are allowed only between segments, so a JWT embedded after the
  // prefix is consumed without taking a trailing sentence full stop.
  [/(?:gh[pousr]_|github_pat_)[0-9A-Za-z_-]+(?:\.[0-9A-Za-z_-]+)*/g, REDACTED],

  // GitLab personal, pipeline, runner, deploy and related tokens.
  [/(?<![0-9A-Za-z])gl(?:pat|ptt|rt|dt|cbt|imt|ffct|soat|agent|hft|oas)-[0-9A-Za-z_-]+/g, REDACTED],

  // npm access tokens.
  [/(?<![0-9A-Za-z])npm_[0-9A-Za-z]{16,}/g, REDACTED],

  // Slack tokens.
  [/(?<![0-9A-Za-z])xox[abposre]-[0-9A-Za-z-]+/g, REDACTED],

  // OpenAI and Anthropic keys (sk-, sk-proj-, sk-ant-...).
  [/(?<![0-9A-Za-z])sk-[0-9A-Za-z_-]{16,}/g, REDACTED],

  // Stripe secret, restricted and publishable keys.
  [/(?<![0-9A-Za-z])[spr]k_(?:live|test)_[0-9A-Za-z]{8,}/g, REDACTED],

  // AWS access key IDs.
  [/(?<![0-9A-Za-z])(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/g, REDACTED],

  // Google API keys, OAuth access tokens and OAuth client secrets.
  [/(?<![0-9A-Za-z])AIza[0-9A-Za-z_-]{30,}/g, REDACTED],
  [/(?<![0-9A-Za-z])ya29\.[0-9A-Za-z_-]+/g, REDACTED],
  [/(?<![0-9A-Za-z])GOCSPX-[0-9A-Za-z_-]+/g, REDACTED],

  // JSON Web Tokens: header.payload.signature, each starting base64url JSON.
  [/(?<![0-9A-Za-z_-])eyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]*/g, REDACTED],

  // Authorization: Basic <credentials>, in any length. Keep the scheme word.
  [/((?:proxy-)?authorization["']?\s*[:=]\s*["']?basic\s+)[^\s"',;]+/gi, `$1${REDACTED}`],

  // Bare Bearer or Basic tokens, only from 16 characters. Keep the scheme word.
  [/\b((?:bearer|basic)\s+)[0-9A-Za-z\-._~+/]{16,}=*/gi, `$1${REDACTED}`],

  // Password in a URL: scheme://user:PASSWORD@host. Keep user and host.
  [/([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/gi, `$1${REDACTED}`],

  // Assigned secrets, e.g. DB_PASSWORD=..., "apiKey": "...", AWS_SECRET_ACCESS_KEY=...
  [ASSIGNED_SECRET, redactAssignedSecret],
];

function redact(text) {
  return RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const isText = (v) => typeof v === 'string';
const isAbsent = (v) => v === undefined || v === null;
const refuse = (reason) => ({ ok: false, reason });

// Returns an error message for a prompt or worker name, or null when it is usable.
function nameError(value, what) {
  if (!isText(value)) return `${what} must be a string`;
  if (value.trim() === '') return `empty ${what}`;
  return null;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();        // id -> record; records are never removed
  const waiting = new Set();      // ids of waiting items, in add order
  const activeByTask = new Map(); // task -> id, while the item is waiting or taken
  let nextId = 1;
  let paused = false;

  // Expire waiting items that have reached 24 hours. Taken items never expire.
  function sweep(t) {
    for (const id of waiting) {
      const rec = items.get(id);
      if (t - rec.addedAt >= DAY_MS) {
        rec.status = 'expired';
        waiting.delete(id);
        releaseTask(rec);
      }
    }
  }

  // Every public method starts here: read the clock once and apply expiry.
  function tick() {
    const t = now();
    sweep(t);
    return t;
  }

  function releaseTask(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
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

  function add(input) {
    const { task, prompt } = input ?? {};
    const t = tick();
    if (!isText(task)) return refuse('task must be a string');
    const promptError = nameError(prompt, 'prompt');
    if (promptError) return refuse(promptError);
    if (activeByTask.has(task)) return refuse('task already queued');

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      keys: new Set(),
      addedAt: t,
    });
    waiting.add(id);
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    tick();
    if (paused) return [];
    return [...waiting].map((id) => view(items.get(id)));
  }

  function take(id, worker) {
    const t = tick();
    const workerError = nameError(worker, 'worker');
    if (workerError) return refuse(workerError);

    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (paused) return refuse('paused');
    if (rec.status === 'expired') return refuse('expired');
    if (rec.status !== 'waiting') {
      return refuse(rec.worker !== null ? 'already taken' : 'not waiting');
    }

    rec.status = 'taken';
    rec.worker = worker;
    rec.takenAt = t;
    waiting.delete(id); // still held in activeByTask until an outcome arrives
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    const t = tick();
    const { text, outcome, key } = options ?? {};

    const workerError = nameError(worker, 'worker');
    if (workerError) return refuse(workerError);
    if (!isAbsent(text) && !isText(text)) return refuse('text must be a string');
    if (!isAbsent(outcome) && outcome !== 'done' && outcome !== 'failed') {
      return refuse('invalid outcome');
    }
    if (!isAbsent(key) && !isText(key)) return refuse('key must be a string');

    const hasText = isText(text);
    const hasOutcome = !isAbsent(outcome);
    if (!hasText && !hasOutcome) return refuse('nothing to report');

    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.worker === null) return refuse('not taken');
    if (rec.worker !== worker) return refuse('taken by another worker');

    const hasKey = isText(key);
    if (hasKey && rec.keys.has(key)) return { ok: true }; // retry: change nothing
    if (hasKey) rec.keys.add(key);

    if (hasText) rec.messages.push({ text: redact(text), at: t });

    // The first outcome stands; later ones are recorded only as messages.
    if (hasOutcome && rec.status === 'taken') {
      rec.status = outcome;
      releaseTask(rec);
    }
    return { ok: true };
  }

  function cancel(id) {
    tick();
    const rec = items.get(id);
    if (!rec) return refuse('unknown item');
    if (rec.status !== 'waiting') return refuse('not waiting');

    rec.status = 'cancelled';
    waiting.delete(id);
    releaseTask(rec);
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
    tick();
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```