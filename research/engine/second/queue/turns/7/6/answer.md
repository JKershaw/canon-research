```javascript
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential patterns, applied in this order by redact().
const PRIVATE_KEY =
  /-----BEGIN[A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END[A-Z0-9 ]*PRIVATE KEY-----|$)/g;

const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;

const LB = "(?<![A-Za-z0-9])";
const SERVICE_KEYS = [
  // ghp_ is always replaced, even straight after a letter or digit.
  /ghp_[A-Za-z0-9_]+/g,
  new RegExp(`${LB}(?:gho_|ghu_|ghs_|ghr_|github_pat_)[A-Za-z0-9_]+`, "g"),
  new RegExp(`${LB}glpat-[A-Za-z0-9_-]{10,}`, "g"),
  new RegExp(`${LB}npm_[A-Za-z0-9]{20,}`, "g"),
  new RegExp(`${LB}xox[a-z]-[A-Za-z0-9_-]{10,}`, "g"),
  new RegExp(`${LB}sk-[A-Za-z0-9_-]{16,}`, "g"),
  new RegExp(`${LB}(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{10,}`, "g"),
  new RegExp(`${LB}AIza[A-Za-z0-9_-]{30,}`, "g"),
];

const AWS_KEY = /(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

const BEARER = /(bearer[ \t]+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;

const BASIC = /(authorization:[ \t]*basic[ \t]+)[A-Za-z0-9+\/_-]+=*/gi;

const URL_PASSWORD = /([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s\/:@]*:)[^\s\/@]+(@)/g;

// Name ending in password/passwd/secret/token/<api|access|private|secret> key,
// an optional quote after the name, an = or : operator, an optional opening
// quote or backtick, then a value of at least 8 characters.
const ASSIGNMENT =
  /((?:[A-Za-z0-9_.-]*)(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[=:][ \t]*["'`]?)[^\s"'`,;()]{8,}/gi;

function redact(text) {
  let t = text.replace(PRIVATE_KEY, REDACTED);
  t = t.replace(JWT, REDACTED);
  for (const re of SERVICE_KEYS) t = t.replace(re, REDACTED);
  t = t.replace(AWS_KEY, REDACTED);
  t = t.replace(BEARER, (_, head) => head + REDACTED);
  t = t.replace(BASIC, (_, head) => head + REDACTED);
  t = t.replace(URL_PASSWORD, (_, head, tail) => head + REDACTED + tail);
  t = t.replace(ASSIGNMENT, (_, head) => head + REDACTED);
  return t;
}

const absent = (v) => v === null || v === undefined;
const isName = (w) => typeof w === "string" && w.trim() !== "";
const fail = (reason) => ({ ok: false, reason });

export function createQueue({ now = () => Date.now() } = {}) {
  const items = new Map(); // id -> record
  const active = new Map(); // task -> id, for waiting or taken items
  let paused = false;
  let seq = 0;

  const release = (rec) => {
    if (active.get(rec.task) === rec.id) active.delete(rec.task);
  };

  const sweep = (t) => {
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
        release(rec);
      }
    }
  };

  const snapshot = (rec) => ({
    id: rec.id,
    task: rec.task,
    prompt: rec.prompt,
    status: rec.status,
    worker: rec.worker,
    messages: rec.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  function add({ task, prompt } = {}) {
    const t = now();
    sweep(t);
    if (typeof task !== "string") return fail("task must be a string");
    if (typeof prompt !== "string" || prompt.trim() === "") {
      return fail("prompt is empty");
    }
    if (active.has(task)) return fail("task already has an active item");

    const id = randomUUID();
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: t,
      seq: ++seq,
      keys: new Set(),
    });
    active.set(task, id);
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(snapshot);
  }

  function take(id, worker) {
    sweep(now());
    if (!isName(worker)) return fail("worker name is empty");
    if (paused) return fail("queue is paused");
    const rec = items.get(id);
    if (!rec) return fail("unknown item");
    if (rec.status !== "waiting") return fail("item is not waiting");
    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, opts) {
    const t = now();
    sweep(t);
    const { text = null, outcome = null, key = null } = opts ?? {};

    const rec = items.get(id);
    if (!rec) return fail("unknown item");
    if (rec.worker === null || worker !== rec.worker) {
      return fail("only the worker who took this item can report");
    }
    if (!absent(text) && typeof text !== "string") return fail("text must be a string");
    if (!absent(key) && typeof key !== "string") return fail("key must be a string");
    if (!absent(outcome) && !OUTCOMES.has(outcome)) return fail("invalid outcome");

    // A repeated key is a silent no-op, checked after validation so invalid outcomes are still refused.
    if (!absent(key) && rec.keys.has(key)) return { ok: true };

    if (absent(text) && absent(outcome)) {
      return fail("report needs text or an outcome");
    }

    if (!absent(text)) {
      rec.messages.push({ text: redact(text), at: t });
    }
    // The first outcome stands; later ones are ignored without refusal.
    if (!absent(outcome) && rec.status === "taken") {
      rec.status = outcome;
      release(rec);
    }
    if (!absent(key)) rec.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const rec = items.get(id);
    if (!rec) return fail("unknown item");
    if (rec.status !== "waiting") return fail("item is not waiting");
    rec.status = "cancelled";
    release(rec);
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
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```