```js
import { randomUUID } from 'node:crypto';

const WAITING_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[redacted]';

// Each entry is [pattern, replacement]. These lean towards over-redacting:
// a mangled word in a message is cheaper than a stored credential.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // GitHub
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9]{30,}/g, REDACTED],
  [/github_pat_[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, npm, Hugging Face
  [/(?<![A-Za-z0-9])(?:glpat-|npm_|hf_)[A-Za-z0-9_-]{16,}/g, REDACTED],
  // OpenAI and Anthropic style keys, then Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, REDACTED],
  // Slack, AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g, REDACTED],
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // Authorization headers and bare bearer tokens
  [/(authorization["']?\s*[:=]\s*["']?(?:basic|bearer|token)\s+)[^\s"']+/gi, `$1${REDACTED}`],
  [/(\bbearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi, `$1${REDACTED}`],
  // Passwords inside URLs: scheme://user:password@host
  [/(:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments such as DB_PASSWORD=... or "api_key": "..."
  [/((?:password|passwd|pwd|secret)["']?\s*[:=]\s*["']?)[^\s"',;]{6,}/gi, `$1${REDACTED}`],
  // Requires a digit, so that "token: invalid" stays readable
  [
    /((?:token|api[_-]?key|access[_-]?key|secret[_-]?key)["']?\s*[:=]\s*["']?)(?=[^\s"',;]*\d)[^\s"',;]{6,}/gi,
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
const isFilledString = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now }) {
  // Every item ever added, by id.
  const records = new Map();
  // Items that are waiting or taken, by task, oldest first.
  const openByTask = new Map();
  let paused = false;

  function close(record, status) {
    record.status = status;
    openByTask.delete(record.task);
  }

  // Expiry is applied whenever a record is looked at, so no timer is needed.
  // Once recorded it sticks, even if the clock later moves backwards.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= WAITING_LIFETIME_MS) {
      close(record, 'expired');
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot alter the queue's own state.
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
      if (!isFilledString(task)) return refuse('task must be a non-empty string');
      if (!isFilledString(prompt)) return refuse('prompt must be a non-empty string');

      const existing = openByTask.get(task);
      if (existing && ['waiting', 'taken'].includes(refresh(existing).status)) {
        return refuse(`task already has a ${existing.status} item`);
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        reportsByKey: new Map(),
      };
      records.set(record.id, record);
      openByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    // Lists what can be taken right now, oldest first. Does not claim anything.
    poll() {
      if (paused) return [];
      const items = [];
      for (const record of openByTask.values()) {
        if (refresh(record).status === 'waiting') items.push(toItem(record));
      }
      return items;
    },

    take(id, worker) {
      if (!isFilledString(worker)) return refuse('worker must be a non-empty string');
      const record = find(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, input) {
      const { text, outcome: givenOutcome, key: givenKey } = input ?? {};
      const outcome = givenOutcome ?? null;
      const key = givenKey ?? null;

      if (typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== null && typeof key !== 'string') return refuse('key must be a string');
      if (outcome === null && text.trim() === '') {
        return refuse('text must not be empty without an outcome');
      }

      const record = find(id);
      if (!record) return refuse('item not found');
      if (record.worker === null) return refuse(`item is ${record.status}, not taken`);
      if (record.worker !== worker) return refuse('item belongs to another worker');

      const safeText = redact(text);

      // A repeated key is a retry: acknowledge it without storing it twice.
      // Different content under a used key is refused, not silently dropped.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === safeText && earlier.outcome === outcome
          ? { ok: true }
          : refuse('key was already used for a different report');
      }

      // The first outcome is final; later messages are still welcome.
      if (outcome !== null && record.status !== 'taken' && record.status !== outcome) {
        return refuse(`item is already ${record.status}`);
      }

      record.messages.push({ text: safeText, at: now() });
      if (key !== null) record.reportsByKey.set(key, { text: safeText, outcome });
      if (outcome !== null && record.status === 'taken') close(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      close(record, 'cancelled');
      return { ok: true };
    },

    // Pausing stops items being handed out. Adding, reporting, cancelling and
    // reading still work, and waiting items keep ageing towards expiry.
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

I haven't run this. Where the definition was open, I chose:

- **Pause:** `poll()` returns an empty array and `take()` is refused. Everything else keeps working, and waiting items still expire on schedule.
- **Taking twice:** `take()` is refused on an item that's already taken, even for the same worker. A worker that lost the response can use `get(id)`.
- **Report keys:** repeating a report with the same `key` returns `{ ok: true }` without storing it again. Reusing a key with different content is refused, so no message is silently lost.
- **Outcomes:** the first outcome is final. The worker can still add messages, but a report that tries to change `done` to `failed`, or the reverse, is refused.
- **Who can report:** only the worker that took the item.
- **Redaction:** this covers common token formats, private keys, passwords in URLs and assignments like `password=...`. It's pattern matching, so an unusual credential can get through. Only messages are redacted; prompts are stored as given.

**Silent workers:** because a taken item can't be cancelled or handed out again, a worker that dies blocks its task indefinitely. The only way to free it is to report an outcome under that worker's name. If that's likely to happen, consider adding an operator-only method to mark an item as failed.

Finished items are also kept for the life of the process, so a long-running queue will need some form of cleanup.