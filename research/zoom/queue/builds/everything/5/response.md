```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const REDACTED = "[redacted]";

// Each entry is [pattern, replacement]. These lean towards redacting too much,
// since a leaked credential costs more than a slightly mangled log line.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // GitHub
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm, Slack
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{8,}/g, REDACTED],
  // OpenAI and Anthropic style keys, then Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*/g, REDACTED],
  // Authorization headers and bare bearer tokens
  [
    /(authorization["']?[ \t]*[:=][ \t]*["']?(?:(?:bearer|basic|token)[ \t]+)?)[^\s"',;]+/gi,
    `$1${REDACTED}`,
  ],
  [/(\bbearer[ \t]+)[A-Za-z0-9._~+/=-]{16,}/gi, `$1${REDACTED}`],
  // Passwords inside URLs: scheme://user:password@host
  [/(:\/\/[^\s:@/]*:)[^\s@/]+(?=@)/g, `$1${REDACTED}`],
  // Assignments: password=..., "api_key": "...", AWS_SECRET_ACCESS_KEY=...
  [
    /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?[ \t]*[:=][ \t]*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;]{6,})/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const isBlank = (value) => typeof value !== "string" || value.trim() === "";
const refuse = (reason) => ({ ok: false, reason });

/** Copies a record into the public item shape, so callers never hold queue state. */
function toItem({ id, task, prompt, status, worker, messages }) {
  return {
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, for every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const latestByTask = new Map(); // task -> most recently added record
  let paused = false;

  function setStatus(record, status) {
    record.status = status;
    if (status !== "waiting") waiting.delete(record);
  }

  // Expiry is applied whenever a record is looked at, so no timers are needed.
  function refresh(record, time) {
    if (
      record.status === "waiting" &&
      time - record.addedAt >= WAITING_LIFETIME_MS
    ) {
      setStatus(record, "expired");
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record, now()) : null;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (isBlank(task)) return refuse("task is blank");
      if (isBlank(prompt)) return refuse("prompt is blank");

      const time = now();
      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous, time);
        if (status === "waiting" || status === "taken") {
          return refuse(`task already has an item ${status}`);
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
        reportKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      const items = [];
      for (const record of waiting) {
        if (refresh(record, time).status === "waiting") {
          items.push(toItem(record));
        }
      }
      return items;
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker is blank");
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      if (paused) return refuse("queue is paused");

      record.worker = worker;
      setStatus(record, "taken");
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) {
        return refuse("item was taken by another worker");
      }

      // null is treated as absent throughout, as JSON callers often send it.
      const hasKey = key != null;
      const hasText = text != null;
      const hasOutcome = outcome != null;

      if (hasKey && typeof key !== "string") {
        return refuse("key must be a string");
      }
      // A retry succeeds without changing anything, even on a finished item.
      if (hasKey && record.reportKeys.has(key)) return { ok: true };

      if (hasText && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) {
        return refuse("report has no text or outcome");
      }

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      // Only the first outcome counts; later ones leave the status alone.
      if (hasOutcome && record.status === "taken") setStatus(record, outcome);
      if (hasKey) record.reportKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      setStatus(record, "cancelled");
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

- **Expiry:** an item expires at exactly 24 hours. The clock keeps running while the queue is paused, so a long pause can expire waiting items.
- **Late outcomes:** a second outcome on a finished item returns `{ ok: true }` and its message is kept, but the status doesn't change.
- **Repeated keys:** a repeated `key` is treated as a retry even if the text or outcome differs, so the new content is ignored. Workers need a fresh key for each distinct report. A refused report doesn't use up its key.
- **Reports without text:** an outcome alone is accepted and adds no message. A report with neither text nor outcome is refused.
- **Blank names:** a blank `task` or `worker` is refused, as well as a blank prompt.
- **Redaction:** it covers common token formats, private keys, authorization headers, passwords in URLs and assignments like `password=...`. It works by pattern, so it can miss unfamiliar formats and sometimes hide harmless text. Prompts are stored unchanged, because the rule only covers messages.
- **Memory:** every item is kept so it can still be read, so memory grows for as long as the queue lives.