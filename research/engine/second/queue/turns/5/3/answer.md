```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const REDACTED = "[REDACTED]";

// Applied in order. Private keys and JWTs go first so their contents are never
// partially matched by the narrower rules that follow.
const CREDENTIAL_RULES = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, REDACTED],
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],

  // Service keys and tokens.
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],

  // Passwords inside URLs: keep scheme and user name, replace the password.
  [/((?:[a-z][a-z0-9+.-]*):\/\/[^\s:\/@]*:)[^\s\/@]+@/gi, "$1[REDACTED]@"],

  // Authorization values: keep the scheme word, replace the secret.
  [/(\bBearer[ \t]+)[A-Za-z0-9._~+\/-]{16,}=*/gi, "$1[REDACTED]"],
  [/(\bAuthorization:[ \t]*Basic[ \t]+)[A-Za-z0-9+\/=._~-]+/gi, "$1[REDACTED]"],

  // Secret-looking assignments: keep the name and operator, replace the value.
  [
    /([\w.-]*?(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?[ \t]*[=:][ \t]*)(?:(["'])([^\r\n]{8,}?)\2|([^\s"'`,;&]{8,}))/gi,
    (_match, prefix, quote) => (quote ? `${prefix}${quote}${REDACTED}${quote}` : `${prefix}${REDACTED}`),
  ],
];

function redact(text) {
  let out = text;
  for (const [pattern, replacement] of CREDENTIAL_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

const isBlank = (s) => s.trim() === "";
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map();
  let seq = 0;
  let paused = false;

  const isActive = (status) => status === "waiting" || status === "taken";

  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  function snapshot(item) {
    return {
      id: item.id,
      task: item.task,
      prompt: item.prompt,
      status: item.status,
      worker: item.worker,
      messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function waitingOldestFirst() {
    return [...items.values()]
      .filter((item) => item.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq);
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== "string") return fail("task must be a string");
    if (typeof prompt !== "string" || isBlank(prompt)) return fail("prompt is empty");
    for (const item of items.values()) {
      if (item.task === task && isActive(item.status)) return fail("task already queued");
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
      seq: ++seq,
      outcomeSet: false,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return waitingOldestFirst().map(snapshot);
  }

  function take(id, worker) {
    sweep();
    if (paused) return fail("queue is paused");
    if (typeof worker !== "string" || isBlank(worker)) return fail("worker name is empty");
    const item = items.get(id);
    if (!item) return fail("not found");
    if (item.status !== "waiting") return fail("not waiting");

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: snapshot(item) };
  }

  function report(id, worker, options) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not found");
    if (item.worker === null || worker !== item.worker) {
      return fail("only the worker who took this item can report");
    }

    const text = options?.text ?? null;
    const outcome = options?.outcome ?? null;
    const key = options?.key ?? null;

    if (key !== null && typeof key !== "string") return fail("key must be a string");
    if (outcome !== null && !OUTCOMES.has(outcome)) return fail("outcome must be done or failed");
    if (key !== null && item.keys.has(key)) return { ok: true };
    if (text !== null && typeof text !== "string") return fail("text must be a string");
    if (text === null && outcome === null) return fail("report needs text or an outcome");

    if (text !== null) {
      item.messages.push({ text: redact(text), at: now() });
    }
    if (outcome !== null && !item.outcomeSet) {
      item.status = outcome;
      item.outcomeSet = true;
    }
    if (key !== null) item.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return fail("not found");
    if (item.status !== "waiting") return fail("not waiting");

    item.status = "cancelled";
    return { ok: true };
  }

  function pause() {
    sweep();
    paused = true;
    return { ok: true };
  }

  function resume() {
    sweep();
    paused = false;
    return { ok: true };
  }

  function get(id) {
    sweep();
    const item = items.get(id);
    return item ? snapshot(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```