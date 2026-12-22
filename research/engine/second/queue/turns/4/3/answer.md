```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Credential rules, applied in order. Each entry is [pattern, replacement].
// Lookbehinds stop service keys and AWS keys from matching inside a longer
// run of letters or digits. The ghp_ rule omits the lookbehind on purpose.
const NAMED_SECRET_ASSIGNMENT =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"'&;,]{8,}/gi;

const CREDENTIAL_RULES = [
  // Private key blocks, including ones cut off before the END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, second part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho|ghu|ghs|ghr)_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 capitals/digits, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: 16+ token characters, trailing "=" also replaced (not counted).
  [/(\bBearer\s+)[A-Za-z0-9\-._~+/]{16,}=*/gi, `$1${REDACTED}`],

  // Authorization: Basic values.
  [/(Authorization:\s*Basic\s+)\S+/gi, `$1${REDACTED}`],

  // Passwords inside URLs: scheme://user:PASSWORD@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:)[^\s@/]+(?=@)/gi, `$1${REDACTED}`],

  // Named secrets assigned with = or : (value must be 8+ characters).
  [NAMED_SECRET_ASSIGNMENT, `$1${REDACTED}`],
];

function redact(text) {
  return CREDENTIAL_RULES.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const items = new Map(); // id -> internal item
  let seq = 0;
  let paused = false;

  const LIVE = new Set(["waiting", "taken"]);

  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  // Returns a copy so callers cannot change internal state.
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

  function find(id) {
    return typeof id === "string" ? items.get(id) ?? null : null;
  }

  function refuse(reason) {
    return { ok: false, reason };
  }

  return {
    add(args) {
      sweep();
      const { task, prompt } = args ?? {};

      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return refuse("prompt must not be blank");
      }
      for (const item of items.values()) {
        if (item.task === task && LIVE.has(item.status)) {
          return refuse("task already has an active item");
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
        addedAt: now(),
        seq: ++seq,
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((item) => item.status === "waiting")
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(view);
    },

    take(id, worker) {
      sweep();
      const item = find(id);
      if (!item) return refuse("unknown item");
      if (typeof worker !== "string" || worker.trim() === "") {
        return refuse("worker name must not be blank");
      }
      if (paused) return refuse("queue is paused");
      if (item.status !== "waiting") return refuse("item is not waiting");

      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, options) {
      sweep();
      const item = find(id);
      if (!item) return refuse("unknown item");
      if (typeof worker !== "string" || item.worker === null || worker !== item.worker) {
        return refuse("only the worker who took the item can report");
      }
      if (options === null || typeof options !== "object") {
        return refuse("report must be an object");
      }

      const text = options.text ?? null;
      const outcome = options.outcome ?? null;
      const key = options.key ?? null;

      if (text !== null && typeof text !== "string") return refuse("text must be a string");
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return refuse("outcome must be \"done\" or \"failed\"");
      }
      if (key !== null && typeof key !== "string") return refuse("key must be a string");

      // A repeated key is a no-op, even if the contents differ.
      if (key !== null && item.keys.has(key)) return { ok: true };

      if (text === null && outcome === null) {
        return refuse("report needs text, an outcome, or both");
      }

      const at = now();
      if (text !== null) {
        item.messages.push({ text: redact(text), at });
      }
      // The first outcome stands; only a taken item can change status.
      if (outcome !== null && item.status === "taken") {
        item.status = outcome;
      }
      if (key !== null) item.keys.add(key);

      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = find(id);
      if (!item) return refuse("unknown item");
      if (item.status !== "waiting") return refuse("only a waiting item can be cancelled");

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
      sweep();
      const item = find(id);
      return item ? view(item) : null;
    },
  };
}
```