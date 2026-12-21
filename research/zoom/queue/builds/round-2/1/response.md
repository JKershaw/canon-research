```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Deliberately errs towards redacting too much: a mangled message is cheaper
// than a stored secret. Order matters: specific formats run before the generic
// `name = value` rule.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // GitHub
  [/ghp_[A-Za-z0-9_]+/g, REDACTED],
  [/github_pat_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])gh[ousr]_[A-Za-z0-9_.-]{16,}/g, REDACTED],
  // GitLab, npm, Slack
  [/glpat-[A-Za-z0-9_.-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // OpenAI and Anthropic style keys, Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // AWS access key IDs, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, REDACTED],
  // Authorization headers and bearer tokens
  [/(authorization["']?\s*[:=]\s*["']?(?:basic|bearer|token)\s+)[^\s"']+/gi, `$1${REDACTED}`],
  [/(\bbearer\s+)[A-Za-z0-9._~+\/=-]{16,}/gi, `$1${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s:@\/]*:)[^\s@\/]+@/g, `$1${REDACTED}@`],
  // Assignments such as DB_PASSWORD=... or "apiKey": "..."
  [
    /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"',;]{6,})/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === "string" && value.trim() !== "";

/** Copy a record into its public shape, so callers cannot alter queue state. */
function toItem(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map((message) => ({ ...message })),
  };
}

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const openByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  function close(record, status) {
    record.status = status;
    waiting.delete(record);
    openByTask.delete(record.task);
  }

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  // Only waiting items expire; a taken item stays with its worker.
  function expireIfDue(record, time) {
    if (record.status === "waiting" && time - record.addedAt >= EXPIRY_MS) {
      close(record, "expired");
    }
  }

  function find(id, time) {
    const record = records.get(id);
    if (record) expireIfDue(record, time);
    return record;
  }

  return {
    /** Add an item. Allowed while paused; it is offered after resume(). */
    add({ task, prompt } = {}) {
      if (!isFilled(task)) return refuse("task must be a non-empty string");
      if (!isFilled(prompt)) return refuse("prompt must be a non-empty string");

      const time = now();
      const open = openByTask.get(task);
      if (open) {
        expireIfDue(open, time);
        if (open.status === "waiting" || open.status === "taken") {
          return refuse(`task already has a ${open.status} item`);
        }
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        reportsByKey: new Map(),
      };
      records.set(record.id, record);
      waiting.add(record);
      openByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    /** List items available to take, oldest first. Does not claim them. */
    poll() {
      if (paused) return [];
      const time = now();
      for (const record of waiting) expireIfDue(record, time);
      return [...waiting].map(toItem);
    },

    /** Claim a waiting item. Succeeds at most once per item. */
    take(id, worker) {
      if (!isFilled(worker)) return refuse("worker must be a non-empty string");
      const record = find(id, now());
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: toItem(record) };
    },

    /**
     * Record a message and/or outcome from the worker holding the item.
     * Works while paused, so running work is never lost. Repeating a report
     * with the same key succeeds without storing it twice.
     */
    report(id, worker, { text, outcome, key } = {}) {
      if (text !== undefined && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") {
        return refuse("key must be a string");
      }
      if (!text && outcome === undefined) return refuse("nothing to report");

      const time = now();
      const record = find(id, time);
      if (!record) return refuse("item not found");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) return refuse("item belongs to another worker");

      const safeText = text ? redact(text) : "";

      if (key !== undefined) {
        const earlier = record.reportsByKey.get(key);
        if (earlier) {
          return earlier.text === safeText && earlier.outcome === outcome
            ? { ok: true }
            : refuse("key already used for a different report");
        }
      }

      const finished = record.status !== "taken";
      if (finished && outcome !== undefined && outcome !== record.status) {
        return refuse(`item is already ${record.status}`);
      }

      if (safeText) record.messages.push({ text: safeText, at: time });
      if (key !== undefined) record.reportsByKey.set(key, { text: safeText, outcome });
      // Close only once: by now the task may have a newer open item.
      if (!finished && outcome !== undefined) close(record, outcome);
      return { ok: true };
    },

    /** Cancel an item that is still waiting. */
    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      close(record, "cancelled");
      return { ok: true };
    },

    /** Stop handing out items. Safe to call repeatedly. */
    pause() {
      paused = true;
      return { ok: true };
    },

    /** Start handing out items again. Safe to call repeatedly. */
    resume() {
      paused = false;
      return { ok: true };
    },

    /** Read an item in any status, or null if the id is unknown. */
    get(id) {
      const record = find(id, now());
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Pausing:** `poll()` returns an empty array and `take()` is refused. Adding, cancelling and reporting still work, so a running worker doesn't lose its results. The 24-hour expiry clock keeps running while paused.
- **`key`:** This makes retries safe. Repeating the same report with the same key returns `{ ok: true }` without storing it twice. Reusing a key for a different report on that item is refused.
- **Outcomes are final:** A finished item still takes messages, but changing `done` to `failed` (or the reverse) is refused, and that report's text isn't stored.
- **Silent workers:** A taken item never expires, so it blocks its task until its worker reports an outcome. Your rules imply this, and there is no manual override if a worker dies.
- **Retried `take()`:** A second `take()` is refused even for the same worker. A worker that lost the response can use `get(id)` to see whether it holds the item.
- **Redaction:** It covers common token formats, private keys, passwords in URLs and assignments like `password=...`. It leans towards over-redacting, so some harmless code in messages may be masked. Prompts are stored unchanged, since the rule only covers messages.
- **Memory:** Items are kept for the life of the queue, so a long-running process will grow over time.