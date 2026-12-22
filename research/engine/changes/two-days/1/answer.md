```javascript
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 48 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Private key blocks, including ones cut off before their END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*?PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*?PRIVATE KEY-----|$)/gi;

// JSON Web Tokens: eyJ + 8 or more chars, dot, part, dot, possibly empty signature.
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

// Service keys and tokens that are replaced even after a letter or digit.
const ALWAYS_SERVICE_KEYS = [/ghp_[A-Za-z0-9_]+/g];

// Service keys and tokens that are left alone when directly after a letter or digit.
const BOUNDED_SERVICE_KEYS = [
  /(?<![A-Za-z0-9])gh[osur]_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

// AWS access key IDs: exactly 16 capital letters or digits after the prefix.
const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// Bearer values: 16+ token characters, trailing = signs replaced too.
const BEARER = /(?<![A-Za-z0-9])(Bearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/g;

// Basic credentials after "Authorization:".
const AUTH_BASIC = /(Authorization:[ \t]*Basic[ \t]+)\S+/g;

// Passwords inside URLs: scheme://user:password@host
const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g;

// Values of 8+ characters assigned to names ending in a secret-like word.
const ASSIGNMENT =
  /([A-Za-z0-9_.-]*(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*["']?)[^\s"'&;,]{8,}/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  out = out.replace(JWT, REDACTED);
  for (const re of ALWAYS_SERVICE_KEYS) out = out.replace(re, REDACTED);
  for (const re of BOUNDED_SERVICE_KEYS) out = out.replace(re, REDACTED);
  out = out.replace(AWS_KEY, REDACTED);
  out = out.replace(BEARER, `$1${REDACTED}`);
  out = out.replace(AUTH_BASIC, `$1${REDACTED}`);
  out = out.replace(URL_PASSWORD, `$1${REDACTED}`);
  out = out.replace(ASSIGNMENT, `$1${REDACTED}`);
  return out;
}

const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> internal record
  const activeByTask = new Map(); // task -> id of its waiting or taken item
  let seq = 0;
  let paused = false;

  function release(rec) {
    if (activeByTask.get(rec.task) === rec.id) activeByTask.delete(rec.task);
  }

  function sweep(t) {
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= EXPIRY_MS) {
        rec.status = "expired";
        release(rec);
      }
    }
  }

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

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      sweep(now());
      if (typeof task !== "string") return fail("task must be a string");
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return fail("prompt is empty");
      }
      if (activeByTask.has(task)) return fail("task already has an active item");

      const id = randomUUID();
      const rec = {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        seq: seq++,
        keys: new Set(),
      };
      items.set(id, rec);
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep(now());
      if (paused) return [];
      return [...items.values()]
        .filter((rec) => rec.status === "waiting")
        .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
        .map(view);
    },

    take(id, worker) {
      sweep(now());
      if (typeof worker !== "string" || worker.trim() === "") {
        return fail("worker name is empty");
      }
      const rec = items.get(id);
      if (!rec) return fail("unknown item");
      if (paused) return fail("queue is paused");
      if (rec.status !== "waiting") return fail("item is not waiting");

      rec.status = "taken";
      rec.worker = worker;
      return { ok: true, item: view(rec) };
    },

    report(id, worker, options) {
      const t = now();
      sweep(t);
      const { text = null, outcome = null, key = null } = options ?? {};

      const rec = items.get(id);
      if (!rec) return fail("unknown item");
      if (rec.worker === null || typeof worker !== "string" || worker !== rec.worker) {
        return fail("only the worker who took this item can report on it");
      }
      if (text !== null && typeof text !== "string") return fail("text must be a string");
      if (key !== null && typeof key !== "string") return fail("key must be a string");
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return fail("outcome must be \"done\" or \"failed\"");
      }
      // A repeated key is a no-op, checked before the content requirement.
      if (key !== null && rec.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) {
        return fail("report needs text or an outcome");
      }

      if (text !== null) {
        rec.messages.push({ text: redact(text), at: t });
      }
      // The first outcome stands; later ones are ignored, not refused.
      if (outcome !== null && rec.status === "taken") {
        rec.status = outcome;
        release(rec);
      }
      if (key !== null) rec.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep(now());
      const rec = items.get(id);
      if (!rec) return fail("unknown item");
      if (rec.status !== "waiting") return fail("only a waiting item can be cancelled");

      rec.status = "cancelled";
      release(rec);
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
      sweep(now());
      const rec = items.get(id);
      return rec ? view(rec) : null;
    },
  };
}
```