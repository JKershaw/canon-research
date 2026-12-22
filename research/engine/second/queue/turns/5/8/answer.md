```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);
const ACTIVE = new Set(["waiting", "taken"]);

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== "string" || s.trim() === "";
const absent = (v) => v === undefined || v === null;

// Applied in order. Each replacement keeps the scheme, user name or setting
// name readable where the rules call for it, and replaces only the secret.
const REDACTION_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    () => REDACTED,
  ],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, part, dot, possibly empty signature.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, () => REDACTED],

  // Service keys and tokens. ghp_ is always replaced; the others are left alone
  // when they directly follow a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, () => REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix.
  [/(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, () => REDACTED],

  // Bearer values: 16+ token characters, then any trailing '=' signs.
  [/(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, (m, p) => p + REDACTED],

  // Authorization: Basic values.
  [/(\bAuthorization:\s*Basic\s+)[^\s"'`,;]+/gi, (m, p) => p + REDACTED],

  // Passwords inside URLs: scheme://user:password@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g, (m, p) => p + REDACTED],

  // Assignments of 8+ characters to names ending in password, passwd, secret,
  // token, or an API, access, private or secret key. Optional quotes around the
  // name and value are kept.
  [
    /((?:password|passwd|secret|token|api[_\-. ]?key|access[_\-. ]?key|private[_\-. ]?key|secret[_\-. ]?key)["']?\s*[=:]\s*["']?)[^\s"'&,;]{8,}/gi,
    (m, p) => p + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [re, replace] of REDACTION_RULES) {
    out = out.replace(re, replace);
  }
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record, in add order
  let paused = false;

  // Expiry is applied lazily at the start of every call, so it holds even
  // while the queue is paused.
  function expire() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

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

  function add(options) {
    expire();
    const { task, prompt } = options ?? {};
    if (typeof task !== "string") return refuse("task must be a string");
    if (typeof prompt !== "string" || prompt.trim() === "") return refuse("empty prompt");
    for (const item of items.values()) {
      if (item.task === task && ACTIVE.has(item.status)) {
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
      addedAt: now(),
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    expire();
    if (paused) return [];
    const out = [];
    for (const item of items.values()) {
      if (item.status === "waiting") out.push(view(item));
    }
    return out;
  }

  function take(id, worker) {
    expire();
    if (isBlank(worker)) return refuse("worker name required");
    if (paused) return refuse("paused");
    const item = items.get(id);
    if (!item) return refuse("unknown item");
    if (item.status !== "waiting") return refuse("not waiting");
    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, options) {
    expire();
    const { text = null, outcome = null, key = null } = options ?? {};
    const item = items.get(id);
    if (!item) return refuse("unknown item");
    if (item.worker === null || worker !== item.worker) return refuse("not the worker");
    if (!absent(outcome) && !OUTCOMES.has(outcome)) return refuse("invalid outcome");
    if (!absent(text) && typeof text !== "string") return refuse("invalid text");
    if (!absent(key) && typeof key !== "string") return refuse("invalid key");

    // A repeated key is a no-op, even if the contents differ.
    if (!absent(key) && item.keys.has(key)) return { ok: true };

    if (absent(text) && absent(outcome)) return refuse("nothing to report");

    if (!absent(text)) {
      item.messages.push({ text: redact(text), at: now() });
    }
    // The first outcome stands. Later ones are ignored, not refused.
    if (!absent(outcome) && item.status === "taken") {
      item.status = outcome;
    }
    if (!absent(key)) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    expire();
    const item = items.get(id);
    if (!item) return refuse("unknown item");
    if (item.status !== "waiting") return refuse("not waiting");
    item.status = "cancelled";
    return { ok: true };
  }

  function pause() {
    expire();
    paused = true;
    return { ok: true };
  }

  function resume() {
    expire();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    expire();
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```