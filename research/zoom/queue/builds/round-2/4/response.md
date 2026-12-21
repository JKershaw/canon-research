```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[redacted]";

// Patterns lean towards over-redacting: a mangled word in a message costs less
// than a stored credential.
const CREDENTIAL_PATTERNS = [
  // Private key blocks, including ones cut off before their END line.
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY[A-Z ]*-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY[A-Z ]*-----|$)/g,
    REDACTED,
  ],
  // GitHub
  [/(?<![A-Za-z0-9])(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm
  [/(?<![A-Za-z0-9])(?:glpat-|npm_)[A-Za-z0-9_-]{16,}/g, REDACTED],
  // OpenAI, Anthropic and similar
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  // Stripe
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]+/g, REDACTED],
  // Slack
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]+/g, REDACTED],
  // AWS access key ids
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  // Google API keys
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9_-])eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g, REDACTED],
  // Authorization header values
  [/\b(Bearer|Basic)[ \t]+[A-Za-z0-9._~+/-]{16,}=*/gi, `$1 ${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments: PASSWORD=..., "api_key": "...", client_secret: ...
  [
    /((?:password|passwd|secret|token|(?:api|access|secret|private)[_-]?key)["']?[ \t]*[:=][ \t]*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;]{6,})/gi,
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

function isFilledString(value) {
  return typeof value === "string" && value.trim() !== "";
}

export function createQueue({ now = Date.now } = {}) {
  /** Every item ever added, by id, in the order added. */
  const records = new Map();
  /** Task -> its most recent record, used to refuse duplicates. */
  const latestByTask = new Map();
  let paused = false;

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  function refresh(record) {
    if (record.status === "waiting" && now() - record.addedAt >= EXPIRY_MS) {
      record.status = "expired";
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot alter the queue's own state.
  function snapshot(record) {
    return {
      id: record.id,
      task: record.task,
      prompt: record.prompt,
      status: record.status,
      worker: record.worker,
      messages: record.messages.map((message) => ({ ...message })),
    };
  }

  function add(input) {
    const { task, prompt } = input ?? {};
    if (!isFilledString(task)) return refuse("task must be a non-empty string");
    if (!isFilledString(prompt)) {
      return refuse("prompt must be a non-empty string");
    }

    const existing = latestByTask.get(task);
    if (existing) {
      const { status } = refresh(existing);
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
      addedAt: now(),
      reportKeys: new Set(),
    };
    records.set(record.id, record);
    latestByTask.set(task, record);
    return { ok: true, id: record.id };
  }

  /** Items available to take, oldest first. Empty while paused. */
  function poll() {
    if (paused) return [];
    const available = [];
    for (const record of records.values()) {
      if (refresh(record).status === "waiting") {
        available.push(snapshot(record));
      }
    }
    return available;
  }

  function take(id, worker) {
    if (!isFilledString(worker)) {
      return refuse("worker must be a non-empty string");
    }
    const record = find(id);
    if (!record) return refuse("not found");
    if (record.status !== "waiting") {
      return refuse(`item is ${record.status}`);
    }
    if (paused) return refuse("queue is paused");

    record.status = "taken";
    record.worker = worker;
    return { ok: true, item: snapshot(record) };
  }

  /**
   * Record a message, an outcome, or both. Repeating a `key` on the same item
   * succeeds without recording anything, so a worker can safely retry.
   */
  function report(id, worker, details) {
    const { text, outcome, key } = details ?? {};
    const hasText = text != null && text !== "";
    const hasOutcome = outcome != null;

    if (hasText && typeof text !== "string") {
      return refuse("text must be a string");
    }
    if (hasOutcome && outcome !== "done" && outcome !== "failed") {
      return refuse('outcome must be "done" or "failed"');
    }
    if (key != null && !isFilledString(key)) {
      return refuse("key must be a non-empty string");
    }
    if (!hasText && !hasOutcome) return refuse("text or outcome is required");

    const record = find(id);
    if (!record) return refuse("not found");
    if (record.worker === null) {
      return refuse(`item is ${record.status}, not taken`);
    }
    if (record.worker !== worker) {
      return refuse("item belongs to another worker");
    }
    if (key != null && record.reportKeys.has(key)) return { ok: true };

    // The first outcome stands. Repeating it is harmless; contradicting it is
    // refused outright, so the worker knows nothing was recorded.
    if (hasOutcome && record.status !== "taken" && record.status !== outcome) {
      return refuse(`item is already ${record.status}`);
    }

    if (hasText) record.messages.push({ text: redact(text), at: now() });
    if (hasOutcome) record.status = outcome;
    if (key != null) record.reportKeys.add(key);
    return { ok: true };
  }

  function cancel(id) {
    const record = find(id);
    if (!record) return refuse("not found");
    if (record.status !== "waiting") {
      return refuse(`item is ${record.status}`);
    }
    record.status = "cancelled";
    return { ok: true };
  }

  /** Stop handing out work. Adding, reporting and cancelling still function. */
  function pause() {
    paused = true;
    return { ok: true };
  }

  function resume() {
    paused = false;
    return { ok: true };
  }

  function get(id) {
    const record = find(id);
    return record ? snapshot(record) : null;
  }

  return { add, poll, take, report, cancel, pause, resume, get };
}
```

I haven't run this. These are the choices I made where the definition was open:

- **Pausing:** `poll()` returns nothing and `take()` is refused, even for an item polled before the pause. Everything else still works. The 24-hour expiry keeps counting while paused.
- **Report keys:** `key` makes retries safe. A repeated key on the same item returns `{ ok: true }` and records nothing.
- **Who can report:** only the worker that took the item.
- **Outcomes:** the first one stands. A later message is accepted, but a report with the opposite outcome is refused in full, including its text.
- **Optional text:** a report needs text, an outcome or both. An outcome on its own adds no message.
- **Redaction:** it covers common token formats, private keys, passwords in URLs and assignments like `password=...`. It sometimes removes harmless text, and it can't recognise every secret. Prompts are stored unchanged, since the rule only mentions messages.
- **Duplicate tasks:** task names must match exactly, including case and spaces.

**Stuck tasks:** your rules mean that if a worker takes an item and disappears, that task is blocked for good. The item can't be handed out again or cancelled, and new items for the task are refused. The only way out is a report under that worker's name, so you may want an operator-only way to mark such items as failed.

**Memory:** finished items are never removed, so a long-running process will slowly use more memory.