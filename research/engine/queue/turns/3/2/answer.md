```javascript
// work-queue.js
//
// In-memory queue of prompts for coding agents. Every method is synchronous and
// refuses with { ok: false, reason } rather than throwing.
//
// Choices where the definition was open:
// - pause() stops poll() from listing anything and stops take(). Adding, reporting,
//   cancelling and expiry continue, so a worker that already holds an item can finish it.
// - Expiry is applied at the start of every method, so an item past its 24 hours is
//   never listed, taken or cancelled, whichever method runs first.
// - Redaction is pattern based and errs towards redacting. Prefixed tokens are
//   redacted at any length. Assigned values need 8 characters and Bearer/Basic
//   credentials need 16, as the rules require.
// - Basic credentials use the same 16-character floor as Bearer.
// - In a URL's user:password@host, only the password is judged, so the user and host stay readable.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const MIN_ASSIGNED_VALUE = 8;
const MIN_AUTH_TOKEN = 16;

// ---------- redaction ----------

// Private key blocks of every kind (RSA, EC, OPENSSH, PGP, ...). With no END
// line, the block is redacted through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [^\n-]*PRIVATE KEY[^\n-]*-----[\s\S]*?(?:-----END [^\n-]*PRIVATE KEY[^\n-]*-----|$)/g;

// GitHub: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained (github_pat_).
// Redacted whole at any length, including dot-separated JWT segments after the prefix.
const GITHUB_TOKEN = /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*/g;

const PREFIXED_TOKENS = [
  /\bgl(?:pat|ptt|rt|dt|cbt|oas|soat|ffct|imt)-[A-Za-z0-9_-]+/g, // GitLab
  /\bnpm_[A-Za-z0-9]+/g,                                         // npm
  /\bxox[abposr]-[A-Za-z0-9-]+/g,                                // Slack
  /\bxapp-[A-Za-z0-9-]+/g,                                       // Slack app token
  /\bsk-[A-Za-z0-9_-]+/g,                                        // OpenAI (sk-, sk-proj-) and Anthropic (sk-ant-)
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g,                  // Stripe
  /\bwhsec_[A-Za-z0-9]+/g,                                       // Stripe webhook secret
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,                              // AWS access key ID
  /\bAIza[0-9A-Za-z_-]+/g,                                       // Google API key
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g,  // JSON Web Token
];

// Authorization headers: keep the scheme word, redact the credential.
const BEARER = /\b(Bearer\s+)([A-Za-z0-9._~+\/-]+=*)/gi;
const BASIC = /\b(Basic\s+)([A-Za-z0-9+\/]+=*)/gi;

// Passwords in URLs: scheme://user:password@host keeps the user and host.
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*):[^\s\/@]+@/gi;

// Assigned values where the setting name ends in password, passwd, secret, token,
// api, or api/access/private/secret key (any case, any prefix).
const ASSIGNED =
  /(\b[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api|(?:api|access|private|secret)[_ -]?key))(["']?\s*[=:]\s*["']?)([^\s"'&;,]+)/gi;

function redactAssigned(match, name, separator, value) {
  // A ':' separator followed by a value containing '@' is URL userinfo.
  // Judge only the part before '@' so the host stays readable.
  const at = separator.includes(":") ? value.indexOf("@") : -1;
  const secret = at === -1 ? value : value.slice(0, at);
  if (secret.length < MIN_ASSIGNED_VALUE) return match;
  const rest = at === -1 ? "" : value.slice(at);
  return `${name}${separator}${REDACTED}${rest}`;
}

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_TOKEN, REDACTED);
  for (const pattern of PREFIXED_TOKENS) {
    out = out.replace(pattern, REDACTED);
  }
  out = out.replace(BEARER, (match, scheme, token) =>
    token.length >= MIN_AUTH_TOKEN ? scheme + REDACTED : match,
  );
  out = out.replace(BASIC, (match, scheme, token) =>
    token.length >= MIN_AUTH_TOKEN ? scheme + REDACTED : match,
  );
  out = out.replace(URL_PASSWORD, (match, head) => `${head}:${REDACTED}@`);
  out = out.replace(ASSIGNED, redactAssigned);
  return out;
}

// ---------- queue ----------

const isNonBlank = (s) => typeof s === "string" && s.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();   // id -> item, every item ever added (never removed)
  const waiting = new Map(); // id -> item, waiting items in add order
  const active = new Map();  // task -> item, the waiting or taken item for that task
  let sequence = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Moves an item to a final status and releases its task.
  function settle(item, status) {
    item.status = status;
    waiting.delete(item.id);
    if (active.get(item.task) === item) active.delete(item.task);
  }

  // Expires waiting items that have reached 24 hours. Taken items never expire.
  function sweep() {
    const t = now();
    for (const item of waiting.values()) {
      if (t - item.addedAt >= DAY_MS) settle(item, "expired");
    }
    return t;
  }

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

  function add(input) {
    const t = sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== "string") return refuse("task must be a string");
    if (!isNonBlank(prompt)) return refuse("prompt is empty");
    if (active.has(task)) return refuse("task already has an item in progress");

    const id = `item-${++sequence}`;
    const item = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      addedAt: t,
      outcome: null,
      keys: new Set(),
      messages: [],
    };
    items.set(id, item);
    waiting.set(id, item);
    active.set(task, item);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...waiting.values()].map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isNonBlank(worker)) return refuse("worker name is empty");
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (paused) return refuse("queue is paused");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    waiting.delete(id);
    return { ok: true, item: view(item) };
  }

  function report(id, worker, body) {
    const t = sweep();
    if (!isNonBlank(worker)) return refuse("worker name is empty");
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.worker !== worker) return refuse("item is not held by this worker");

    const text = body?.text ?? undefined;
    const outcome = body?.outcome ?? undefined;
    const key = body?.key ?? undefined;

    if (text !== undefined && typeof text !== "string") return refuse("text must be a string");
    if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
      return refuse("outcome must be done or failed");
    }
    if (key !== undefined && typeof key !== "string") return refuse("key must be a string");
    if (text === undefined && outcome === undefined) {
      return refuse("report has neither text nor outcome");
    }

    // A retry of a recorded report changes nothing.
    if (key !== undefined && item.keys.has(key)) return { ok: true };

    if (text !== undefined) {
      item.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands; later ones are ignored.
    if (outcome !== undefined && item.outcome === null) {
      item.outcome = outcome;
      settle(item, outcome);
    }
    if (key !== undefined) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
    settle(item, "cancelled");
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
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```