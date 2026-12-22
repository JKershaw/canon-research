```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order. Private keys and JWTs go first so their contents are
// not partly matched by the later rules.
const RULES = [
  // Private key blocks, including ones cut off before their end line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g,
    REDACTED,
  ],

  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. A preceding letter or digit protects a match,
  // except for ghp_, which is always replaced.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk_live_|sk_test_|rk_live_|rk_test_)[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 characters after the prefix.
  [/(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values of 16+ characters; trailing "=" signs are replaced too.
  [/(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, "$1[REDACTED]"],

  // Basic credentials that follow "Authorization:".
  [/(\bAuthorization\s*:\s*Basic\s+)[A-Za-z0-9+\/_-]+=*/gi, "$1[REDACTED]"],

  // Passwords inside URLs: scheme://user:password@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g, "$1[REDACTED]"],

  // Assigned secrets: a name ending in a sensitive word, then = or :,
  // then a value of 8+ characters that stops at whitespace or a
  // quote, backtick, comma, semicolon or round bracket.
  [
    /((?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?\s*[=:]\s*["'`]?)[^\s"'`,;()]{8,}/gi,
    "$1[REDACTED]",
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function isNonBlank(value) {
  return typeof value === "string" && value.trim() !== "";
}

export function createQueue({ now }) {
  // Map keeps insertion order, which is add order, so poll is oldest first.
  const items = new Map();
  let paused = false;

  // Expiry is applied lazily at each call, since every method is synchronous.
  function sweep(t) {
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  function snapshot(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function isActive(item) {
    return item.status === "waiting" || item.status === "taken";
  }

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};

      if (typeof task !== "string") return { ok: false, reason: "invalid task" };
      if (typeof prompt !== "string") return { ok: false, reason: "invalid prompt" };
      if (prompt.trim() === "") return { ok: false, reason: "empty prompt" };

      for (const item of items.values()) {
        if (item.task === task && isActive(item)) {
          return { ok: false, reason: "task already active" };
        }
      }

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: t,
      });
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      const waiting = [];
      for (const item of items.values()) {
        if (item.status === "waiting") waiting.push(snapshot(item));
      }
      return waiting;
    },

    take(id, worker) {
      sweep(now());
      if (!isNonBlank(worker)) return { ok: false, reason: "invalid worker" };
      if (paused) return { ok: false, reason: "queue paused" };

      const item = items.get(id);
      if (!item) return { ok: false, reason: "unknown item" };
      if (item.status !== "waiting") return { ok: false, reason: "not waiting" };

      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);
      const { text = null, outcome = null, key = null } = opts ?? {};

      const item = items.get(id);
      if (!item) return { ok: false, reason: "unknown item" };
      if (item.worker === null || item.worker !== worker) {
        return { ok: false, reason: "not the worker" };
      }
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return { ok: false, reason: "invalid outcome" };
      }
      if (text !== null && typeof text !== "string") {
        return { ok: false, reason: "invalid text" };
      }
      if (key !== null && typeof key !== "string") {
        return { ok: false, reason: "invalid key" };
      }
      // A repeated key is accepted as a no-op, whatever its contents.
      if (key !== null && item.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) {
        return { ok: false, reason: "nothing to report" };
      }

      if (key !== null) item.keys.add(key);
      if (text !== null) item.messages.push({ text: redact(text), at: t });
      // Only the first outcome counts: it applies while the item is taken.
      if (outcome !== null && item.status === "taken") item.status = outcome;
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const item = items.get(id);
      if (!item) return { ok: false, reason: "unknown item" };
      if (item.status !== "waiting") return { ok: false, reason: "not waiting" };
      item.status = "cancelled";
      return { ok: true };
    },

    pause() {
      sweep(now());
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep(now());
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