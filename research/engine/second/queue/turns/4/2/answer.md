```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const ACTIVE = new Set(["waiting", "taken"]);

// Applied in order. Each entry is [pattern, replacement].
const SECRET_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],
  // Passwords inside URLs: keep scheme and user name, replace the password.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\/\s:@]*:)[^\/\s@]+@/g, `$1${REDACTED}@`],
  // Values after "Authorization: Basic".
  [/(\bAuthorization:\s*Basic\s+)\S+/gi, `$1${REDACTED}`],
  // Values of 16+ characters after "Bearer"; trailing = signs are included in the replacement.
  [/(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi, `$1${REDACTED}`],
  // Values of 8+ characters assigned with = or : to a name ending in a secret word.
  [
    /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|api[_ -]?key|access[_ -]?key|private[_ -]?key|secret[_ -]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s"',;&]{8,}/gi,
    `$1${REDACTED}`,
  ],
  // Service keys and tokens. The ghp_ prefix is replaced even after a letter or digit.
  [
    /(?:ghp_[A-Za-z0-9_]+|(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+)/g,
    REDACTED,
  ],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // AWS access key IDs: exactly 16 characters, not part of a longer run.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of SECRET_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now } = {}) {
  const clock = typeof now === "function" ? now : () => Date.now();
  const records = new Map(); // id -> internal record, in insertion order
  let seq = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });
  const isBlank = (s) => s.trim() === "";

  // Marks waiting items as expired once they are 24 hours old.
  // Runs at the start of every method, so it applies even while paused.
  function sweep() {
    const t = clock();
    for (const rec of records.values()) {
      if (rec.status === "waiting" && t - rec.createdAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  // Public snapshot of an item, so callers cannot mutate internal state.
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

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (typeof task !== "string") return refuse("task must be a string");
    if (typeof prompt !== "string") return refuse("prompt must be a string");
    if (isBlank(prompt)) return refuse("prompt is empty");
    for (const rec of records.values()) {
      if (rec.task === task && ACTIVE.has(rec.status)) {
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
      createdAt: clock(),
      seq: ++seq,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...records.values()]
      .filter((rec) => rec.status === "waiting")
      .sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse("unknown item");
    if (typeof worker !== "string" || isBlank(worker)) {
      return refuse("worker name is empty");
    }
    if (paused) return refuse("queue is paused");
    if (rec.status !== "waiting") return refuse("item is not waiting");
    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: view(rec) };
  }

  function report(id, worker, options) {
    sweep();
    const { text = null, outcome = null, key = null } = options ?? {};

    if (text !== null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    if (key !== null && typeof key !== "string") {
      return refuse("key must be a string");
    }
    if (outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse("outcome must be done or failed");
    }

    const rec = records.get(id);
    if (!rec) return refuse("unknown item");
    if (rec.worker === null) return refuse("item has not been taken");
    if (worker !== rec.worker) return refuse("item was taken by another worker");

    // A repeated key is accepted silently and changes nothing.
    if (key !== null && rec.keys.has(key)) return { ok: true };

    if (text === null && outcome === null) {
      return refuse("report needs text or outcome");
    }

    const at = clock();
    if (text !== null) {
      rec.messages.push({ text: redact(text), at });
    }
    // The first outcome stands; later ones are ignored without refusal.
    if (outcome !== null && rec.status === "taken") {
      rec.status = outcome;
    }
    if (key !== null) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = records.get(id);
    if (!rec) return refuse("unknown item");
    if (rec.status !== "waiting") {
      return refuse("only waiting items can be cancelled");
    }
    rec.status = "cancelled";
    return { ok: true };
  }

  function pause() {
    paused = true;
    sweep();
    return { ok: true };
  }

  function resume() {
    paused = false;
    sweep();
    return { ok: true };
  }

  function get(id) {
    sweep();
    const rec = records.get(id);
    return rec ? view(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```