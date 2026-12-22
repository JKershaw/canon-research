```javascript
// work-queue.js
// An in-memory queue of prompts for coding agents, with a redacted record of worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// Whole private key blocks (PEM, OpenSSH, PGP, ...). A block with no END line runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/gi;

// "Authorization: Basic <credential>", with optional quotes around the name or value.
const BASIC_AUTH_HEADER = /(Authorization["'`]?\s*:\s*["'`]?\s*Basic\s+)[^\s"'`,;()]+/gi;

// "Bearer <token>", with a token of at least 16 characters.
const BEARER_TOKEN = /(\bBearer\s+)[\w.~+\/=-]{16,}/gi;

// https://<user name ending in a secret setting name>:<everything to the end of the token>
const URL_SECRET_USER =
  /([A-Za-z][A-Za-z0-9+.-]*:\/\/)((?:[\w.-]*(?:pass(?:word|wd)|secret|token|(?:api|access|private|secret)[_-]?key)|[\w.-]+api)):[^\s"'`]+/gi;

// https://user:password@host. The password ends at the first @ and may not contain a slash.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]+:)[^\s\/@]+@/g;

const TOKEN_PATTERNS = [
  // GitHub. ghp_ is matched anywhere; the other GitHub prefixes must not follow a letter or digit.
  // An embedded JSON Web Token is included whole.
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|\w+)/g,
  // JSON Web Tokens, anywhere.
  /eyJ[\w-]+\.[\w-]+\.[\w-]*/g,
  // Other prefixed keys, not directly after a letter or digit.
  // GitLab (glpat-), npm, Slack (xox*), OpenAI/Anthropic (sk-), Stripe secret/restricted (sk_/rk_),
  // AWS access key IDs (AKIA/ASIA), Google API keys (AIza).
  /(?<![A-Za-z0-9])(?:glpat-[\w-]{10,}|npm_\w{20,}|xox[bpars]-[\w-]{10,}|sk-[\w-]{16,}|[sr]k_(?:live|test)_\w{10,}|(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])|AIza[\w-]{30,})/g,
];

// setting-name, then a single = or : (optionally with spaces around it), then the value.
// The name must end in a secret word. Values shorter than 8 characters are left alone.
const ASSIGNMENT =
  /((?:[\w-]*(?:pass(?:word|wd)|secret|token|(?:api|access|private|secret)[_-]?key)|[\w-]+api))(["']?)(\s*[=:])(\s+(?![=:>\s])|(?=\S))(["'`]?)([^\s"'`,;()]+)/gi;

function redact(text) {
  let out = text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(BASIC_AUTH_HEADER, (_, head) => head + REDACTED)
    .replace(BEARER_TOKEN, (_, head) => head + REDACTED)
    .replace(URL_SECRET_USER, (_, scheme, user) => `${scheme}${user}:${REDACTED}`)
    .replace(URL_PASSWORD, (_, head) => head + REDACTED + "@");

  for (const pattern of TOKEN_PATTERNS) {
    out = out.replace(pattern, REDACTED);
  }

  return out.replace(
    ASSIGNMENT,
    (match, name, closeQuote, sep, space, openQuote, value) =>
      value.length < 8
        ? match
        : `${name}${closeQuote}${sep}${space}${openQuote}${REDACTED}`
  );
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isBlank = (s) => s.trim() === "";

  // Waiting items that have reached 24 hours are expired. Taken items never expire.
  function expireStale() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  // Public snapshot: copies, so callers cannot change stored state.
  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      expireStale();

      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is empty");

      for (const rec of items.values()) {
        if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
          return refuse("task already has an open item");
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
        keys: new Set(),
        addedAt: now(),
      });
      return { ok: true, id };
    },

    poll() {
      expireStale();
      if (paused) return [];
      return [...items.values()]
        .filter((rec) => rec.status === "waiting")
        .map(view);
    },

    take(id, worker) {
      expireStale();
      const rec = items.get(id);
      if (!rec) return refuse("no such item");
      if (typeof worker !== "string" || isBlank(worker)) return refuse("worker name is empty");
      if (paused) return refuse("queue is paused");
      if (rec.status !== "waiting") return refuse(`item is ${rec.status}`);

      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, options) {
      expireStale();
      const { text, outcome, key } = options ?? {};
      const rec = items.get(id);

      if (!rec) return refuse("no such item");
      if (rec.worker === null) return refuse("item has not been taken");
      if (typeof worker !== "string" || rec.worker !== worker) {
        return refuse("not the worker holding this item");
      }

      if (key != null && typeof key !== "string") return refuse("key must be a string");
      // A retry changes nothing and is accepted whatever it carries.
      if (key != null && rec.keys.has(key)) return { ok: true };

      if (outcome != null && outcome !== "done" && outcome !== "failed") {
        return refuse("outcome must be done or failed");
      }
      if (text != null && typeof text !== "string") return refuse("text must be a string");
      if (text == null && outcome == null) return refuse("report has neither text nor outcome");

      if (text != null) {
        rec.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands.
      if (outcome != null && rec.status === "taken") {
        rec.status = outcome;
      }
      if (key != null) {
        rec.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      expireStale();
      const rec = items.get(id);
      if (!rec) return refuse("no such item");
      if (rec.status !== "waiting") return refuse(`item is ${rec.status}`);

      rec.status = "cancelled";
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
      expireStale();
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```