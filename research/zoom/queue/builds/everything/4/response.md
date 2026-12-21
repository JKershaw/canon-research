```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

// Each entry is [pattern, replacement]. Broad patterns require a digit in the
// value, so ordinary prose such as "token: missing" is left alone.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [
    /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // GitHub
  [/(?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm, Hugging Face
  [/(?<![A-Za-z0-9])glpat-[\w-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:npm|hf)_[A-Za-z0-9]{20,}/g, REDACTED],
  // OpenAI, Anthropic and similar; Stripe
  [/(?<![A-Za-z0-9])sk-[\w-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/g, REDACTED],
  // Slack, AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])xox[a-z]-[\w-]{8,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![\w-])eyJ[\w-]{5,}\.[\w-]+\.[\w-]*/g, REDACTED],
  // Authorization headers and bearer tokens
  [
    /(authorization["']?\s{0,5}[:=]\s{0,5}["']?(?:basic|bearer|token)\s{1,5})[^\s"',;]+/gi,
    `$1${REDACTED}`,
  ],
  [
    /(\bbearer\s{1,5})(?=[^\s"',;]*\d)[\w.~+/=-]{8,}/gi,
    `$1${REDACTED}`,
  ],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments: password=..., "api_key": "...", AWS_SECRET_ACCESS_KEY=...
  [
    /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key)["']?\s{0,5}[:=]\s{0,5}["']?)(?=[^\s"',;]*\d)[^\s"',;]{6,}/gi,
    `$1${REDACTED}`,
  ],
];

function redact(text) {
  return CREDENTIAL_PATTERNS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

function refuse(reason) {
  return { ok: false, reason };
}

function isNonBlankString(value) {
  return typeof value === "string" && value.trim() !== "";
}

// Builds a fresh copy, so callers never hold a reference to queue state.
function toItem(record) {
  return {
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now }) {
  const records = new Map(); // id -> record, every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const latestByTask = new Map(); // task -> its most recent record
  let paused = false;

  // Expiry is applied when a record is looked at, so no timers are needed.
  function refresh(record, time) {
    if (
      record.status === "waiting" &&
      time - record.addedAt >= WAITING_LIFETIME_MS
    ) {
      record.status = "expired";
      waiting.delete(record);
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
      if (!isNonBlankString(task)) return refuse("task is blank");
      if (!isNonBlankString(prompt)) return refuse("prompt is blank");

      const time = now();
      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous, time);
        if (status === "waiting" || status === "taken") {
          return refuse(`task already has an item that is ${status}`);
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
        seenKeys: new Set(),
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
      if (!isNonBlankString(worker)) return refuse("worker is blank");
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      if (paused) return refuse("queue is paused");

      record.status = "taken";
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, input) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) {
        return refuse("item was taken by another worker");
      }

      const { text, outcome, key } = input ?? {};
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasKey = key !== undefined && key !== null;

      // Check everything before storing, so a refused report changes nothing.
      if (hasText && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (hasKey && typeof key !== "string") {
        return refuse("key must be a string");
      }
      if (hasKey && record.seenKeys.has(key)) return { ok: true };
      if (!hasText && !hasOutcome) {
        return refuse("report needs text or an outcome");
      }

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      // Only a taken item can change status, so the first outcome stands.
      if (hasOutcome && record.status === "taken") record.status = outcome;
      if (hasKey) record.seenKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      record.status = "cancelled";
      waiting.delete(record);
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

I haven't run this. Where the definition left things open, I chose the following:

- **Expiry:** An item expires at exactly 24 hours. Time spent paused still counts towards that.
- **Later outcomes:** If a finished item gets a second outcome, the call succeeds and its message is kept, but the status doesn't change.
- **Reports without text:** A report with only an outcome sets the status and adds no message. A report with neither text nor an outcome is refused.
- **Repeated keys:** The repeat is ignored entirely, even if its text or outcome differs from the first.
- **Blank names:** Blank task and worker names are refused, as well as blank prompts.
- **Redaction:** It covers common token formats, private keys, URL passwords, authorization headers and assignments like `password=...`. It's pattern matching, so an unusual secret can slip through. For example, assigned values with no digits are left alone to avoid mangling ordinary text. Prompts are not redacted, because workers need them intact.

**Silent workers:** Under your rules, a worker that takes an item and never reports an outcome blocks that task for good, because the item can't be cancelled, expired or handed out again. If that matters in practice, you may want an operator-only way to mark such an item as failed.