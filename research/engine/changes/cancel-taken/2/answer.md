```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order. Each entry is [pattern, replacement].
const REDACTIONS = [
  // Private key blocks, including ones cut off before the END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?:-----)?[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],

  // JSON Web Tokens: eyJ + 8 or more chars, then two dots with a possibly empty signature.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED], // always replaced, even after a letter or digit
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],

  // AWS access key IDs: exactly 16 characters after the prefix, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Bearer values: 16 or more characters, trailing '=' replaced but not counted.
  [/\b(Bearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, "$1[REDACTED]"],

  // Authorization: Basic values.
  [/(\bAuthorization:\s*Basic\s+)[^\s"']+/gi, "$1[REDACTED]"],

  // Passwords inside URLs: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@\/]+(?=@)/gi, "$1[REDACTED]"],

  // Assignments of 8+ character values to names ending in a secret word.
  [
    /([\w.-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"'&,;]{8,}/gi,
    "$1[REDACTED]",
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of REDACTIONS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const refuse = (reason) => ({ ok: false, reason });
const nonBlank = (value) => typeof value === "string" && value.trim() !== "";
const isActive = (status) => status === "waiting" || status === "taken";

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> internal record
  let seq = 0;
  let paused = false;

  // Expires items that have waited 24 hours. Runs regardless of pause state.
  function sweep(t) {
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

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

  function add(input) {
    const { task, prompt } = input ?? {};
    const t = now();
    sweep(t);

    if (typeof task !== "string") return refuse("task must be a string");
    if (typeof prompt !== "string" || prompt.trim() === "") {
      return refuse("prompt is empty");
    }
    for (const rec of records.values()) {
      if (rec.task === task && isActive(rec.status)) {
        return refuse("task already has an active item");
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
      addedAt: t,
      seq: seq++,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...records.values()]
      .filter((rec) => rec.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(snapshot);
  }

  function take(id, worker) {
    sweep(now());
    if (paused) return refuse("queue is paused");
    if (!nonBlank(worker)) return refuse("worker name is empty");

    const rec = records.get(id);
    if (!rec) return refuse("no such item");
    if (rec.status !== "waiting") return refuse(`item is ${rec.status}`);

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, options) {
    const t = now();
    sweep(t);

    const { text = null, outcome = null, key = null } = options ?? {};

    const rec = records.get(id);
    if (!rec) return refuse("no such item");

    if (text !== null && typeof text !== "string") return refuse("text must be a string");
    if (key !== null && typeof key !== "string") return refuse("key must be a string");
    if (outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse("outcome must be done or failed");
    }

    if (rec.worker === null) return refuse("item has not been taken");
    if (rec.worker !== worker) {
      return refuse("only the worker who took this item can report on it");
    }
    if (rec.status === "cancelled") return refuse("item was cancelled");

    // A repeated key is accepted as a no-op, whatever its contents.
    if (key !== null && rec.keys.has(key)) return { ok: true };

    if (text === null && outcome === null) {
      return refuse("report needs text, an outcome or both");
    }

    if (text !== null) {
      rec.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands; later ones are ignored.
    if (outcome !== null && rec.status === "taken") {
      rec.status = outcome;
    }
    if (key !== null) rec.keys.add(key);

    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = records.get(id);
    if (!rec) return refuse("no such item");
    if (!isActive(rec.status)) return refuse(`item is already ${rec.status}`);

    rec.status = "cancelled";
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
    sweep(now());
    const rec = records.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```