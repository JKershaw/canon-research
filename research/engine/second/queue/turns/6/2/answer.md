```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential rules, applied in order. Each entry is [pattern, replacer].
const SECRET_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    () => REDACTED,
  ],

  // JSON Web Tokens: eyJ + 8 or more chars, dot, part, dot, signature (may be empty).
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, () => REDACTED],

  // ghp_ is replaced even when it follows a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, () => REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, () => REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, () => REDACTED],

  // AWS access key IDs: exactly 16 characters after the prefix, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, () => REDACTED],

  // Passwords inside URLs: keep scheme and user name, replace the password.
  [
    /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@"\x60]*:)[^\s\/@"\x60]+(?=@)/g,
    (match, head) => head + REDACTED,
  ],

  // Authorization: Basic values.
  [
    /(Authorization:[ \t]*Basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi,
    (match, head) => head + REDACTED,
  ],

  // Bearer values of 16 or more characters, not counting trailing '='.
  [
    /\b(Bearer[ \t]+)([^\s"\x60,;()]+)/gi,
    (match, head, value) =>
      value.replace(/=+$/, "").length >= 16 ? head + REDACTED : match,
  ],

  // Assignments to names ending in password, passwd, secret, token, or an API,
  // access, private or secret key. Values of 8 or more characters are replaced.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[_.-]?key)["\x60']?[ \t]*[=:][ \t]*["\x60']?)[^\s"\x60,;()]{8,}/gi,
    (match, head) => head + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacer] of SECRET_RULES) {
    out = out.replace(pattern, replacer);
  }
  return out;
}

const isName = (value) => typeof value === "string" && value.trim() !== "";
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now = Date.now } = {}) {
  // Insertion order is add order, so iterating gives oldest first.
  const items = new Map();
  // task string -> id of its single waiting or taken item.
  const activeByTask = new Map();
  let paused = false;

  function release(item) {
    if (activeByTask.get(item.task) === item.id) {
      activeByTask.delete(item.task);
    }
  }

  function sweep() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && time - item.addedAt >= DAY_MS) {
        item.status = "expired";
        release(item);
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

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== "string") return refuse("invalid task");
    if (typeof prompt !== "string") return refuse("invalid prompt");
    if (prompt.trim() === "") return refuse("empty prompt");
    if (activeByTask.has(task)) return refuse("task already queued");

    const id = randomUUID();
    const item = {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      keys: new Set(),
    };
    items.set(id, item);
    activeByTask.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    const waiting = [];
    for (const item of items.values()) {
      if (item.status === "waiting") waiting.push(view(item));
    }
    return waiting;
  }

  function take(id, worker) {
    sweep();
    if (paused) return refuse("paused");
    if (!isName(worker)) return refuse("invalid worker");
    const item = items.get(id);
    if (!item) return refuse("not found");
    if (item.status !== "waiting") return refuse("not waiting");

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: view(item) };
  }

  function report(id, worker, options) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("not found");
    if (!isName(worker)) return refuse("invalid worker");
    if (item.worker === null || item.worker !== worker) {
      return refuse("not the worker");
    }

    const { text = null, outcome = null, key = null } = options ?? {};
    if (text !== null && typeof text !== "string") return refuse("invalid text");
    if (key !== null && typeof key !== "string") return refuse("invalid key");
    if (outcome !== null && !OUTCOMES.has(outcome)) {
      return refuse("invalid outcome");
    }

    // A repeated key is accepted as a no-op, whatever its contents.
    if (key !== null && item.keys.has(key)) return { ok: true };

    if (text === null && outcome === null) {
      return refuse("nothing to report");
    }

    if (text !== null) {
      item.messages.push({ text: redact(text), at: now() });
    }

    // The first outcome stands; later ones are ignored.
    if (outcome !== null && item.status === "taken") {
      item.status = outcome;
      release(item);
    }

    if (key !== null) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("not found");
    if (item.status !== "waiting") return refuse("not waiting");

    item.status = "cancelled";
    release(item);
    return { ok: true };
  }

  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep();
    const item = items.get(id);
    return item ? view(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```