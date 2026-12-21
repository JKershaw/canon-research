```js
import { randomUUID } from "node:crypto";

const WAITING_TTL_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[redacted]";

// Patterns err towards redacting too much: a lost word is cheaper than a leaked secret.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // GitHub
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+(?:[.-]+[A-Za-z0-9_]+)*/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm, Slack
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_.-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // OpenAI, Anthropic and similar; Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // Authorization header values
  [/\b(Bearer|Basic)[ \t]+[A-Za-z0-9._~+/=-]{16,}/gi, `$1 ${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s:/@]*:)[^\s/@]+@/g, `$1${REDACTED}@`],
  // Assignments such as DB_PASSWORD=..., "api_key": "..."
  [
    /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?[ \t]*[:=][ \t]*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;&]{6,})/gi,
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
const isNonEmptyString = (value) => typeof value === "string" && value.trim() !== "";

/**
 * In-memory work queue for coding-agent prompts.
 *
 * - poll() only lists what is on offer, oldest first; take() claims an item.
 * - While paused, nothing is offered or taken. Adding, cancelling, reading and
 *   reporting still work, and waiting items still expire on schedule.
 * - A report's `key` makes retries safe: repeating the same report with the
 *   same key succeeds without storing it twice.
 * - Returned items are copies, so callers cannot alter the queue through them.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, kept for the life of the queue
  const activeByTask = new Map(); // task -> waiting or taken record, oldest first
  let paused = false;

  function close(record, status) {
    record.status = status;
    activeByTask.delete(record.task);
  }

  function expireIfDue(record, time) {
    if (record.status === "waiting" && time - record.addedAt >= WAITING_TTL_MS) {
      close(record, "expired");
    }
  }

  // Every lookup goes through here so that no method sees a stale "waiting".
  function find(id) {
    const record = records.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  function toItem({ id, task, prompt, status, worker, messages }) {
    return {
      id,
      task,
      prompt,
      status,
      worker,
      messages: messages.map((message) => ({ ...message })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isNonEmptyString(task)) return refuse("task must be a non-empty string");
      if (!isNonEmptyString(prompt)) return refuse("prompt must be a non-empty string");

      const time = now();
      const existing = activeByTask.get(task);
      if (existing) {
        expireIfDue(existing, time);
        if (activeByTask.has(task)) return refuse(`task already ${existing.status}`);
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        reportsByKey: new Map(), // key -> { text, outcome }, text already redacted
      };
      records.set(record.id, record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      const items = [];
      for (const record of activeByTask.values()) {
        expireIfDue(record, time);
        if (record.status === "waiting") items.push(toItem(record));
      }
      return items;
    },

    take(id, worker) {
      if (!isNonEmptyString(worker)) return refuse("worker must be a non-empty string");
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, details) {
      const { text, outcome, key } = details ?? {};
      if (typeof text !== "string") return refuse("text must be a string");
      if (outcome !== undefined && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== undefined && typeof key !== "string") return refuse("key must be a string");

      const record = find(id);
      if (!record) return refuse("not found");
      if (record.worker === null) return refuse(`item is ${record.status}`);
      if (record.worker !== worker) return refuse("item belongs to another worker");

      const safeText = redact(text);

      // Checked before the outcome, so a retried report gets its original answer.
      const previous = key === undefined ? undefined : record.reportsByKey.get(key);
      if (previous) {
        return previous.text === safeText && previous.outcome === outcome
          ? { ok: true }
          : refuse("key already used for a different report");
      }

      // The first outcome stands; later messages may repeat it but not change it.
      const finished = record.status !== "taken";
      if (finished && outcome !== undefined && outcome !== record.status) {
        return refuse(`item is already ${record.status}`);
      }

      record.messages.push({ text: safeText, at: now() });
      if (key !== undefined) record.reportsByKey.set(key, { text: safeText, outcome });
      if (!finished && outcome !== undefined) close(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("not found");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      close(record, "cancelled");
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
      const record = find(id);
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Pause:** `poll()` returns an empty array and `take()` is refused. Adding, cancelling and reporting still work, and the 24-hour expiry keeps running.
- **Silent workers:** a taken item stays taken forever, so its task stays blocked until that worker reports an outcome. This follows from your rules, but there is no way to release an abandoned item.
- **Repeat takes:** `take()` is refused even for the worker that already holds the item. A worker that lost the response can call `get(id)` and check `worker`.
- **Report `key`:** this makes retries safe. The same report with the same key succeeds without being stored twice, and reusing a key for different content is refused.
- **Outcomes:** the first one is final. Later messages are accepted, but a report that tries to change `done` to `failed`, or the reverse, is refused and its text isn't stored.
- **Redaction:** it covers common token formats, private keys, passwords in URLs and assignments like `password=...`. It leans towards over-redacting, so `token: expired` would lose its last word. It applies only to messages, so prompts are stored as given.
- **Memory:** finished, cancelled and expired items are kept so they stay readable, which means a long-running process will grow over time.