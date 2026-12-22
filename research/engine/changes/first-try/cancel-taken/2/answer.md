```javascript
// work-queue.mjs
// In-memory queue of prompts for coding agents, with a per-item record of worker reports.
// Only Node.js built-ins are used; this module uses none.

const WAIT_LIMIT_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const ACTIVE = new Set(["waiting", "taken"]);

const fail = (reason) => ({ ok: false, reason });
const isBlank = (s) => typeof s !== "string" || s.trim() === "";

// Credential redaction. Order matters: multi-line blocks first, then token formats,
// then the forms where only the secret part of a larger string is replaced.
const REDACTORS = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    "[REDACTED]",
  ],
  // JSON Web Tokens (header.payload.signature; the signature may be empty).
  [/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED]"],
  // GitHub
  [/(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{36,}/g, "[REDACTED]"],
  [/(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{22,}/g, "[REDACTED]"],
  // GitLab
  [/(?<![A-Za-z0-9])gl(?:pat|ptt|rt|dt|oas|cbt|soat|feed|ffct|imt|agent)-[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],
  // npm
  [/(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{36,}/g, "[REDACTED]"],
  // Slack
  [/(?<![A-Za-z0-9])(?:xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,})/g, "[REDACTED]"],
  // OpenAI and Anthropic (both use the sk- prefix)
  [/(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g, "[REDACTED]"],
  // Stripe
  [/(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, "[REDACTED]"],
  // AWS access key IDs
  [
    /(?<![A-Za-z0-9])(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA)[0-9A-Z]{16}(?![A-Za-z0-9])/g,
    "[REDACTED]",
  ],
  // Google API keys and OAuth access tokens
  [/AIza[0-9A-Za-z_-]{35}/g, "[REDACTED]"],
  [/ya29\.[0-9A-Za-z_-]{20,}/g, "[REDACTED]"],
  // Bearer and Basic authorization values. Scheme is kept. The value must contain a digit
  // or token punctuation, so ordinary prose such as "Basic usage" is left alone.
  [
    /\b(Bearer|Basic)(\s+)(?=[A-Za-z0-9._~+\/=-]*[0-9._~+\/=-])[A-Za-z0-9._~+\/=-]+/gi,
    "$1$2[REDACTED]",
  ],
  // Passwords inside URLs. The scheme and user name are kept.
  [/([a-z][a-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s\/@]+(?=@)/gi, "$1[REDACTED]"],
  // Values of 8+ characters assigned with = or : to a name ending in a sensitive word.
  // Only the value is replaced. Quotes around a quoted value are kept.
  [
    /((?:password|passwd|secret|token|api[ _-]?key|access[ _-]?key|private[ _-]?key|secret[ _-]?key)["']?\s*[=:]\s*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|([^\s"'&;,]{8,}))/gi,
    (m, pre, dq, sq) =>
      dq !== undefined
        ? `${pre}"[REDACTED]"`
        : sq !== undefined
          ? `${pre}'[REDACTED]'`
          : `${pre}[REDACTED]`,
  ],
];

function redact(text) {
  let out = text;
  for (const [re, rep] of REDACTORS) out = out.replace(re, rep);
  return out;
}

export function createQueue({ now }) {
  if (typeof now !== "function") throw new TypeError("now must be a function");

  // Records in insertion order, which is also oldest-first by add time.
  const records = new Map(); // id -> internal record
  let nextId = 1;
  let paused = false;

  // Expire waiting items past their limit. Runs on every call, including while paused.
  function sweep(t) {
    for (const r of records.values()) {
      if (r.status === "waiting" && t - r.addedAt >= WAIT_LIMIT_MS) {
        r.status = "expired";
      }
    }
  }

  // Public copy of an item, so callers cannot change internal state.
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
    const t = now();
    sweep(t);
    if (isBlank(task)) return fail("task is required");
    if (isBlank(prompt)) return fail("prompt is empty");
    for (const r of records.values()) {
      if (r.task === task && ACTIVE.has(r.status)) {
        return fail("task already has an active item");
      }
    }
    const id = nextId++;
    records.set(id, {
      id,
      task,
      prompt, // kept exactly as given
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: t,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    sweep(now());
    if (paused) return [];
    const out = [];
    for (const r of records.values()) {
      if (r.status === "waiting") out.push(view(r));
    }
    return out;
  }

  function take(id, worker) {
    sweep(now());
    if (paused) return fail("queue is paused");
    if (isBlank(worker)) return fail("worker name is required");
    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.status !== "waiting") return fail(`item is ${r.status}`);
    r.status = "taken";
    r.worker = worker;
    return { ok: true, item: view(r) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    const t = now();
    sweep(t);

    // Argument checks. null counts as absent for the optional fields.
    if (text != null && typeof text !== "string") return fail("text must be a string");
    if (outcome != null && !OUTCOMES.has(outcome)) return fail("outcome must be done or failed");
    if (key != null && typeof key !== "string") return fail("key must be a string");
    if (text == null && outcome == null) return fail("report needs text or an outcome");

    const r = records.get(id);
    if (!r) return fail("no such item");
    if (r.worker === null || worker !== r.worker) {
      return fail("only the worker who took this item can report on it");
    }

    // A repeated key from an accepted report changes nothing.
    if (key != null && r.keys.has(key)) return { ok: true };

    if (text != null) {
      r.messages.push({ text: redact(text), at: t });
    }

    // Only a taken item takes its first outcome. Once done, failed or cancelled,
    // a later outcome is ignored, and the text above is still kept.
    if (outcome != null && r.status === "taken") {
      r.status = outcome;
    }

    if (key != null) r.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep(now());
    const r = records.get(id);
    if (!r) return fail("no such item");
    if (!ACTIVE.has(r.status)) return fail(`item is ${r.status}`);
    r.status = "cancelled";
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
    const r = records.get(id);
    return r ? view(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```