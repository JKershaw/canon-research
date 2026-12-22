```javascript
/**
 * In-memory work queue for prompts handed to coding agents.
 *
 * All methods are synchronous. Methods that can refuse return
 * { ok: false, reason } instead of throwing.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

/**
 * Credential redaction rules, applied in order. Every match of every rule is
 * replaced, and the text around each secret is kept as written.
 *
 * Prefixed keys (other than GitHub ghp_ tokens) only match when no letter or
 * digit comes right before the prefix, so words such as "task-..." survive.
 */
const REDACTION_RULES = [
  // PEM private keys. Runs to the end of the text if the END line is missing.
  [
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens: three base64url segments, the first starting with eyJ.
  [/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],
  // GitHub personal access tokens, even when joined to the end of another word.
  [/ghp_[A-Za-z0-9]{8,}/g, REDACTED],
  // AWS access key ids.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}/g, REDACTED],
  // Other GitHub tokens and GitHub fine-grained PATs.
  [/(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]{8,}/g, REDACTED],
  // GitLab personal access tokens.
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{8,}/g, REDACTED],
  // npm tokens.
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{8,}/g, REDACTED],
  // Slack tokens.
  [/(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{8,}/g, REDACTED],
  // Stripe secret and restricted keys.
  [/(?<![A-Za-z0-9])[sr]k_[A-Za-z0-9_]{8,}/g, REDACTED],
  // Google API keys.
  [/(?<![A-Za-z0-9])AIza[0-9A-Za-z_-]{8,}/g, REDACTED],
  // sk- style keys (OpenAI, Anthropic and similar).
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{8,}/g, REDACTED],
  // Bearer tokens of 16 or more characters.
  [/(\bBearer\s+)[A-Za-z0-9._~+\/-]{16,}=*/gi, "$1[REDACTED]"],
  // Basic authorization header values.
  [
    /(\bauthorization["']?\s*[:=]\s*["']?\s*basic\s+)[A-Za-z0-9+\/._~=-]+/gi,
    "$1[REDACTED]",
  ],
  // Passwords in URLs: scheme://user:password@host
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:\/@?#]*:)[^\s@\/?#]+(?=@)/gi, "$1[REDACTED]"],
  // Values of 8+ characters assigned with = or : to names ending in password,
  // passwd, secret, token, or api/access/private/secret key. Name and separator
  // are kept; quotes around the value are kept too.
  [
    /(\b[A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|secret[_-]?key)["']?\s*[=:]\s*)(?:"([^"\r\n]{8,})"|'([^'\r\n]{8,})'|([^\s"'&;,]{8,}))/gi,
    (match, head, doubleQuoted, singleQuoted) => {
      if (doubleQuoted !== undefined) return `${head}"[REDACTED]"`;
      if (singleQuoted !== undefined) return `${head}'[REDACTED]'`;
      return `${head}[REDACTED]`;
    },
  ],
];

function redact(text) {
  return REDACTION_RULES.reduce(
    (out, [pattern, replacement]) => out.replace(pattern, replacement),
    text,
  );
}

export function createQueue({ now } = {}) {
  const clock = typeof now === "function" ? now : () => Date.now();

  // id -> internal record. Map keeps insertion order.
  const records = new Map();
  let sequence = 0;
  let paused = false;

  const fail = (reason) => ({ ok: false, reason });

  // Waiting items that have waited 24 hours or more become expired.
  // Pause time counts toward the wait. Taken items never expire.
  function expire(time) {
    for (const r of records.values()) {
      if (r.status === "waiting" && time - r.addedAt >= DAY_MS) {
        r.status = "expired";
      }
    }
  }

  function snapshot(r) {
    return {
      id: r.id,
      task: r.task,
      prompt: r.prompt,
      status: r.status,
      worker: r.worker,
      messages: r.messages.map((m) => ({ text: m.text, at: m.at })),
    };
  }

  function add(input) {
    expire(clock());

    const { task, prompt } = input ?? {};

    if (typeof task !== "string" || task.trim() === "") {
      return fail("task is required");
    }
    if (typeof prompt !== "string") {
      return fail("prompt must be a string");
    }
    if (prompt.trim() === "") {
      return fail("prompt is empty");
    }
    for (const r of records.values()) {
      if (r.task === task && (r.status === "waiting" || r.status === "taken")) {
        return fail("task already has an active item");
      }
    }

    sequence += 1;
    const id = `item-${sequence}`;
    records.set(id, {
      id,
      seq: sequence,
      task,
      prompt,
      status: "waiting",
      worker: null,
      addedAt: clock(),
      messages: [],
      keys: new Set(),
    });
    return { ok: true, id };
  }

  function poll() {
    expire(clock());
    if (paused) return [];
    return [...records.values()]
      .filter((r) => r.status === "waiting")
      .sort((a, b) => a.addedAt - b.addedAt || a.seq - b.seq)
      .map((r) => snapshot(r));
  }

  function take(id, worker) {
    expire(clock());

    if (typeof worker !== "string" || worker.trim() === "") {
      return fail("worker name is required");
    }
    if (paused) {
      return fail("queue is paused");
    }
    const r = records.get(id);
    if (!r) {
      return fail("no such item");
    }
    if (r.status !== "waiting") {
      return fail(`item is ${r.status}`);
    }

    r.status = "taken";
    r.worker = worker;
    return { ok: true, item: snapshot(r) };
  }

  function report(id, worker, options) {
    const time = clock();
    expire(time);

    const { text, outcome, key } = options ?? {};
    const hasText = text !== undefined && text !== null;
    const hasOutcome = outcome !== undefined && outcome !== null;
    const hasKey = key !== undefined && key !== null;

    if (hasText && typeof text !== "string") {
      return fail("text must be a string");
    }
    if (hasOutcome && outcome !== "done" && outcome !== "failed") {
      return fail("outcome must be done or failed");
    }
    if (hasKey && typeof key !== "string") {
      return fail("key must be a string");
    }
    if (!hasText && !hasOutcome) {
      return fail("report needs text or an outcome");
    }

    const r = records.get(id);
    if (!r) {
      return fail("no such item");
    }
    // worker is null until an item is taken, so the null check must come first.
    if (r.worker === null || worker !== r.worker) {
      return fail("only the worker that took the item can report");
    }

    // A repeated key is a no-op. Keys are recorded only for accepted reports.
    if (hasKey && r.keys.has(key)) {
      return { ok: true };
    }
    if (hasKey) {
      r.keys.add(key);
    }
    if (hasText) {
      r.messages.push({ text: redact(text), at: time });
    }
    // Only the first outcome counts. Once the item leaves "taken", later
    // outcomes are accepted but ignored.
    if (hasOutcome && r.status === "taken") {
      r.status = outcome;
    }
    return { ok: true };
  }

  function cancel(id) {
    expire(clock());

    const r = records.get(id);
    if (!r) {
      return fail("no such item");
    }
    if (r.status !== "waiting") {
      return fail(`item is ${r.status}`);
    }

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
    expire(clock());
    const r = records.get(id);
    return r ? snapshot(r) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```