```js
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Redaction patterns, applied to report text before it is stored.
// None of them backtrack badly on hostile input: prefixed tokens only start at
// token boundaries, so a long run like "sk-sk-sk-..." cannot cause quadratic
// scanning, and no pattern nests unbounded quantifiers.

// Private key blocks, including blocks cut off before their END line.
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?(?:-----)?[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// Recognisable provider tokens. Each is replaced whole.
const TOKEN_PATTERNS = [
  // JSON Web Tokens: base64url header and payload, then a signature that may be empty.
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
  // GitHub: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained tokens.
  /gh[pousr]_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{20,}/g,
  // GitLab personal, project, group, runner, deploy and related tokens.
  /(?<![A-Za-z0-9_-])gl(?:pat|ptt|rt|dt|cbt|imt|ft|soat|oas|agent)-[A-Za-z0-9_-]{20,}/g,
  // npm access tokens.
  /npm_[A-Za-z0-9]{20,}/g,
  // Slack bot, user, refresh and app-level tokens.
  /(?<![A-Za-z0-9_-])xox[a-z]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9_-])xapp-[A-Za-z0-9-]{10,}/g,
  // OpenAI (sk-, sk-proj-, ...) and Anthropic (sk-ant-...) keys.
  /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{20,}/g,
  // Stripe secret, restricted and publishable keys, and webhook signing secrets.
  /(?<![A-Za-z0-9_-])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /(?<![A-Za-z0-9_-])whsec_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs.
  /(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|ASCA)[0-9A-Z]{16}/g,
  // Google API keys and OAuth access tokens.
  /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{30,}/g,
  /(?<![A-Za-z0-9_-])ya29\.[0-9A-Za-z_-]{20,}/g,
];

// Passwords inside URLs: keep scheme, user and host, hide the password.
const URL_PASSWORD =
  /((?:(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]*:)?\/\/[^\s\/:@]*:)[^\s\/@]+(?=@)/g;

// Authorization header values: keep the header name and scheme, hide the credential.
const AUTH_HEADER =
  /(\bauthorization["']?[ \t]*[:=][ \t]*["']?(?:bearer|basic)[ \t]+)[^\s"',;]+/gi;

// Bearer and Basic values anywhere in text.
const BEARER_BASIC = /\b((?:bearer|basic)[ \t]+)[A-Za-z0-9._~+\/-]{8,}=*/gi;

// Assignments of 8+ character values to names ending in password, passwd,
// secret, token, or an API, access, private or secret key. Only the value is hidden.
const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[ _-]?key)["']?\s*[:=]\s*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|([^\s"'`,;&]{8,}))/gi;

function redact(text) {
  let out = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  for (const pattern of TOKEN_PATTERNS) out = out.replace(pattern, REDACTED);
  out = out.replace(URL_PASSWORD, (_, lead) => lead + REDACTED);
  out = out.replace(AUTH_HEADER, (_, lead) => lead + REDACTED);
  out = out.replace(BEARER_BASIC, (_, lead) => lead + REDACTED);
  return out.replace(ASSIGNMENT, (_, lead, dq, sq) => {
    if (dq !== undefined) return `${lead}"${REDACTED}"`;
    if (sq !== undefined) return `${lead}'${REDACTED}'`;
    return lead + REDACTED;
  });
}

export function createQueue({ now = Date.now } = {}) {
  if (typeof now !== "function") throw new TypeError("now must be a function");

  // Every item ever added, by id. Finished items stay so get() still works.
  const items = new Map();
  // Waiting or taken items, by normalised task name. Enforces one live item per task.
  const live = new Map();
  let seq = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });
  const validName = (value) => typeof value === "string" && value.trim() !== "";

  function readTime() {
    const t = now();
    if (typeof t !== "number" || !Number.isFinite(t)) {
      throw new TypeError("now() must return a finite number of milliseconds");
    }
    return t;
  }

  function settle(record, status) {
    record.status = status;
    if (live.get(record.taskKey) === record) live.delete(record.taskKey);
  }

  // Runs on every call, so expiry happens even while the queue is paused.
  function sweep(t) {
    for (const record of live.values()) {
      if (record.status === "waiting" && t - record.addedAt >= DAY_MS) {
        settle(record, "expired");
      }
    }
  }

  // Callers only ever receive copies, so they cannot alter queue state.
  function view(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map(({ text, at }) => ({ text, at })),
    };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (typeof task !== "string" || task.trim() === "") return fail("invalid task");
    if (typeof prompt !== "string") return fail("invalid prompt");
    if (prompt.trim() === "") return fail("empty prompt");

    const t = readTime();
    sweep(t);

    // Uniqueness ignores surrounding whitespace, so "build" and " build " clash.
    const taskKey = task.trim();
    if (live.has(taskKey)) return fail("task already active");

    const record = {
      id: randomUUID(),
      seq: ++seq,
      task,
      taskKey,
      prompt,
      status: "waiting",
      worker: null,
      addedAt: t,
      messages: [],
      keys: new Set(),
    };
    items.set(record.id, record);
    live.set(taskKey, record);
    return { ok: true, id: record.id };
  }

  function poll() {
    sweep(readTime());
    if (paused) return [];
    return [...live.values()]
      .filter((record) => record.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map(view);
  }

  function take(id, worker) {
    if (!validName(worker)) return fail("invalid worker");

    sweep(readTime());
    if (paused) return fail("paused");

    const record = items.get(id);
    if (!record) return fail("not found");
    if (record.status !== "waiting") return fail("not waiting");

    record.status = "taken";
    record.worker = worker;
    return { ok: true, item: view(record) };
  }

  function report(id, worker, options) {
    if (!validName(worker)) return fail("invalid worker");

    const { text, outcome, key } = options ?? {};
    if (text != null && typeof text !== "string") return fail("invalid text");
    if (outcome != null && outcome !== "done" && outcome !== "failed") {
      return fail("invalid outcome");
    }
    if (text == null && outcome == null) return fail("empty report");
    if (key != null && !(typeof key === "string" && key.trim() !== "")) {
      return fail("invalid key");
    }

    const t = readTime();
    sweep(t);

    const record = items.get(id);
    if (!record) return fail("not found");
    if (record.worker === null) return fail("not taken");
    if (record.worker !== worker) return fail("not the worker");

    // A key already used on this item is a silent no-op, whatever the contents.
    if (key != null && record.keys.has(key)) return { ok: true };

    if (text != null) record.messages.push({ text: redact(text), at: t });
    // Only the first outcome counts. Later ones are ignored, not refused.
    if (outcome != null && record.status === "taken") settle(record, outcome);
    if (key != null) record.keys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    sweep(readTime());

    const record = items.get(id);
    if (!record) return fail("not found");
    if (record.status !== "waiting") return fail("not waiting");

    settle(record, "cancelled");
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
    sweep(readTime());
    const record = items.get(id);
    return record ? view(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```