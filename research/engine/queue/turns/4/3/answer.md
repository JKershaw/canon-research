```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Private key blocks of every kind (RSA, EC, OPENSSH, PGP, ...), redacted whole.
// A block with no END line runs through to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z ]*-----|(?![\s\S]))/g;

// GitHub tokens are redacted whole, however short the fragment, with no
// leading word boundary, so `xghp_...` is caught too. Dots are included so
// the newer form with an embedded JWT is covered.
const GITHUB_TOKEN = /(?:gh[pousr]_|github_pat_)[A-Za-z0-9_.-]+/g;

// Other recognised credentials. Minimum lengths keep ordinary words such as
// `sk-learn` or `npm_config` intact.
const PREFIXED_KEYS = [
  /gl(?:pat|dt|rt|ft|cbt)-[0-9A-Za-z_-]{20,}/g,           // GitLab
  /npm_[0-9A-Za-z]{36,}/g,                                 // npm
  /xox[abprs]-[0-9A-Za-z-]{10,}/g,                         // Slack
  /\bsk-[0-9A-Za-z_-]{20,}/g,                              // OpenAI, Anthropic
  /\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{10,}/g,           // Stripe secret and restricted (not pk_)
  /(?:AKIA|ASIA)[0-9A-Z]{16}/g,                            // AWS access key IDs
  /AIza[0-9A-Za-z_-]{35}/g,                                // Google API keys
  /eyJ[0-9A-Za-z_-]+\.[0-9A-Za-z_-]+\.[0-9A-Za-z_-]*/g,   // JSON Web Tokens
];

// Bearer tokens: only the token is replaced, from 16 characters.
const BEARER_TOKEN = /(\bBearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi;

// Basic credentials: only inside an Authorization header, any length.
const BASIC_AUTH = /(Authorization:\s*Basic\s+)[A-Za-z0-9+/=._~-]+/gi;

// Passwords in URLs: keeps the scheme, user name, host and '@' readable.
const URL_PASSWORD = /([a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/gi;

// Assigned secrets. The setting name must end in a secret word, with the
// key words run together or joined by _ or -. The value is at least 8
// characters and ends at a space, quote, comma, semicolon or parenthesis.
// An '&' does not end it.
const ASSIGNED_SECRET =
  /([A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;()]{8,}/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(GITHUB_TOKEN, REDACTED);
  for (const re of PREFIXED_KEYS) out = out.replace(re, REDACTED);
  out = out.replace(BEARER_TOKEN, (_, head) => head + REDACTED);
  out = out.replace(BASIC_AUTH, (_, head) => head + REDACTED);
  out = out.replace(URL_PASSWORD, (_, head) => head + REDACTED);
  out = out.replace(ASSIGNED_SECRET, (_, head) => head + REDACTED);
  return out;
}

const fail = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== "string" || s.trim() === "";

export function createQueue({ now = () => Date.now() } = {}) {
  const items = new Map(); // id -> internal item
  const order = [];        // ids in the order they were added
  const meta = new Map();  // id -> { addedAt, keys: Set of recorded report keys }
  let nextId = 1;
  let paused = false;

  // Expire waiting items that have gone 24 hours without being taken.
  function sweep(t) {
    for (const id of order) {
      const item = items.get(id);
      if (item.status === "waiting" && t - meta.get(id).addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  // Callers get copies, so internal state cannot be changed from outside.
  function snapshot(item) {
    return { ...item, messages: item.messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      const t = now();
      sweep(t);
      if (typeof task !== "string") return fail("task must be a string");
      if (typeof prompt !== "string" || prompt.trim() === "") return fail("prompt is empty");
      for (const item of items.values()) {
        if (item.task === task && (item.status === "waiting" || item.status === "taken")) {
          return fail("task already queued");
        }
      }
      const id = nextId++;
      items.set(id, { id, task, prompt, status: "waiting", worker: null, messages: [] });
      meta.set(id, { addedAt: t, keys: new Set() });
      order.push(id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return order
        .map((id) => items.get(id))
        .filter((item) => item.status === "waiting")
        .map(snapshot);
    },

    take(id, worker) {
      sweep(now());
      if (isBlank(worker)) return fail("worker name is empty");
      const item = items.get(id);
      if (!item) return fail("unknown item");
      if (paused) return fail("queue is paused");
      if (item.status !== "waiting") return fail(`item is ${item.status}`);
      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, report) {
      const t = now();
      sweep(t);
      const { text, outcome, key } = report ?? {};

      const item = items.get(id);
      if (!item) return fail("unknown item");
      if (isBlank(worker)) return fail("worker name is empty");
      // The worker that took the item may keep reporting after it ends.
      if (item.worker !== worker) return fail("not the worker holding this item");

      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== "string") return fail("key must be a string");
      const m = meta.get(id);
      // A retry with a recorded key changes nothing.
      if (hasKey && m.keys.has(key)) return { ok: true };

      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return fail("outcome must be done or failed");
      }
      const hasText = typeof text === "string";
      if (text !== undefined && text !== null && !hasText) return fail("text must be a string");
      if (!hasText && !hasOutcome) return fail("nothing to report");

      if (hasText) item.messages.push({ text: redact(text), at: t });
      // The first outcome stands. Later outcomes add nothing to the status.
      if (hasOutcome && item.status === "taken") item.status = outcome;
      if (hasKey) m.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const item = items.get(id);
      if (!item) return fail("unknown item");
      if (item.status !== "waiting") return fail(`item is ${item.status}`);
      item.status = "cancelled";
      return { ok: true };
    },

    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep(now());
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```