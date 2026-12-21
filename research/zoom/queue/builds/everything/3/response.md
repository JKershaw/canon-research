```js
import { randomUUID } from "node:crypto";

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

const SECRET_NAME =
  "(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|credentials?)";

// Ordered [pattern, replacement] pairs. Specific formats come first.
const REDACTIONS = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
    REDACTED,
  ],
  // GitHub. Long tokens match anywhere, as escaped text such as "\nghp_..."
  // can put a letter directly before the prefix.
  [/github_pat_[A-Za-z0-9_]{6,}/g, REDACTED],
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]{6,}|gh[pousr]_[A-Za-z0-9_]{20,}/g, REDACTED],
  // GitLab, npm, Slack, Google, AWS.
  [/glpat-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/xox[a-z]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  // OpenAI, Anthropic and Stripe style keys.
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // JSON Web Tokens.
  [/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // Authorization values.
  [/\b(Bearer|Basic)(\s+)[A-Za-z0-9+/_.~-]{16,}=*/gi, `$1$2${REDACTED}`],
  // Passwords inside URLs: scheme://user:password@host
  [/(:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // NAME=value, "name": "value", name: value1. An unquoted value that is not
  // tight against "=" needs a digit, so `password: string` is left alone.
  [
    new RegExp(
      `(${SECRET_NAME}["']?)(?:` +
        `(\\s*[:=]\\s*)(?:"[^"\\n]{6,}"|'[^'\\n]{6,}'|(?=[^\\s"',;&\\d]*\\d)[^\\s"',;&]{6,})` +
        `|(=)[^\\s"',;&]{6,})`,
      "gi",
    ),
    (_match, name, separator, equals) => `${name}${separator ?? equals}${REDACTED}`,
  ],
];

function redact(text) {
  return REDACTIONS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== "string" || value.trim() === "";

/** Copy of an item that callers may change freely. */
function snapshot(item) {
  return {
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> item, every item ever added
  const waiting = new Set(); // waiting items, oldest first
  const activeTasks = new Set(); // tasks with a waiting or taken item
  let paused = false;

  /** Move an item to a final status and free its task. */
  function end(item, status) {
    item.status = status;
    waiting.delete(item);
    activeTasks.delete(item.task);
  }

  /** Expire overdue items. Runs before anything that depends on status. */
  function expireOverdue(time) {
    for (const item of waiting) {
      if (time - item.addedAt >= WAITING_LIFETIME_MS) end(item, "expired");
    }
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is blank");

      const time = now();
      expireOverdue(time);
      if (activeTasks.has(task)) {
        return refuse("task already has a waiting or taken item");
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        keys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      activeTasks.add(task);
      return { ok: true, id: item.id };
    },

    poll() {
      expireOverdue(now());
      return paused ? [] : Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse("worker must be a non-blank string");
      expireOverdue(now());
      const item = items.get(id);
      if (!item) return refuse("item not found");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
      if (paused) return refuse("queue is paused");

      item.status = "taken";
      item.worker = worker;
      waiting.delete(item);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, report) {
      const time = now();
      expireOverdue(time);
      const item = items.get(id);
      if (!item) return refuse("item not found");
      if (item.worker === null) return refuse("item has not been taken");
      if (item.worker !== worker) return refuse("item is held by another worker");

      const { text, outcome, key } = report ?? {};
      const hasText = text != null;
      const hasOutcome = outcome != null;
      const hasKey = key != null;

      if (hasKey && typeof key !== "string") return refuse("key must be a string");
      if (hasKey && item.keys.has(key)) return { ok: true };

      // Validate everything before changing anything, so a refused report
      // does not use up its key.
      if (hasText && typeof text !== "string") return refuse("text must be a string");
      if (hasOutcome && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) return refuse("report needs text or an outcome");

      if (hasText) item.messages.push({ text: redact(text), at: time });
      if (hasKey) item.keys.add(key);
      // Only the first outcome counts; later ones still have their text kept.
      if (hasOutcome && item.status === "taken") end(item, outcome);
      return { ok: true };
    },

    cancel(id) {
      expireOverdue(now());
      const item = items.get(id);
      if (!item) return refuse("item not found");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
      end(item, "cancelled");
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
      expireOverdue(now());
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Expiry:** an item expires at exactly 24 hours. Pausing doesn't stop the clock, so items can expire during a pause.
- **Later outcomes:** a second outcome on a finished item returns `ok` and keeps its text, but the status doesn't change.
- **Repeated keys:** a repeat is ignored entirely, even if its text or outcome differs. A refused report doesn't use up its key, and only the item's worker can repeat one.
- **Report contents:** an outcome without text is accepted and adds no message. A report with neither is refused.
- **Cancelling while paused:** this is allowed.
- **Redaction:** this covers common token formats, private keys, passwords in URLs and assignments like `API_KEY=...`. It works by pattern, so it can miss unusual secrets or occasionally hide harmless text. Prompts are stored unchanged, because the rule only covers messages.
- **Ids:** these are random UUIDs, so a worker left over from before a restart can't report on a new item by accident.
- **Memory:** ended items are kept so they can still be read, which means a long-running process will grow over time.