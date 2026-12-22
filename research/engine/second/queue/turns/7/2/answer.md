```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order. Each entry is [pattern, replacement].
const SECRET_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gi, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more characters, a dot, a second part,
  // a dot, and a signature that may be empty.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. ghp_ is replaced even after a letter or digit.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 capitals or digits after the prefix.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: 16 or more token characters, trailing '=' also replaced.
  [/(bearer[ \t]+)[A-Za-z0-9._~+\/-]{16,}=*/gi, "$1" + REDACTED],

  // Authorization: Basic values.
  [/(authorization:[ \t]*basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi, "$1" + REDACTED],

  // Passwords inside URLs: scheme://user:PASSWORD@host
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/g, "$1" + REDACTED],

  // Assigned secrets. Group 2 holds an optional quote after the name and the
  // separator, group 3 an optional opening quote or backtick. The value stops
  // at whitespace, quotes, backticks, commas, semicolons or round brackets.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key))(["'`]?[ \t]*[=:][ \t]*)(["'`]?)[^\s"'`,;()]{8,}/gi,
    "$1$2$3" + REDACTED,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isBlank = (s) => s.trim() === "";

export function createQueue({ now }) {
  const items = new Map();        // id -> internal record
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  const finish = (rec, status) => {
    rec.status = status;
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  };

  // Expires overdue waiting items. Runs at the start of every method so that
  // expiry applies even while the queue is paused.
  const sweep = (t) => {
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        finish(rec, "expired");
      }
    }
  };

  const view = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  function add(input) {
    const t = now();
    sweep(t);
    const { task, prompt } = input ?? {};
    if (typeof task !== "string") return { ok: false, reason: "task must be a string" };
    if (typeof prompt !== "string" || isBlank(prompt)) return { ok: false, reason: "prompt is empty" };
    if (activeByTask.has(task)) return { ok: false, reason: "task already queued" };

    const rec = {
      id: randomUUID(),
      seq: ++seq,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Set(),
      addedAt: t,
    };
    items.set(rec.id, rec);
    activeByTask.set(task, rec.id);
    return { ok: true, id: rec.id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    sweep(now());
    if (typeof worker !== "string" || isBlank(worker)) {
      return { ok: false, reason: "worker name is empty" };
    }
    const rec = items.get(id);
    if (!rec) return { ok: false, reason: "not found" };
    if (paused) return { ok: false, reason: "queue is paused" };
    if (rec.status !== "waiting") return { ok: false, reason: "item is not waiting" };

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, opts) {
    const t = now();
    sweep(t);
    const { text: rawText, outcome: rawOutcome, key: rawKey } = opts ?? {};
    const text = rawText ?? null;
    const outcome = rawOutcome ?? null;
    const key = rawKey ?? null;

    const rec = items.get(id);
    if (!rec) return { ok: false, reason: "not found" };
    if (typeof worker !== "string" || rec.worker !== worker) {
      return { ok: false, reason: "not the worker on this item" };
    }
    if (text !== null && typeof text !== "string") return { ok: false, reason: "text must be a string" };
    if (key !== null && typeof key !== "string") return { ok: false, reason: "key must be a string" };
    if (outcome !== null && outcome !== "done" && outcome !== "failed") {
      return { ok: false, reason: "invalid outcome" };
    }
    // A repeated key succeeds without changing anything.
    if (key !== null && rec.keys.has(key)) return { ok: true };
    if (text === null && outcome === null) return { ok: false, reason: "nothing to report" };

    if (key !== null) rec.keys.add(key);
    if (text !== null) rec.messages.push({ text: redact(text), at: t });
    // The first outcome stands; later ones only add text.
    if (outcome !== null && rec.status === "taken") finish(rec, outcome);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return { ok: false, reason: "not found" };
    if (rec.status !== "waiting") {
      return { ok: false, reason: "only a waiting item can be cancelled" };
    }
    finish(rec, "cancelled");
    return { ok: true };
  }

  function pause() {
    sweep(now());
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep(now());
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep(now());
    const rec = items.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```