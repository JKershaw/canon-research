```javascript
// work-queue.js
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.
// Node.js built-ins only; no dependencies.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order: specific credential formats first, then the broader
// URL, Bearer/Basic and name=value rules, so each secret is replaced once.
const REDACTION_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-*[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-*|$)/g, REDACTED],

  // JSON Web Tokens (header.payload.signature, base64url segments).
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, REDACTED],

  // GitHub tokens.
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],

  // GitLab tokens.
  [/\bgl(?:pat|dt|rt|ptt|soat|oat|cbt|ft|imt)-[\w-]{20,}/g, REDACTED],

  // npm tokens.
  [/\bnpm_[A-Za-z0-9]{30,}/g, REDACTED],

  // Slack tokens.
  [/\bxox[abposr]-[\w-]{10,}/g, REDACTED],
  [/\bxapp-[\w-]{10,}/g, REDACTED],

  // Anthropic keys (before the broader OpenAI pattern).
  [/\bsk-ant-[\w-]{20,}/g, REDACTED],

  // OpenAI keys.
  [/\bsk-(?:proj-|svcacct-|admin-)?[\w-]{20,}/g, REDACTED],

  // Stripe keys and webhook secrets.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bwhsec_[A-Za-z0-9]{16,}/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/\bAIza[\w-]{35}/g, REDACTED],
  [/\bya29\.[\w-]{20,}/g, REDACTED],

  // AWS access key IDs.
  [/\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA|ANVA|AIPA)[A-Z0-9]{16}\b/g, REDACTED],

  // Passwords inside URLs: scheme://user:PASSWORD@host (user name stays readable).
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/gi, `$1${REDACTED}`],

  // Bearer values, and Basic values in an Authorization context (scheme stays readable).
  [/(\bBearer\s+)[A-Za-z0-9\-._~+/]{8,}=*/gi, `$1${REDACTED}`],
  [/(\bauthorization["']?\s*[:=]\s*["']?\s*Basic\s+)[A-Za-z0-9+/]+=*/gi, `$1${REDACTED}`],

  // Values of 8+ characters assigned with = or : to a name ending in
  // password, passwd, secret, token, or an API/access/private/secret key.
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_.-]?key)["']?\s*[=:]\s*["']?)[^\s"'`,;&]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return REDACTION_RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

const isNonBlank = (value) => typeof value === "string" && value.trim() !== "";
const isOpen = (status) => status === "waiting" || status === "taken";
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = () => Date.now() } = {}) {
  // Map keeps insertion order, which is the order of adding, so iterating
  // it yields the oldest items first.
  const records = new Map();
  let nextId = 1;
  let paused = false;

  // Expiry is checked lazily at the start of every method, so it applies
  // even while the queue is paused.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  // Callers get copies, so they cannot change stored state.
  function snapshot(rec) {
    return {
      id: rec.id,
      task: rec.task,
      prompt: rec.prompt,
      status: rec.status,
      worker: rec.worker,
      messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (!isNonBlank(task)) return fail("task must be a non-empty string");
      if (!isNonBlank(prompt)) return fail("prompt must not be empty");
      for (const rec of records.values()) {
        if (rec.task === task && isOpen(rec.status)) {
          return fail("task already has an open item");
        }
      }
      const id = String(nextId++);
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
    },

    poll() {
      sweep();
      if (paused) return [];
      const waiting = [];
      for (const rec of records.values()) {
        if (rec.status === "waiting") waiting.push(snapshot(rec));
      }
      return waiting;
    },

    take(id, worker) {
      sweep();
      if (!isNonBlank(worker)) return fail("worker must be a non-empty string");
      const rec = records.get(id);
      if (!rec) return fail("unknown item");
      if (paused) return fail("queue is paused");
      if (rec.status !== "waiting") return fail(`item is ${rec.status}, not waiting`);
      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, opts) {
      sweep();
      const rec = records.get(id);
      if (!rec) return fail("unknown item");
      if (rec.worker === null || worker !== rec.worker) {
        return fail("only the worker who took this item can report on it");
      }
      if (opts !== undefined && opts !== null && typeof opts !== "object") {
        return fail("report must be an object");
      }
      const { text, outcome, key } = opts ?? {};
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasKey = key !== undefined && key !== null;

      if (hasKey && typeof key !== "string") return fail("key must be a string");
      // A repeated key is a successful no-op, whatever its contents.
      if (hasKey && rec.keys.has(key)) return { ok: true };
      if (hasText && typeof text !== "string") return fail("text must be a string");
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return fail('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) return fail("report needs text, an outcome or both");

      const at = now();
      if (hasText) rec.messages.push({ text: redact(text), at });
      // The first outcome stands; later ones are ignored without being refused.
      if (hasOutcome && rec.status === "taken") rec.status = outcome;
      if (hasKey) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = records.get(id);
      if (!rec) return fail("unknown item");
      if (rec.status !== "waiting") return fail(`item is ${rec.status}; only waiting items can be cancelled`);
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
      sweep();
      const rec = records.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```