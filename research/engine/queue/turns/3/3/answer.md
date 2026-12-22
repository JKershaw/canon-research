```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with redacted worker reports.

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";
const OUTCOMES = new Set(["done", "failed"]);

// Credential patterns. Order matters only where one pattern's output could
// feed another; all of them emit the same placeholder.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const GITHUB = /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_\-]+(?:\.[A-Za-z0-9_\-]+)*/g;
const GITLAB = /\bglpat-[A-Za-z0-9_\-]+/g;
const NPM = /\bnpm_[A-Za-z0-9]+/g;
const SLACK = /\b(?:xox[abposr]-|xapp-)[A-Za-z0-9\-]+/g;
const STRIPE = /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g;
const OPENAI_OR_ANTHROPIC = /\bsk-[A-Za-z0-9_\-]+/g;
const AWS = /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g;
const GOOGLE = /\bAIza[0-9A-Za-z_\-]+/g;
const JWT = /\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+(?:\.[A-Za-z0-9_\-]*)?/g;
// Bearer tokens: only from 16 characters, keeping the word "Bearer".
const BEARER = /(\bBearer\s+)[A-Za-z0-9\-._~+\/]{16,}=*/gi;
// Basic credentials: only when they sit in an Authorization header, so that
// ordinary prose such as "Basic usage" is left alone.
const BASIC =
  /(\bauthorization["']?\s*[:=]\s*["']?)(Basic\s+)[A-Za-z0-9+\/]+=*/gi;
// Passwords in URLs: scheme://user:password@host keeps user and host.
const URL_PASSWORD = /(\b[A-Za-z][A-Za-z0-9+.\-]*:\/\/[^\s:\/@]*:)[^\s\/@]+@/g;
// Assigned secrets: the setting name must end in a secret-like suffix.
// Values shorter than 8 characters are left alone.
const ASSIGNED =
  /([A-Za-z0-9_.\-]*(?:password|passwd|secret|token|api[_\-]?key|access[_\-]?key|private[_\-]?key|secret[_\-]?key))(["']?\s*[:=]\s*["']?)[^\s"'&;,]{8,}/gi;

function redact(text) {
  return text
    .replace(PRIVATE_KEY_BLOCK, REDACTED)
    .replace(GITHUB, REDACTED)
    .replace(GITLAB, REDACTED)
    .replace(NPM, REDACTED)
    .replace(SLACK, REDACTED)
    .replace(STRIPE, REDACTED)
    .replace(OPENAI_OR_ANTHROPIC, REDACTED)
    .replace(AWS, REDACTED)
    .replace(GOOGLE, REDACTED)
    .replace(JWT, REDACTED)
    .replace(BEARER, (_, lead) => lead + REDACTED)
    .replace(BASIC, (_, lead, scheme) => lead + scheme + REDACTED)
    .replace(URL_PASSWORD, (_, lead) => lead + REDACTED + "@")
    .replace(ASSIGNED, (_, name, sep) => name + sep + REDACTED);
}

const fail = (reason) => ({ ok: false, reason });
const isUsableName = (s) => typeof s === "string" && s.trim() !== "";

export function createQueue({ now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("createQueue requires a now() function");
  }

  let nextId = 1;
  let paused = false;
  const records = new Map(); // id -> internal record

  // Expire waiting items that have been unclaimed for 24 hours.
  // Called at the start of every method, so state is always current.
  function sweep() {
    const t = now();
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.addedAt >= DAY_MS) {
        r.status = "expired";
      }
    }
  }

  // Copy an item for callers so they cannot mutate internal state.
  function view(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add({ task, prompt } = {}) {
    sweep();
    if (typeof task !== "string") return fail("task must be a string");
    if (typeof prompt !== "string") return fail("prompt must be a string");
    if (prompt.trim() === "") return fail("empty prompt");

    for (const r of records.values()) {
      if (
        r.task === task &&
        (r.status === "waiting" || r.status === "taken")
      ) {
        return fail("task already has an open item");
      }
    }

    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      takenAt: null,
      endedAt: null,
      reportKeys: new Set(),
    });
    return { ok: true, id };
  }

  // Waiting items available to workers. Empty while paused.
  function poll() {
    sweep();
    if (paused) return [];
    return [...records.values()]
      .filter((r) => r.status === "waiting")
      .map(view);
  }

  function take(id, worker) {
    sweep();
    if (!isUsableName(worker)) return fail("invalid worker name");
    if (paused) return fail("paused");

    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.status !== "waiting") return fail(`item is ${r.status}`);

    r.status = "taken";
    r.worker = worker;
    r.takenAt = now();
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    sweep();
    if (!isUsableName(worker)) return fail("invalid worker name");

    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.worker !== worker) return fail("item is not held by this worker");
    if (r.status !== "taken" && r.status !== "done" && r.status !== "failed") {
      return fail(`item is ${r.status}`);
    }

    const hasText = text != null;
    const hasOutcome = outcome != null;

    if (hasText && typeof text !== "string") return fail("text must be a string");
    if (hasOutcome && !OUTCOMES.has(outcome)) return fail("invalid outcome");
    if (key != null && typeof key !== "string") return fail("key must be a string");
    if (!hasText && !hasOutcome) return fail("report needs text or an outcome");

    // A repeated key is a retry: acknowledge it and change nothing.
    if (key != null) {
      if (r.reportKeys.has(key)) return { ok: true };
      r.reportKeys.add(key);
    }

    if (hasText) {
      r.messages.push({ text: redact(text), at: now() });
    }

    // The first outcome stands; later ones only add messages.
    if (hasOutcome && r.status === "taken") {
      r.status = outcome;
      r.endedAt = now();
    }

    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.status !== "waiting") return fail(`item is ${r.status}`);

    r.status = "cancelled";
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
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

Choices I made where the spec was open:

- **Pause** stops `take` (refused with `"paused"`) and makes `poll` return an empty list. Reports, adds and expiry continue, so work already taken can still finish.
- **Basic** credentials are redacted only inside an `Authorization:` header. Without that restriction, ordinary prose like "Basic usage" would be mangled.
- **Ids** are increasing integers, and `get`, `poll` and `take` return copies so callers cannot change internal state.
- **Expiry** is applied lazily: every method first marks any waiting item at or past 24 hours as expired.
- **Constructor** throws a `TypeError` if `now` is not a function. This is the only throw, and it happens at setup rather than in the refusal paths.