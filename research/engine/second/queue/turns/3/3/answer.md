```javascript
// work-queue.js
// An in-memory queue of prompts for coding agents, plus a record of what each
// worker reported back. Every method is synchronous. Methods that can refuse
// return { ok: false, reason } instead of throwing.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// ---------------------------------------------------------------------------
// Credential redaction. Only the secret is replaced. Surrounding text, auth
// schemes, user names and setting names stay readable.
// ---------------------------------------------------------------------------

// PEM private key blocks, including ones cut off before their END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?:-{1,5}[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)|$)/gi;

// JSON Web Tokens: "eyJ" plus 8 or more characters, a dot, a part, a dot,
// and a signature that may be empty.
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens. A key directly after a letter or digit is left
// alone, except ghp_ tokens, which are always replaced (so the first pattern
// has no lookbehind).
const SERVICE_KEYS = [
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
  // AWS access key IDs: exactly 16 more capitals or digits, not part of a longer run.
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
];

// "Authorization: Basic <value>". The value is everything after the scheme.
const BASIC_AUTH = /(\bAuthorization:\s*Basic\s+)[^\s"'<>]+/gi;

// "Bearer <value>" where the value is 16 or more token characters.
const BEARER = /(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi;

// Passwords in URLs: scheme://user:PASSWORD@host
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/?#@]*:)[^\s\/?#@]+(?=@)/g;

// Name ending in a secret-like word, assigned with = or : to 8 or more characters.
// Optional quotes around the name and value are kept.
const SECRET_ASSIGNMENT =
  /((?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s"'<>()[\]{}&,;@]{8,}/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED).replace(JWT, REDACTED);
  for (const re of SERVICE_KEYS) out = out.replace(re, REDACTED);
  const keepHead = (_match, head) => head + REDACTED;
  return out
    .replace(BASIC_AUTH, keepHead)
    .replace(BEARER, keepHead)
    .replace(URL_PASSWORD, keepHead)
    .replace(SECRET_ASSIGNMENT, keepHead);
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") throw new TypeError("now must be a function");

  const items = new Map();        // id -> record, every item ever added
  const waiting = new Map();      // id -> record, items still waiting
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  const refuse = (reason) => ({ ok: false, reason });

  // Moves an item to a final status and frees its task.
  function finish(rec, status) {
    rec.status = status;
    waiting.delete(rec.id);
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  // Expires waiting items that have waited 24 hours. Runs on every call,
  // whether or not the queue is paused. Taken items are never in `waiting`,
  // so they never expire.
  function sweep(t) {
    for (const rec of waiting.values()) {
      if (t - rec.addedAt >= DAY_MS) finish(rec, "expired");
    }
  }

  // Returns a copy so callers cannot change internal state.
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

  return {
    add(input) {
      const t = now();
      sweep(t);
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string" || prompt.trim() === "")
        return refuse("prompt must not be blank");
      if (activeByTask.has(task)) return refuse("task already has an active item");

      seq += 1;
      const id = String(seq);
      const rec = {
        id,
        seq,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: t,
        keys: new Set(),
      };
      items.set(id, rec);
      waiting.set(id, rec);
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...waiting.values()]
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map((rec) => snapshot(rec));
    },

    take(id, worker) {
      sweep(now());
      if (typeof worker !== "string" || worker.trim() === "")
        return refuse("worker name must not be blank");
      if (paused) return refuse("queue is paused");
      const rec = items.get(id);
      if (!rec) return refuse("no such item");
      if (rec.status !== "waiting") return refuse("item is not waiting");
      waiting.delete(id);
      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: snapshot(rec) };
    },

    report(id, worker, opts) {
      const t = now();
      sweep(t);
      const { text = null, outcome = null, key = null } = opts ?? {};
      if (text !== null && typeof text !== "string")
        return refuse("text must be a string");
      if (key !== null && typeof key !== "string")
        return refuse("key must be a string");
      if (outcome !== null && !OUTCOMES.has(outcome))
        return refuse('outcome must be "done" or "failed"');
      if (text === null && outcome === null)
        return refuse("report needs text or an outcome");

      const rec = items.get(id);
      if (!rec) return refuse("no such item");
      if (rec.worker === null || rec.worker !== worker)
        return refuse("only the worker who took the item can report on it");

      // A repeated key is accepted as a no-op.
      if (key !== null && rec.keys.has(key)) return { ok: true };

      if (text !== null) rec.messages.push({ text: redact(text), at: t });
      // Only the first outcome counts: once the item has finished, later outcomes are ignored.
      if (outcome !== null && rec.status === "taken") finish(rec, outcome);
      if (key !== null) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = items.get(id);
      if (!rec) return refuse("no such item");
      if (rec.status !== "waiting")
        return refuse("only waiting items can be cancelled");
      finish(rec, "cancelled");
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
      const rec = items.get(id);
      return rec ? snapshot(rec) : null;
    },
  };
}
```