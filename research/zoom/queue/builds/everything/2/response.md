```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[redacted]";

// Each entry is [pattern, replacement]. Labels around a secret are kept where
// possible so the message still makes sense.
const CREDENTIAL_PATTERNS = [
  // PEM private keys; a truncated block is redacted to the end of the text.
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // JSON Web Tokens
  [
    /(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,
    REDACTED,
  ],
  // GitHub
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm, Slack
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_.-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // OpenAI, Anthropic and similar; Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // Authorization headers and bearer tokens
  [
    /(authorization["']?\s*[:=]\s*["']?(?:bearer|basic|token)\s+)[^\s"']+/gi,
    `$1${REDACTED}`,
  ],
  [/\b(bearer\s+)[A-Za-z0-9._~+\/=-]{16,}/gi, `$1${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s:@\/]*:)[^\s@\/]+(?=@)/g, `$1${REDACTED}`],
  // Assignments such as DB_PASSWORD=... or "apiKey": "...". The value must mix
  // letters and digits, so prose like "password: required" is left alone.
  [
    /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key)["']?\s*[:=]\s*["']?)(?=[^\s"',;]*\d)(?=[^\s"',;]*[A-Za-z])[^\s"',;]{8,}/gi,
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
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/** Copy a record into the public item shape, sharing nothing mutable. */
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
  const records = new Map(); // id -> record, for every item ever added
  const waiting = new Map(); // id -> record, oldest first
  const latestByTask = new Map(); // task -> its most recently added record
  let paused = false;

  // Expiry is applied lazily, whenever a record is about to be looked at.
  function refresh(record, time) {
    if (
      record.status === "waiting" &&
      time - record.addedAt >= WAITING_LIFETIME_MS
    ) {
      record.status = "expired";
      waiting.delete(record.id);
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
      const latest = latestByTask.get(task);
      if (latest) {
        const { status } = refresh(latest, time);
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
        keys: new Set(),
      };
      records.set(record.id, record);
      waiting.set(record.id, record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      const items = [];
      for (const record of waiting.values()) {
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

      record.status = "taken";
      record.worker = worker;
      waiting.delete(id);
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

      const hasKey = key !== undefined && key !== null;
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;

      if (hasKey && typeof key !== "string") {
        return refuse("key must be a string");
      }
      // A retry of a report that already arrived: succeed, change nothing.
      if (hasKey && record.keys.has(key)) return { ok: true };

      if (hasText && typeof text !== "string") {
        return refuse("text must be a string");
      }
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) {
        return refuse("report has no text or outcome");
      }

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      // The first outcome stands; later ones only contribute their message.
      if (hasOutcome && record.status === "taken") record.status = outcome;
      if (hasKey) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse("item not found");
      if (record.status !== "waiting") {
        return refuse(`item is ${record.status}`);
      }
      record.status = "cancelled";
      waiting.delete(id);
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

I haven't run this. Where the definition left something open, I chose the following:

- **Expiry:** an item expires at exactly 24 hours. The clock keeps running while the queue is paused.
- **Later outcomes:** if a finished item gets a report with another outcome, the message is stored and the report succeeds, but the status doesn't change.
- **Repeated keys:** the first report with a key wins, even if the repeat has different text or a different outcome. Refused reports don't use up their key.
- **Reports without text:** a report with only an outcome is accepted and adds no message. One with neither text nor an outcome is refused.
- **Redaction:** this covers common token formats, private keys, authorization headers, passwords in URLs and assignments like `DB_PASSWORD=...`. It works by pattern, so an unusual secret can slip through. Prompts are left as they are, because the worker may need the exact text.
- **Blank names:** blank `task` and `worker` values are refused, as well as blank prompts.
- **Memory:** finished, cancelled and expired items stay readable for the life of the queue, so a very long-running process will keep growing.