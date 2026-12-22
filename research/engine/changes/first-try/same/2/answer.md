```javascript
// work-queue.mjs
// An in-memory queue of prompts for coding agents, with a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential patterns that are replaced in full.
const CREDENTIAL_PATTERNS = [
  // Private key blocks, including ones cut off before their END line.
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  // JSON Web Tokens (header and payload are base64url JSON, so they start with "eyJ").
  /\beyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g,
  // GitHub personal, OAuth, user-to-server, server-to-server and refresh tokens.
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  // GitLab tokens.
  /\bgl(?:pat|dt|rt|ptt|soat|cbt|ft|imt|agent|ffct|wt|oas)-[A-Za-z0-9_-]{20,}/g,
  // npm tokens.
  /\bnpm_[A-Za-z0-9]{20,}/g,
  // Slack tokens and app tokens.
  /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  // OpenAI and Anthropic keys (sk-proj-, sk-ant- and plain sk- forms).
  /\bsk-[A-Za-z0-9_-]{20,}/g,
  // Stripe secret, restricted and publishable keys, and webhook signing secrets.
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs.
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
  // Google API keys and OAuth access tokens.
  /\bAIza[0-9A-Za-z_-]{35}/g,
  /\bya29\.[0-9A-Za-z_-]{20,}/g,
];

// Authorization values: only the secret after the scheme is replaced.
const BEARER_OR_BASIC = /\b(bearer|basic)(\s+)([A-Za-z0-9\-._~+\/]{8,}=*)/gi;

// Passwords inside URLs: only the password is replaced, the user name stays.
const URL_PASSWORD = /(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/@:]*:)[^\s\/@]+(?=@)/gi;

// Values of 8+ characters assigned with = or : to a name ending in a secret word.
// Only the value is replaced, so the setting name stays readable.
const ASSIGNMENT =
  /([\w.-]*?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[:=]\s*["']?)[^\s"'&;,}]{8,}/gi;

// A bearer or basic value is treated as a secret if it is long or looks like encoded data.
// This avoids redacting ordinary words such as "basic setup".
function looksLikeSecret(value) {
  return value.length >= 16 || /[\d._~+\/=]/.test(value);
}

function redact(text) {
  let out = text;
  for (const pattern of CREDENTIAL_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(BEARER_OR_BASIC, (match, scheme, space, value) =>
    looksLikeSecret(value) ? `${scheme}${space}${REDACTED}` : match
  );
  out = out.replace(URL_PASSWORD, (match, head) => head + REDACTED);
  out = out.replace(ASSIGNMENT, (match, head) => head + REDACTED);
  return out;
}

const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal item, in insertion order
  let nextId = 1;
  let paused = false;

  // Returns a copy so callers cannot change queue state directly.
  const view = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expiry is time-based, so it is applied at the start of every call.
  // This also covers a paused queue.
  const sweep = () => {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  };

  const add = (input) => {
    sweep();
    const { task, prompt } = input ?? {};
    if (!isNonEmptyString(task)) {
      return { ok: false, reason: "task must be a non-empty string" };
    }
    if (!isNonEmptyString(prompt)) {
      return { ok: false, reason: "prompt is empty" };
    }
    for (const item of items.values()) {
      if (item.task === task && (item.status === "waiting" || item.status === "taken")) {
        return { ok: false, reason: "task already has an open item" };
      }
    }
    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt, // kept exactly as given
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(), // report keys already accepted on this item
    });
    return { ok: true, id };
  };

  const poll = () => {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt) // stable, so ties keep insertion order
      .map(view);
  };

  const take = (id, worker) => {
    sweep();
    if (!isNonEmptyString(worker)) {
      return { ok: false, reason: "worker name is empty" };
    }
    if (paused) {
      return { ok: false, reason: "queue is paused" };
    }
    const item = items.get(id);
    if (!item) {
      return { ok: false, reason: "unknown item" };
    }
    if (item.status !== "waiting") {
      return { ok: false, reason: `item is ${item.status}` };
    }
    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: view(item) };
  };

  const report = (id, worker, options) => {
    sweep();
    const item = items.get(id);
    if (!item) {
      return { ok: false, reason: "unknown item" };
    }
    if (item.worker === null) {
      return { ok: false, reason: "item has not been taken" };
    }
    if (worker !== item.worker) {
      return { ok: false, reason: "not the worker who took this item" };
    }

    const { text, outcome, key } = options ?? {};
    if (key !== undefined && typeof key !== "string") {
      return { ok: false, reason: "key must be a string" };
    }
    // A repeated key succeeds and changes nothing, whatever the new contents are.
    if (key !== undefined && item.keys.has(key)) {
      return { ok: true };
    }

    const hasText = text !== undefined;
    const hasOutcome = outcome !== undefined;
    if (!hasText && !hasOutcome) {
      return { ok: false, reason: "report needs text or an outcome" };
    }
    if (hasText && typeof text !== "string") {
      return { ok: false, reason: "text must be a string" };
    }
    if (hasOutcome && !OUTCOMES.has(outcome)) {
      return { ok: false, reason: "outcome must be done or failed" };
    }

    if (hasText) {
      item.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands. Later ones are ignored without being refused.
    if (hasOutcome && item.status === "taken") {
      item.status = outcome;
    }
    if (key !== undefined) {
      item.keys.add(key);
    }
    return { ok: true };
  };

  const cancel = (id) => {
    sweep();
    const item = items.get(id);
    if (!item) {
      return { ok: false, reason: "unknown item" };
    }
    if (item.status !== "waiting") {
      return { ok: false, reason: `item is ${item.status}` };
    }
    item.status = "cancelled";
    return { ok: true };
  };

  const pause = () => {
    sweep();
    paused = true;
    return { ok: true };
  };

  const resume = () => {
    sweep();
    paused = false;
    return { ok: true };
  };

  const get = (id) => {
    sweep();
    const item = items.get(id);
    return item ? view(item) : null;
  };

  return { add, poll, take, report, cancel, pause, resume, get };
}
```