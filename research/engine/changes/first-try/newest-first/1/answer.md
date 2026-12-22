```javascript
// Work queue: holds prompts for coding agents until a worker takes them,
// and keeps a record of what each worker reported.

const REDACTED = "[REDACTED]";
const DAY_MS = 24 * 60 * 60 * 1000;

// Case-insensitive literal word, e.g. "token" -> "[tT][oO][kK][eE][nN]".
// Only apply to plain words, never to strings that contain regex syntax.
function ci(word) {
  return word.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
}

// Names whose assigned value is treated as a secret. The keyword must end the name.
const KEYWORD = [
  ci("password"),
  ci("passwd"),
  ci("secret"),
  ci("token"),
  `${ci("api")}[ _-]?${ci("key")}`,
  `${ci("access")}[ _-]?${ci("key")}`,
  `${ci("private")}[ _-]?${ci("key")}`,
  `${ci("secret")}[ _-]?${ci("key")}`,
].join("|");
const NAMED = `(?:${KEYWORD})["']?\\s*[:=]\\s*`;

// Applied in order. Each entry is [pattern, replacement].
// Replacements that keep a scheme or name use $1/$2 so only the secret is hidden.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/g, REDACTED],

  // JSON Web Tokens.
  [/\beyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, REDACTED],

  // GitHub.
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, REDACTED],

  // GitLab.
  [/\bgl(?:pat|dt|rt|ptt|cbt|soat|imt|ft)-[A-Za-z0-9_-]{20,}/g, REDACTED],

  // npm.
  [/\bnpm_[A-Za-z0-9]{30,}/g, REDACTED],

  // Slack.
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, REDACTED],

  // OpenAI and Anthropic.
  [/\bsk-(?:ant-|proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g, REDACTED],

  // Stripe.
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bwhsec_[A-Za-z0-9]{16,}/g, REDACTED],

  // AWS access key IDs. Secret access keys are caught by the assignment rules.
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, REDACTED],

  // Google API keys and OAuth access tokens.
  [/\bAIza[\w-]{35}/g, REDACTED],
  [/\bya29\.[\w-]{20,}/g, REDACTED],

  // Bearer authorization values: keep the scheme, hide the token.
  [new RegExp(`\\b(${ci("bearer")})(\\s+)[A-Za-z0-9._~+/-]{8,}=*`, "g"), "$1$2" + REDACTED],

  // Basic authorization values: must look like base64 (contains a digit or symbol)
  // so ordinary words such as "Basic Authentication" are left alone.
  [new RegExp(`\\b(${ci("basic")})(\\s+)(?=[A-Za-z0-9+/]*[0-9+/])[A-Za-z0-9+/]{8,}={0,2}`, "g"), "$1$2" + REDACTED],

  // Passwords inside URLs: keep scheme and user name, hide the password.
  [/([A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s:\/@]*:)[^\s@\/]+(?=@)/g, "$1" + REDACTED],

  // Assignments to secret-looking names, with values of 8 or more characters.
  [new RegExp(`(${NAMED})"[^"\\r\\n]{8,}"`, "g"), `$1"${REDACTED}"`],
  [new RegExp(`(${NAMED})'[^'\\r\\n]{8,}'`, "g"), `$1'${REDACTED}'`],
  [new RegExp(`(${NAMED})[^\\s"'&;,]{8,}`, "g"), "$1" + REDACTED],
];

function redact(text) {
  return REDACTIONS.reduce((out, [re, sub]) => out.replace(re, sub), text);
}

function isNonBlank(value) {
  return typeof value === "string" && value.trim() !== "";
}

const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> internal record
  let nextId = 1;
  let paused = false;

  // Expire waiting items that are 24 hours old. Runs before every operation,
  // so expiry applies even while the queue is paused.
  function sweep() {
    const t = now();
    for (const rec of items.values()) {
      if (rec.status === "waiting" && t - rec.addedAt >= DAY_MS) {
        rec.status = "expired";
      }
    }
  }

  // Public view of an item. Copies everything so callers cannot mutate state.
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

  function add(input) {
    sweep();
    const { task, prompt } = input || {};
    if (!isNonBlank(task)) return refuse("task required");
    if (!isNonBlank(prompt)) return refuse("prompt required");

    for (const rec of items.values()) {
      if (rec.task === task && (rec.status === "waiting" || rec.status === "taken")) {
        return refuse("task already queued");
      }
    }

    const id = nextId++;
    items.set(id, {
      id,
      task,
      prompt, // stored exactly as given
      status: "waiting",
      worker: null,
      messages: [],
      addedAt: now(),
      outcomeSet: false,
      keys: new Set(),
    });
    return { ok: true, id };
  }

  // Newest first. Does not take or change items.
  function poll() {
    sweep();
    if (paused) return [];
    return [...items.values()]
      .filter((rec) => rec.status === "waiting")
      .sort((a, b) => b.id - a.id)
      .map(snapshot);
  }

  function take(id, worker) {
    sweep();
    if (!isNonBlank(worker)) return refuse("worker name required");
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    if (paused) return refuse("paused");
    if (rec.status !== "waiting") return refuse("not waiting");

    rec.status = "taken";
    rec.worker = worker;
    return { ok: true, item: snapshot(rec) };
  }

  function report(id, worker, report) {
    sweep();
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    // worker is null until the item is taken, so guard against null === null.
    if (rec.worker === null || worker !== rec.worker) return refuse("not your item");

    const { text, outcome, key } = report || {};

    if (text !== undefined && text !== null && typeof text !== "string") {
      return refuse("text must be a string");
    }
    if (outcome !== undefined && outcome !== null && outcome !== "done" && outcome !== "failed") {
      return refuse("invalid outcome");
    }
    if (key !== undefined && key !== null && typeof key !== "string") {
      return refuse("invalid key");
    }

    const hasText = typeof text === "string";
    const hasOutcome = outcome === "done" || outcome === "failed";
    if (!hasText && !hasOutcome) return refuse("empty report");

    // A repeated key is accepted as a no-op.
    if (typeof key === "string" && rec.keys.has(key)) return { ok: true };

    if (typeof key === "string") rec.keys.add(key);

    if (hasText) {
      rec.messages.push({ text: redact(text), at: now() });
    }

    // The first outcome stands; later ones are ignored without being refused.
    if (hasOutcome && !rec.outcomeSet) {
      rec.status = outcome;
      rec.outcomeSet = true;
    }

    return { ok: true };
  }

  function cancel(id) {
    sweep();
    const rec = items.get(id);
    if (!rec) return refuse("not found");
    if (rec.status !== "waiting") return refuse("only waiting items can be cancelled");

    rec.status = "cancelled";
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
    const rec = items.get(id);
    return rec ? snapshot(rec) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```