```javascript
// work-queue.mjs
//
// In-memory queue of prompts for coding agents. Every method is synchronous.
// Refusals return { ok: false, reason } and never throw.
//
// Design choices where the spec was open:
// - Expiry is applied lazily: every method first sweeps waiting items older than 24h.
// - get/poll/take return copies, so callers cannot mutate queue state.
// - A blank task name is refused, as blank prompts and worker names are.
// - When paused, poll returns nothing and take is refused. Add, report and cancel still work.
// - Redaction replaces only the secret itself. In URLs, the username and host are kept.
// - Items are never removed, so the queue's memory grows with use.

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);

// Order matters: block-level patterns run before the value-level ones they could overlap with.
const REDACTIONS = [
  // PEM private keys. An unterminated block is redacted to the end of the text.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    "[REDACTED]",
  ],
  // Passwords in URLs: scheme://user:password@host
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi, "$1[REDACTED]"],
  // Bearer headers
  [/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "[REDACTED]"],
  // Well-known key formats
  [/\bsk-[A-Za-z0-9_-]{16,}/g, "[REDACTED]"],
  [/\bAKIA[0-9A-Z]{16}\b/g, "[REDACTED]"],
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[REDACTED]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED]"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, "[REDACTED]"],
  [/\bAIza[0-9A-Za-z_-]{35}/g, "[REDACTED]"],
  // Assignments: password=..., "api_key": "...", secret: ...
  [
    /(\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b["']?\s*[:=]\s*["']?)[^\s"'&,;]+/gi,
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
const isText = (v) => typeof v === "string" && v.trim() !== "";

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const items = new Map(); // id -> internal item (Map keeps insertion order)
  let seq = 0;
  let paused = false;

  const publicItem = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((m) => ({ text: m.text, at: m.at })),
  });

  // Expire waiting items that have gone 24 hours without being taken.
  // Taken items are never touched here.
  function sweep() {
    const t = now();
    for (const item of items.values()) {
      if (item.status === "waiting" && t - item.addedAt >= DAY_MS) {
        item.status = "expired";
      }
    }
  }

  function add(input) {
    sweep();
    const { task, prompt } = input ?? {};
    if (!isText(task)) return refuse("task is required");
    if (!isText(prompt)) return refuse("prompt is required");

    for (const item of items.values()) {
      if (
        item.task === task &&
        (item.status === "waiting" || item.status === "taken")
      ) {
        return refuse("task already queued or in progress");
      }
    }

    const id = String(++seq);
    items.set(id, {
      id,
      task,
      prompt,
      status: "waiting",
      worker: null,
      messages: [],
      keys: new Set(),
      addedAt: now(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((item) => item.status === "waiting")
      .map(publicItem);
  }

  function take(id, worker) {
    sweep();
    if (!isText(worker)) return refuse("worker name is required");
    if (paused) return refuse("queue is paused");

    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);

    item.status = "taken";
    item.worker = worker;
    return { ok: true, item: publicItem(item) };
  }

  function report(id, worker, input) {
    sweep();
    const { text, outcome, key } = input ?? {};

    const item = items.get(id);
    if (!item) return refuse("no such item");
    // Waiting, cancelled and expired items have worker === null, so this also
    // refuses reports on items that were never taken.
    if (!isText(worker) || item.worker !== worker) {
      return refuse("item is not held by this worker");
    }

    const hasKey = key !== undefined && key !== null;
    if (hasKey && typeof key !== "string") return refuse("key must be a string");
    // A repeated key is a retry: report success and change nothing.
    if (hasKey && item.keys.has(key)) return { ok: true };

    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && !OUTCOMES.has(outcome)) {
      return refuse("outcome must be done or failed");
    }

    if (text !== undefined && text !== null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    const hasText = isText(text);
    if (!hasText && !hasOutcome) {
      return refuse("report needs text or an outcome");
    }

    if (hasKey) item.keys.add(key);
    if (hasText) {
      item.messages.push({ text: redact(text), at: now() });
    }
    // Messages are recorded after the item ends, but the first outcome stands.
    if (hasOutcome && item.status === "taken") {
      item.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const item = items.get(id);
    if (!item) return refuse("no such item");
    if (item.status !== "waiting") return refuse(`item is ${item.status}`);
    item.status = "cancelled";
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
    return item ? publicItem(item) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```