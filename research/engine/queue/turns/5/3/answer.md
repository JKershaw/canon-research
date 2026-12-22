```javascript
// work-queue.mjs
// In-memory work queue for coding-agent prompts, with a per-item report log
// and credential redaction on everything workers report.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// JSON Web Token: header.payload.signature (signature may be empty).
const JWT = /eyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*){2}/;
const JWT_ANYWHERE = new RegExp(JWT.source, "g");

// GitHub tokens. ghp_ is redacted anywhere. Other GitHub prefixes are redacted
// only when they do not directly follow a letter or digit. An embedded JWT is
// redacted as part of the token.
const GITHUB_TOKEN = new RegExp(
  "(?:(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)|ghp_)" +
    `(?:[A-Za-z0-9_]*\\.?${JWT.source}|[A-Za-z0-9_]+)`,
  "g",
);

// Private key blocks of every kind (PEM, PGP, OpenSSH, ...). A block with no
// end line runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g;

// Prefixed keys. Each pattern requires a minimum amount after the prefix, so
// short look-alikes such as `sk-learn` or `npm_config` are left alone.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic, and similar sk- keys
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe secret and restricted keys
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, // npm
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, // GitLab
  /(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{30,}/g, // Google API keys
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, // AWS access key IDs
];

// "Authorization: Basic <credential>", quoted or unquoted. Any length.
const BASIC_AUTH =
  /(\bAuthorization["'`]?\s*[:=]\s*["'`]?\s*Basic\s+)[^\s"'`,;()]+/gi;

// "Bearer <token>". Only tokens of 16 or more characters.
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// Password in a URL: runs to the first "@". User name and host are kept.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\/:@\s]*):[^@\s]+@/g;

// Assigned secrets. The setting name must end in one of the listed words, be
// followed by a single "=" or ":" (not "==", ":=", "=>"), and the value must be
// at least 8 characters. The value ends at a space, quote, backtick, comma,
// semicolon or parenthesis.
const ASSIGNED_SECRET =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["'`]?\s*[:=](?![:=>])\s*["'`]?)([^\s"'`,;()]{8,})/gi;

function redact(text) {
  let out = text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(GITHUB_TOKEN, REDACTED)
    .replace(JWT_ANYWHERE, REDACTED);
  for (const re of PREFIXED_KEYS) out = out.replace(re, REDACTED);
  return out
    .replace(BASIC_AUTH, `$1${REDACTED}`)
    .replace(BEARER, `$1${REDACTED}`)
    .replace(URL_PASSWORD, `$1:${REDACTED}@`)
    .replace(ASSIGNED_SECRET, (_match, lead) => lead + REDACTED);
}

/**
 * @param {{ now?: () => number }} [options]
 */
export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record (never removed)
  const waiting = new Map(); // id -> record, waiting items in add order
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const isName = (s) => typeof s === "string" && s.trim() !== "";

  const view = (r) => ({
    id: r.id,
    task: r.task,
    prompt: r.prompt,
    status: r.status,
    worker: r.worker,
    messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Ends a task's active slot and removes the item from the waiting list.
  const release = (r) => {
    waiting.delete(r.id);
    if (activeByTask.get(r.task) === r.id) activeByTask.delete(r.task);
  };

  // Expires waiting items that are 24 hours old or more. Taken items never expire.
  const tick = () => {
    const t = now();
    for (const r of waiting.values()) {
      if (t - r.addedAt >= DAY_MS) {
        r.status = "expired";
        release(r);
      }
    }
    return t;
  };

  return {
    add(input) {
      const t = tick();
      const { task, prompt } = input || {};
      if (typeof task !== "string") return fail("invalid task");
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return fail("empty prompt");
      }
      if (activeByTask.has(task)) return fail("task already has an active item");

      const id = `item-${++seq}`;
      const r = {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      };
      records.set(id, r);
      waiting.set(id, r);
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      tick();
      if (paused) return [];
      return [...waiting.values()].map(view);
    },

    take(id, worker) {
      tick();
      const r = records.get(id);
      if (!r) return fail("not found");
      if (!isName(worker)) return fail("invalid worker");
      if (paused) return fail("paused");
      if (r.status !== "waiting") return fail(`not waiting (${r.status})`);
      r.status = "taken";
      r.worker = worker;
      waiting.delete(r.id);
      return { ok: true, item: view(r) };
    },

    report(id, worker, input) {
      const t = tick();
      const { text, outcome, key } = input || {};
      const r = records.get(id);
      if (!r) return fail("not found");
      if (r.worker === null) return fail("not taken");
      if (worker !== r.worker) return fail("not the worker");
      if (key != null && typeof key !== "string") return fail("invalid key");
      // A retry with a recorded key changes nothing, whatever it carries.
      if (key != null && r.keys.has(key)) return { ok: true };
      if (outcome != null && outcome !== "done" && outcome !== "failed") {
        return fail("invalid outcome");
      }
      if (text != null && typeof text !== "string") return fail("invalid text");
      if (text == null && outcome == null) return fail("nothing to report");

      if (text != null) r.messages.push({ text: redact(text), at: t });
      // The first outcome stands.
      if (outcome != null && r.status === "taken") {
        r.status = outcome;
        release(r);
      }
      if (key != null) r.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      tick();
      const r = records.get(id);
      if (!r) return fail("not found");
      if (r.status !== "waiting") return fail(`not waiting (${r.status})`);
      r.status = "cancelled";
      release(r);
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
      tick();
      const r = records.get(id);
      return r ? view(r) : null;
    },
  };
}
```