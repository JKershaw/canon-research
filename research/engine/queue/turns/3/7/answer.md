```javascript
// Work queue: in-memory hand-off of prompts to coding-agent workers,
// with a per-item record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Private key blocks of any kind (RSA, EC, OPENSSH, PGP, ...). A block with
// no END line is redacted through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|(?![\s\S]))/g;

// GitHub tokens, redacted whole with no minimum length. The newer form can
// carry a JWT after the prefix, so dot-separated segments are included.
const GITHUB_TOKEN = /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)*/g;

const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

const TOKEN_PATTERNS = [
  /\bgl(?:pat|ptt|rt|dt|oas|cbt|soat|imt|feed)-[A-Za-z0-9_-]{8,}/g, // GitLab
  /\bnpm_[A-Za-z0-9]{16,}/g, // npm
  /\bxox[a-z]-[A-Za-z0-9-]{8,}|\bxapp-[A-Za-z0-9-]{8,}/g, // Slack
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|\bwhsec_[A-Za-z0-9]{8,}/g, // Stripe
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g, // Anthropic
  /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{16,}/g, // OpenAI
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, // AWS access key IDs
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API keys
];

// Only the secret is replaced; the scheme word stays readable.
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;
const BASIC = /(\bBasic\s+)(?=[A-Za-z0-9+\/]*[0-9+\/=])[A-Za-z0-9+\/]{8,}={0,2}/gi;

// Password in a URL's userinfo; scheme, user name and host stay readable.
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\/\s:@]*:)[^\/\s@]+(?=@)/gi;

// Assigned values whose setting name ends in password, passwd, secret, token,
// api, or api/access/private/secret key (any case, any prefix).
const ASSIGNED =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api|(?:api|access|private|secret)[_ -]?key))(["']?[ \t]*[:=][ \t]*["']?)([^\s"',;&]+)/gi;

function redact(input) {
  let s = input.replace(PRIVATE_KEY_BLOCK, REDACTED);
  s = s.replace(GITHUB_TOKEN, REDACTED);
  s = s.replace(JWT, REDACTED);
  for (const re of TOKEN_PATTERNS) s = s.replace(re, REDACTED);
  s = s.replace(BEARER, `$1${REDACTED}`);
  s = s.replace(BASIC, `$1${REDACTED}`);
  s = s.replace(URL_PASSWORD, `$1${REDACTED}`);
  s = s.replace(ASSIGNED, (match, name, sep, value) =>
    value.length >= 8 && value !== REDACTED ? name + sep + REDACTED : match,
  );
  return s;
}

const isBlank = (s) => typeof s !== "string" || s.trim() === "";
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let nextId = 1;
  let paused = false;

  const snapshot = (r) => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire waiting items that have been untaken for 24 hours.
  // Taken items never expire.
  function sweep(t) {
    for (const r of items.values()) {
      if (r.status === "waiting" && t - r.addedAt >= DAY_MS) {
        r.status = "expired";
      }
    }
  }

  function add({ task, prompt } = {}) {
    const t = now();
    sweep(t);

    if (typeof task !== "string") return fail("task must be a string");
    if (isBlank(prompt)) return fail("prompt is empty");

    for (const r of items.values()) {
      if (r.task === task && (r.status === "waiting" || r.status === "taken")) {
        return fail("task already queued");
      }
    }

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  // Waiting items available to take. Returns nothing while paused.
  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((r) => r.status === "waiting")
      .map(snapshot);
  }

  function take(id, worker) {
    sweep(now());

    if (isBlank(worker)) return fail("worker name is empty");
    const r = items.get(id);
    if (!r) return fail("not found");
    if (paused) return fail("paused");

    switch (r.status) {
      case "waiting":
        break;
      case "expired":
        return fail("expired");
      case "cancelled":
        return fail("cancelled");
      default:
        return fail("already taken");
    }

    r.status = "taken";
    r.worker = worker;
    return { ok: true, item: snapshot(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep(now());

    const r = items.get(id);
    if (!r) return fail("not found");
    if (isBlank(worker)) return fail("worker name is empty");
    if (r.worker === null || r.worker !== worker) {
      return fail("not the worker that took this item");
    }

    if (key !== undefined && typeof key !== "string") return fail("key must be a string");
    if (key !== undefined && r.keys.has(key)) return { ok: true }; // retry

    if (text !== undefined && text !== null && typeof text !== "string") {
      return fail("text must be a string");
    }
    if (outcome !== undefined && outcome !== null && outcome !== "done" && outcome !== "failed") {
      return fail("invalid outcome");
    }

    const hasText = typeof text === "string";
    const hasOutcome = outcome !== undefined && outcome !== null;
    if (!hasText && !hasOutcome) return fail("nothing to report");

    if (hasText) {
      r.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands; later outcomes are recorded only as messages.
    if (hasOutcome && r.status === "taken") {
      r.status = outcome;
    }
    if (key !== undefined) r.keys.add(key);

    return { ok: true };
  }

  function cancel(id) {
    sweep(now());

    const r = items.get(id);
    if (!r) return fail("not found");
    if (r.status !== "waiting") return fail("not waiting");

    r.status = "cancelled";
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
    sweep(now());
    const r = items.get(id);
    return r ? snapshot(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```