```javascript
const DAY_MS = 24 * 60 * 60 * 1000;

// Each rule is [pattern, replacement]. Rules run in order, so longer and more
// specific shapes (private key blocks, JWTs) are handled before generic ones.
const REDACTIONS = [
  // Private key blocks, including blocks cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    "[REDACTED]",
  ],
  // JSON Web Tokens (JWS and unsecured forms).
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED]"],

  // GitHub
  [/\bgh[pousr]_[A-Za-z0-9]{36,}/g, "[REDACTED]"],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, "[REDACTED]"],

  // GitLab
  [/\bgl(?:pat|dt|rt|ptt|cbt)-[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],

  // npm
  [/\bnpm_[A-Za-z0-9]{36,}/g, "[REDACTED]"],

  // Slack
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[REDACTED]"],
  [/\bxapp-[A-Za-z0-9-]{10,}/g, "[REDACTED]"],

  // Anthropic and OpenAI
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],
  [/\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],

  // Stripe
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, "[REDACTED]"],
  [/\bwhsec_[A-Za-z0-9]{10,}/g, "[REDACTED]"],

  // AWS access key IDs
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, "[REDACTED]"],

  // Google API keys and OAuth access tokens
  [/\bAIza[0-9A-Za-z_-]{35}/g, "[REDACTED]"],
  [/\bya29\.[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],

  // Authorization header values: keep the scheme, replace the credential.
  [/(\bauthorization\s*[:=]\s*["']?(?:bearer|basic)\s+)[^\s"',;]+/gi, "$1[REDACTED]"],
  // Bare "Bearer <token>" / "Basic <token>". The token must contain a digit or
  // symbol, so ordinary words such as "basic authentication" are left alone.
  [
    /(\b(?:bearer|basic)\s+)(?=[A-Za-z0-9._~+/-]*[0-9._~+/-])[A-Za-z0-9._~+/-]{8,}=*/gi,
    "$1[REDACTED]",
  ],

  // Passwords inside URLs: keep the scheme and user name, keep the "@".
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/gi, "$1[REDACTED]"],

  // Values of 8+ characters assigned with = or : to a name ending in
  // password, passwd, secret, token, or an API/access/private/secret key.
  // Optional quotes around the name or value (as in JSON) are preserved.
  [
    /((?:password|passwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|secret[_ -]?key)["']?\s*[:=]\s*)(["']?)[^\s"'&,;]{8,}/gi,
    "$1$2[REDACTED]",
  ],
];

function redact(text) {
  let result = text;
  for (const [pattern, replacement] of REDACTIONS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

export function createQueue({ now = () => Date.now() } = {}) {
  // id -> public item record ({ id, task, prompt, status, worker, messages })
  const items = new Map();
  // id -> internal bookkeeping that is never returned to callers
  const meta = new Map();
  let nextId = 1;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isBlank = (s) => typeof s !== "string" || s.trim() === "";

  // Hand out copies so callers cannot mutate queue state.
  const snapshot = (item) => ({
    ...item,
    messages: item.messages.map((m) => ({ ...m })),
  });

  // Expire waiting items that have been waiting for 24 hours. Runs before every
  // operation, so expiry applies even while the queue is paused. Taken items
  // never expire.
  function sweep(t) {
    for (const item of items.values()) {
      if (item.status !== "waiting") continue;
      if (t - meta.get(item.id).addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  return {
    add(args) {
      const t = now();
      sweep(t);

      const { task, prompt } = args ?? {};
      if (typeof task !== "string" || task.trim() === "") {
        return refuse("task must be a non-empty string");
      }
      if (isBlank(prompt)) {
        return refuse("prompt must not be empty");
      }
      for (const item of items.values()) {
        if (
          item.task === task &&
          (item.status === "waiting" || item.status === "taken")
        ) {
          return refuse("task already has an open item");
        }
      }

      const id = nextId++;
      items.set(id, {
        id,
        task,
        prompt, // prompts are stored exactly as given
        status: "waiting",
        worker: null,
        messages: [],
      });
      meta.set(id, { addedAt: t, keys: new Set() });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...items.values()]
        .filter((item) => item.status === "waiting")
        .sort((a, b) => b.id - a.id) // newest first
        .map(snapshot);
    },

    take(id, worker) {
      sweep(now());
      if (isBlank(worker)) {
        return refuse("worker name must not be empty");
      }
      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (paused) return refuse("queue is paused");
      if (item.status !== "waiting") {
        return refuse(`item is ${item.status}`);
      }
      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, report) {
      const t = now();
      sweep(t);

      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (item.worker === null) return refuse("item has not been taken");
      if (worker !== item.worker) {
        return refuse("only the worker holding this item can report on it");
      }

      const { text, outcome, key } = report ?? {};
      const info = meta.get(id);

      // A repeated key is accepted as a no-op, even if the contents differ.
      if (key !== undefined && info.keys.has(key)) {
        return { ok: true };
      }

      if (text !== undefined && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (
        outcome !== undefined &&
        outcome !== null &&
        outcome !== "done" &&
        outcome !== "failed"
      ) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string");
      }

      const hasText = typeof text === "string";
      const hasOutcome = outcome === "done" || outcome === "failed";
      if (!hasText && !hasOutcome) {
        return refuse("report needs text, an outcome or both");
      }

      if (hasText) {
        item.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands: only a taken item takes a new status.
      if (hasOutcome && item.status === "taken") {
        item.status = outcome;
      }
      if (key !== undefined) {
        info.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") {
        return refuse(`item is ${item.status}; only waiting items can be cancelled`);
      }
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