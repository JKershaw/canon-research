```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order. Private keys and JWTs come first so their contents are
// removed whole before the shorter token rules run.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],

  // JSON Web Tokens: eyJ + 8 or more chars, a dot, a part, a dot, and a possibly empty signature.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Bearer values of 16+ characters. Trailing '=' padding is replaced too.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, `$1${REDACTED}`],

  // Basic authorization values. A bare "Basic" is left alone.
  [/(\bAuthorization\s*:\s*Basic\s+)\S+/gi, `$1${REDACTED}`],

  // Passwords inside URLs. The scheme and user name stay readable.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+@/g, `$1${REDACTED}@`],

  // Values of 8+ characters assigned with = or : to names ending in
  // password, passwd, secret, token, or an API/access/private/secret key.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)["']?\s*[=:]\s*["']?)[^\s"'&;,]{8,}/gi,
    `$1${REDACTED}`,
  ],

  // Service keys and tokens. ghp_ is always replaced, so it has no
  // letter/digit lookbehind. Every other prefix must not follow a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])gh[ousr]_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix,
  // and not part of a longer run of letters or digits.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => s.trim() === "";

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue needs a now() function");
  }

  // Items are kept in insertion order, which is also the order they were added.
  const items = new Map();
  let paused = false;

  // Expiry is applied lazily, before every operation, so it holds even while paused.
  const sweep = () => {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  };

  // Callers get copies, so they cannot change internal state.
  const view = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  return {
    add(input) {
      sweep();
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is empty");

      for (const item of items.values()) {
        if (
          item.task === task &&
          (item.status === "waiting" || item.status === "taken")
        ) {
          return refuse("task already has an open item");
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
        addedAt: now(),
        reportKeys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((item) => item.status === "waiting")
        .sort((a, b) => a.addedAt - b.addedAt)
        .map((item) => view(item));
    },

    take(id, worker) {
      sweep();
      if (typeof worker !== "string" || isBlank(worker)) {
        return refuse("worker name is empty");
      }
      if (paused) return refuse("queue is paused");
      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);

      item.status = "taken";
      item.worker = worker;
      return { ok: true, item: view(item) };
    },

    report(id, worker, input) {
      sweep();
      const { text = null, outcome = null, key = null } = input ?? {};

      // Validate the shape first. An invalid outcome is refused even when the key is a repeat.
      if (text !== null && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (key !== null && typeof key !== "string") {
        return refuse("key must be a string");
      }
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return refuse("outcome must be done or failed");
      }

      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (item.worker === null) return refuse("item has not been taken");
      if (worker !== item.worker) {
        return refuse("only the worker that took the item can report");
      }

      // A repeated key changes nothing and is not an error.
      if (key !== null && item.reportKeys.has(key)) return { ok: true };

      if (text === null && outcome === null) {
        return refuse("report needs text or an outcome");
      }

      const at = now();
      if (text !== null) {
        item.messages.push({ text: redact(text), at });
      }
      // The first outcome stands. Only a taken item can take one.
      if (outcome !== null && item.status === "taken") {
        item.status = outcome;
      }
      if (key !== null) item.reportKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const item = items.get(id);
      if (!item) return refuse("no such item");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);

      item.status = "cancelled";
      return { ok: true };
    },

    pause() {
      sweep();
      paused = true;
      return { ok: true };
    },

    resume() {
      sweep();
      paused = false;
      return { ok: true };
    },

    get(id) {
      sweep();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```