```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// ---------------------------------------------------------------------------
// Redaction patterns. redact() applies them in this order so that larger
// structures (key blocks, JWTs) are removed before smaller patterns run.
// ---------------------------------------------------------------------------

// Private key blocks; a block cut off before its END line runs to the end of the text.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;

// JSON Web Tokens: eyJ + 8 or more chars, a dot, a non-empty part, a dot, and a signature that may be empty.
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens. Each one must not follow a letter or digit,
// except ghp_, which is always replaced.
const SERVICE_KEYS = [
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

// AWS access key IDs: the whole run of letters and digits must be exactly 20 characters.
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// Basic credentials after "Authorization:". The scheme and header name stay readable.
const BASIC_AUTH = /(\bAuthorization:\s*Basic\s+)\S+/gi;

// Bearer values of 16 or more characters. Trailing "=" signs are replaced but do not count.
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// Passwords in URLs: scheme://user:PASSWORD@host. Only the password is replaced.
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)([^\s\/@]+)(@)/g;

// Values of 8 or more characters assigned with = or : to names ending in a secret word.
const ASSIGNMENT =
  /(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi;

function redact(text) {
  let out = text;
  out = out.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const re of SERVICE_KEYS) out = out.replace(re, REDACTED);
  out = out.replace(AWS_KEY, REDACTED);
  out = out.replace(BASIC_AUTH, `$1${REDACTED}`);
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}$3`);
  out = out.replace(ASSIGNMENT, `$1${REDACTED}`);
  return out;
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = Date.now } = {}) {
  // Internal records are kept in insertion order, which is also oldest-first.
  // Each record has an internal `addedAt` and a `keys` Set of accepted report keys.
  const records = new Map();
  let paused = false;

  // Expire waiting items older than 24 hours. Runs at the start of every method,
  // so expiry also applies while the queue is paused. Taken items never expire.
  function sweep() {
    const t = now();
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  // Public snapshot of an item. Copies are returned so callers cannot mutate queue state.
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

  return {
    add({ task, prompt } = {}) {
      sweep();
      if (typeof task !== "string") return fail("task must be a string");
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return fail("prompt is empty");
      }
      for (const rec of records.values()) {
        if (
          rec.task === task &&
          (rec.status === "waiting" || rec.status === "taken")
        ) {
          return fail("task already has an active item");
        }
      }

      const id = randomUUID();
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
      return [...records.values()]
        .filter((rec) => rec.status === "waiting")
        .map(view);
    },

    take(id, worker) {
      sweep();
      if (paused) return fail("queue is paused");
      if (typeof worker !== "string" || worker.trim() === "") {
        return fail("worker name is empty");
      }
      const rec = records.get(id);
      if (!rec) return fail("not found");
      if (rec.status !== "waiting") return fail("item is not waiting");

      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, opts) {
      sweep();
      const { text = null, outcome = null, key = null } = opts ?? {};

      const rec = records.get(id);
      if (!rec) return fail("not found");
      // worker stays null until an item is taken, so waiting, expired and
      // cancelled items all refuse here.
      if (rec.worker === null || worker !== rec.worker) {
        return fail("only the worker who took this item can report on it");
      }
      if (text !== null && typeof text !== "string") {
        return fail("text must be a string");
      }
      if (key !== null && typeof key !== "string") {
        return fail("key must be a string");
      }
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return fail("outcome must be done or failed");
      }
      // A repeated key from an accepted report is a silent no-op.
      if (key !== null && rec.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) {
        return fail("report needs text, an outcome, or both");
      }

      const t = now();
      if (text !== null) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands. Later outcomes are ignored, not refused.
      if (outcome !== null && rec.status === "taken") {
        rec.status = outcome;
      }
      if (key !== null) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const rec = records.get(id);
      if (!rec) return fail("not found");
      if (rec.status !== "waiting") {
        return fail("only waiting items can be cancelled");
      }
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
      return rec ? view(rec) : null;
    },
  };
}
```