```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.

const EXPIRY_MS = 48 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// ---------------------------------------------------------------------------
// Credential redaction
// ---------------------------------------------------------------------------

// Private key blocks, including ones cut off before their END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g;

// JSON Web Tokens: base64url header and payload (header starts "eyJ"), optional signature.
const JWT = /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Recognisable provider keys and tokens. Each whole match is replaced.
const PREFIXED_TOKENS = [
  /\bgh[pousr]_[A-Za-z0-9]{36,}/g, // GitHub classic and app tokens
  /\bgithub_pat_[A-Za-z0-9_]{22,}/g, // GitHub fine-grained PATs
  /\bgl(?:pat|dt|rt|ptt|cbt|soat|oas)-[A-Za-z0-9_-]{20,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{36,}/g, // npm
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack bot, user, app-level tokens
  /\bxapp-[A-Za-z0-9-]{10,}/g, // Slack app tokens
  /\bsk-[A-Za-z0-9_-]{20,}/g, // OpenAI (sk-, sk-proj-) and Anthropic (sk-ant-)
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe keys
  /\bwhsec_[A-Za-z0-9]{16,}/g, // Stripe webhook secrets
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key IDs
  /\bAIza[0-9A-Za-z_-]{35}/g, // Google API keys
  /\bya29\.[A-Za-z0-9_-]{20,}/g, // Google OAuth access tokens
];

// Bearer and Basic authorization values. Only the value is replaced.
const AUTHORIZATION = /\b(bearer|basic)(\s+)([A-Za-z0-9\-._~+/]{8,}=*)/gi;

// Passwords inside URLs: scheme://user:PASSWORD@host. Only the password is replaced.
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:)([^/\s@]+)(@)/gi;

// Values of 8+ characters assigned with = or : to a name ending in a secret word.
// Only the value is replaced; the name stays readable.
const ASSIGNMENT =
  /((?:password|passwd|secret|token|api[\s_-]?key|access[\s_-]?key|private[\s_-]?key|secret[\s_-]?key)["']?\s*[=:]\s*["']?)([^\s"'&,;]{8,})/gi;

// Keeps a bearer or basic value only when it looks like a credential rather than prose.
function looksLikeCredential(value) {
  return /[\d+/=_~]/.test(value) || /[a-z][A-Z]/.test(value);
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const pattern of PREFIXED_TOKENS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(AUTHORIZATION, (match, scheme, space, value) =>
    looksLikeCredential(value) ? scheme + space + REDACTED : match,
  );
  out = out.replace(URL_PASSWORD, (_match, prefix, _password, at) => prefix + REDACTED + at);
  out = out.replace(ASSIGNMENT, (_match, lead) => lead + REDACTED);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

function refuse(reason) {
  return { ok: false, reason };
}

export function createQueue({ now }) {
  // Insertion order is ascending id, which is also oldest first.
  const records = new Map();
  let nextId = 1;
  let paused = false;

  // Expires waiting items that have been waiting for 48 hours. Runs on every call,
  // so it applies even while the queue is paused.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= EXPIRY_MS) {
        rec.status = "expired";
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

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== "string" || task.trim() === "") {
      return refuse("task required");
    }
    if (typeof prompt !== "string" || prompt.trim() === "") {
      return refuse("prompt required");
    }
    for (const rec of records.values()) {
      if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
        return refuse("task already queued");
      }
    }
    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const rec of records.values()) {
      if (rec.status === "waiting") waiting.push(view(rec));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (paused) return refuse("queue paused");
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (typeof worker !== "string" || worker.trim() === "") {
      return refuse("worker name required");
    }
    if (rec.status !== "waiting") return refuse("not waiting");
    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, body) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (rec.worker === null || worker !== rec.worker) {
      return refuse("not the worker who took this item");
    }

    const { text, outcome, key } = body ?? {};
    const hasOutcome = outcome !== undefined && outcome !== null;
    const hasText = typeof text === "string";
    const hasKey = typeof key === "string";

    if (hasOutcome && outcome !== "done" && outcome !== "failed") {
      return refuse("invalid outcome");
    }
    if (text !== undefined && text !== null && !hasText) {
      return refuse("text must be a string");
    }
    if (key !== undefined && key !== null && !hasKey) {
      return refuse("key must be a string");
    }
    if (!hasText && !hasOutcome) {
      return refuse("report needs text, an outcome or both");
    }

    // A repeated key is a successful no-op.
    if (hasKey && rec.keys.has(key)) return { ok: true };

    if (hasText) {
      rec.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands; later ones are ignored without being refused.
    if (hasOutcome && rec.status === "taken") {
      rec.status = outcome;
    }
    if (hasKey) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse("not found");
    if (rec.status !== "waiting") return refuse("not waiting");
    rec.status = "cancelled";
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