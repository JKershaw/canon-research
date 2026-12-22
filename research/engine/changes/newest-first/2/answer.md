```js
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Applied in order. Private keys and JWTs go first so their contents are not
// partially rewritten by the later rules.
const CREDENTIAL_RULES = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens: eyJ + 8 or more characters, then two dots and a signature that may be empty.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens. ghp_ is always replaced; the rest are left alone
  // when they come straight after a letter or digit.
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

  // Bearer values: 16 or more token characters. Trailing = signs are replaced too.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}={0,}/gi, `$1${REDACTED}`],

  // Authorization: Basic values. The scheme and header name stay readable.
  [/(Authorization:\s*Basic\s+)\S+/gi, `$1${REDACTED}`],

  // Passwords inside URLs. The scheme and user name stay readable.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\/\s:@]*:)[^\/\s@]+@/g, `$1${REDACTED}@`],

  // Values of 8+ characters assigned with = or : to a name ending in a secret word.
  [
    /((?<![A-Za-z0-9_.-])[A-Za-z0-9_.-]*?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*["']?)[^\s"',;&]{8,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of CREDENTIAL_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function createQueue({ now = Date.now } = {}) {
  // id -> internal record. Public snapshots are built from these.
  const items = new Map();
  // task -> id of its single waiting or taken item.
  const activeByTask = new Map();
  let seq = 0;
  let paused = false;

  function finish(record, status) {
    record.status = status;
    if (activeByTask.get(record.task) === record.id) {
      activeByTask.delete(record.task);
    }
  }

  // Expiry is applied lazily on every call, so it holds even while paused.
  function sweep() {
    const t = now();
    for (const record of items.values()) {
      if (record.status === "waiting" && t - record.addedAt >= DAY_MS) {
        finish(record, "expired");
      }
    }
  }

  function snapshot(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      sweep();
      if (typeof task !== "string") return { ok: false, reason: "invalid task" };
      if (typeof prompt !== "string" || prompt.trim() === "") {
        return { ok: false, reason: "empty prompt" };
      }
      if (activeByTask.has(task)) return { ok: false, reason: "task already queued" };

      const id = randomUUID();
      items.set(id, {
        id,
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: now(),
        seq: ++seq,
        keys: new Set(),
      });
      activeByTask.set(task, id);
      return { ok: true, id };
    },

    poll() {
      sweep();
      if (paused) return [];
      return [...items.values()]
        .filter((r) => r.status === "waiting")
        .sort((a, b) => b.seq - a.seq)
        .map(snapshot);
    },

    take(id, worker) {
      if (typeof worker !== "string" || worker.trim() === "") {
        return { ok: false, reason: "invalid worker" };
      }
      sweep();
      if (paused) return { ok: false, reason: "paused" };
      const record = items.get(id);
      if (!record) return { ok: false, reason: "not found" };
      if (record.status !== "waiting") return { ok: false, reason: "not waiting" };

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, options) {
      const { text = null, outcome = null, key = null } = options ?? {};
      sweep();
      const record = items.get(id);
      if (!record) return { ok: false, reason: "not found" };
      if (record.worker === null || worker !== record.worker) {
        return { ok: false, reason: "not the worker" };
      }
      if (text !== null && typeof text !== "string") {
        return { ok: false, reason: "invalid text" };
      }
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return { ok: false, reason: "invalid outcome" };
      }
      if (key !== null && typeof key !== "string") {
        return { ok: false, reason: "invalid key" };
      }
      // A repeated key is a no-op, even if the contents differ.
      if (key !== null && record.keys.has(key)) return { ok: true };
      if (text === null && outcome === null) {
        return { ok: false, reason: "nothing to report" };
      }

      if (text !== null) {
        record.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands; later ones are ignored.
      if (outcome !== null && record.status === "taken") {
        finish(record, outcome);
      }
      if (key !== null) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      sweep();
      const record = items.get(id);
      if (!record) return { ok: false, reason: "not found" };
      if (record.status !== "waiting") return { ok: false, reason: "not waiting" };
      finish(record, "cancelled");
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
      const record = items.get(id);
      return record ? snapshot(record) : null;
    },
  };
}
```