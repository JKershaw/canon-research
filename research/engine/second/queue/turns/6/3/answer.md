```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const MARK = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential patterns, applied in order. Each entry is [pattern, replacer].
const CREDENTIALS = [
  // Private key blocks, including blocks cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    () => MARK,
  ],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, second part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, () => MARK],

  // Service keys and tokens. ghp_ is always replaced; the others only
  // when they do not come straight after a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, () => MARK],
  [/(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g, () => MARK],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, () => MARK],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, () => MARK],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, () => MARK],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, () => MARK],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, () => MARK],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, () => MARK],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix.
  [/(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, () => MARK],

  // Bearer values: keep the scheme, replace the value and any trailing "=".
  [/(\bbearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, (_, head) => head + MARK],

  // Authorization: Basic values: keep the header and scheme, replace the value.
  [/(\bauthorization:\s*basic\s+)[A-Za-z0-9+\/_-]+=*/gi, (_, head) => head + MARK],

  // Passwords inside URLs: keep scheme and user name, replace the password.
  [/([a-z][a-z0-9+.-]*:\/\/[^\/\s:@]*:)[^\/\s@]+(?=@)/gi, (_, head) => head + MARK],

  // Assignments to names ending in password, passwd, secret, token, or
  // an API, access, private or secret key. Covers name=value, name: value,
  // and "name": "value" (quote marks are kept).
  [
    /((?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key))(["']?[ \t]*[=:][ \t]*["']?)[^\s"'`,;()]{8,}/gi,
    (_, name, sep) => name + sep + MARK,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replace] of CREDENTIALS) {
    out = out.replace(pattern, replace);
  }
  return out;
}

export function createQueue({ now }) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue needs a now() function");
  }

  const items = new Map();
  let seq = 0;
  let paused = false;

  // Reads the clock and expires any waiting item that is a day old.
  // Runs at the start of every method, so it applies even while paused.
  function clock() {
    const t = now();
    for (const r of items.values()) {
      if (r.status === "waiting" && t - r.addedAt >= DAY_MS) {
        r.status = "expired";
      }
    }
    return t;
  }

  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  const isBlank = (s) => s.trim() === "";
  const isActive = (s) => s === "waiting" || s === "taken";

  return {
    add(input) {
      const t = clock();
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") {
        return { ok: false, reason: "task must be a string" };
      }
      if (typeof prompt !== "string" || isBlank(prompt)) {
        return { ok: false, reason: "prompt is empty" };
      }
      for (const r of items.values()) {
        if (r.task === task && isActive(r.status)) {
          return { ok: false, reason: "task already queued" };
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
        addedAt: t,
        seq: seq++,
        keys: new Set(),
      });
      return { ok: true, id };
    },

    poll() {
      clock();
      if (paused) return [];
      return [...items.values()]
        .filter((r) => r.status === "waiting")
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(snapshot);
    },

    take(id, worker) {
      clock();
      if (typeof worker !== "string" || isBlank(worker)) {
        return { ok: false, reason: "worker name is empty" };
      }
      if (paused) {
        return { ok: false, reason: "queue is paused" };
      }
      const r = items.get(id);
      if (!r) return { ok: false, reason: "not found" };
      if (r.status !== "waiting") {
        return { ok: false, reason: "item is not waiting" };
      }
      r.status = "taken";
      r.worker = worker;
      return { ok: true, item: snapshot(r) };
    },

    report(id, worker, opts) {
      const t = clock();
      const { text = null, outcome = null, key = null } = opts ?? {};
      const r = items.get(id);

      if (!r) return { ok: false, reason: "not found" };
      if (r.worker === null) {
        return { ok: false, reason: "item has not been taken" };
      }
      if (worker !== r.worker) {
        return { ok: false, reason: "only the worker who took the item can report" };
      }
      if (text !== null && typeof text !== "string") {
        return { ok: false, reason: "text must be a string" };
      }
      if (key !== null && typeof key !== "string") {
        return { ok: false, reason: "key must be a string" };
      }
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return { ok: false, reason: "outcome must be done or failed" };
      }
      // A repeated key is accepted and changes nothing.
      if (key !== null && r.keys.has(key)) {
        return { ok: true };
      }
      if (text === null && outcome === null) {
        return { ok: false, reason: "report needs text or an outcome" };
      }

      if (text !== null) {
        r.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later ones are ignored.
      if (outcome !== null && r.status === "taken") {
        r.status = outcome;
      }
      if (key !== null) {
        r.keys.add(key);
      }
      return { ok: true };
    },

    cancel(id) {
      clock();
      const r = items.get(id);
      if (!r) return { ok: false, reason: "not found" };
      if (r.status !== "waiting") {
        return { ok: false, reason: "item is not waiting" };
      }
      r.status = "cancelled";
      return { ok: true };
    },

    pause() {
      clock();
      paused = true;
      return { ok: true };
    },

    resume() {
      clock();
      paused = false;
      return { ok: true };
    },

    get(id) {
      clock();
      const r = items.get(id);
      return r ? snapshot(r) : null;
    },
  };
}
```