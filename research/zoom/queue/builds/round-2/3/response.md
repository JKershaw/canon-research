```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Pattern matching cannot catch every secret. These lean towards redacting too much.
const CREDENTIAL_PATTERNS = [
  // PEM private keys, including ones cut off before the END line
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED],
  // GitHub
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9_]+/g, REDACTED],
  [/(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]+/g, REDACTED],
  // GitLab, OpenAI/Anthropic style, Stripe, Slack, npm, Hugging Face
  [/(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{8,}/g, REDACTED],
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  [/(?<![A-Za-z0-9])[rs]k_(?:live|test)_[A-Za-z0-9]{8,}/g, REDACTED],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{8,}/g, REDACTED],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, REDACTED],
  [/(?<![A-Za-z0-9])hf_[A-Za-z0-9]{20,}/g, REDACTED],
  // AWS access key ids, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}/g, REDACTED],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, REDACTED],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g, REDACTED],
  // Authorization headers and bare bearer tokens
  [/(authorization["']?\s*[:=]\s*["']?(?:basic|bearer|token)\s+)[^\s"',;]+/gi, `$1${REDACTED}`],
  [/(\bbearer\s+)[A-Za-z0-9+/=._~-]{16,}/gi, `$1${REDACTED}`],
  // Passwords in URLs: scheme://user:password@host
  [/(:\/\/[^\s:/@]*:)[^\s/@]+(?=@)/g, `$1${REDACTED}`],
  // Assignments such as DB_PASSWORD=..., "api_key": "..."
  [
    /((?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;]{6,})/gi,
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
const isNonBlank = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, kept for the life of the queue
  const waiting = new Map(); // id -> record, oldest first
  const activeTasks = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  // Callers get copies, so they cannot alter the queue's own state.
  const toItem = (record) => ({
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map((message) => ({ ...message })),
  });

  function close(record, status) {
    record.status = status;
    waiting.delete(record.id);
    activeTasks.delete(record.task);
  }

  // Expiry is applied on access, so no timer is needed.
  function expireIfDue(record, time) {
    if (record.status === 'waiting' && time - record.addedAt >= EXPIRY_MS) {
      close(record, 'expired');
    }
  }

  function find(id, time) {
    const record = records.get(id);
    if (record) expireIfDue(record, time);
    return record;
  }

  return {
    // Allowed while paused: pausing stops work going out, not coming in.
    add(input) {
      const { task, prompt } = input ?? {};
      if (!isNonBlank(task)) return refuse('task must be a non-empty string');
      if (!isNonBlank(prompt)) return refuse('prompt must be a non-empty string');

      const time = now();
      const current = find(activeTasks.get(task), time);
      if (current && activeTasks.has(task)) {
        return refuse(`task already has a ${current.status} item`);
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        reportsByKey: new Map(),
      };
      records.set(record.id, record);
      waiting.set(record.id, record);
      activeTasks.set(task, record.id);
      return { ok: true, id: record.id };
    },

    // Lists the items available to take, oldest first. Does not claim them.
    poll() {
      if (paused) return [];
      const time = now();
      for (const record of [...waiting.values()]) expireIfDue(record, time);
      return [...waiting.values()].map(toItem);
    },

    take(id, worker) {
      if (!isNonBlank(worker)) return refuse('worker must be a non-empty string');
      const record = find(id, now());
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(id);
      return { ok: true, item: toItem(record) };
    },

    // Allowed while paused, so work already under way can still be recorded.
    // `key` makes retries safe: the same report sent twice is stored once.
    report(id, worker, input) {
      const { text, outcome: givenOutcome, key: givenKey } = input ?? {};
      const outcome = givenOutcome ?? null;
      const key = givenKey ?? null;
      if (typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done", "failed" or absent');
      }
      if (key !== null && typeof key !== 'string') return refuse('key must be a string');

      const time = now();
      const record = find(id, time);
      if (!record) return refuse('item not found');
      if (record.worker === null) return refuse(`item is ${record.status}`);
      if (record.worker !== worker) return refuse('item belongs to another worker');

      const safeText = redact(text);

      // Checked before the outcome, so a late retry of an earlier report succeeds.
      const earlier = key === null ? undefined : record.reportsByKey.get(key);
      if (earlier) {
        return earlier.text === safeText && earlier.outcome === outcome
          ? { ok: true }
          : refuse('key was already used for a different report');
      }

      if (outcome !== null && record.status !== 'taken' && record.status !== outcome) {
        return refuse(`item is already ${record.status}`);
      }

      record.messages.push({ text: safeText, at: time });
      if (key !== null) record.reportsByKey.set(key, { text: safeText, outcome });
      // Only close once: a newer item may since have been added for this task.
      if (outcome !== null && record.status === 'taken') close(record, outcome);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id, now());
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      close(record, 'cancelled');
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
      const record = find(id, now());
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this. Where the definition was open, I chose the following:

- **Pausing:** while paused, `poll()` returns an empty array and `take()` refuses. Adding, reporting, cancelling and reading still work. The 24-hour expiry clock keeps running.
- **Polling:** `poll()` lists available items oldest first without claiming them. Two workers may see the same item, but only the first `take()` succeeds.
- **Silent workers:** a taken item stays taken until its worker reports an outcome, so a crashed worker blocks new items for that task indefinitely. Your rules imply this, and there is no manual release. You may want an operator-only "mark as failed" method.
- **Reports:** only the worker that took the item can report on it. Once it is finished, further messages are accepted, but an outcome that contradicts the recorded one is refused.
- **Report keys:** `key` is an idempotency key for each item. Repeating an identical report returns `ok` without storing it twice. Reusing a key for different content is refused, so the new message isn't silently lost.
- **Credentials:** redaction covers common token formats, private keys, authorization headers, passwords in URLs and assignments like `password=...`. It may sometimes redact harmless text, and it can't catch every secret.
- **Prompts are not redacted:** the rule only mentions messages, and changing a prompt could break the task. Any credential in a prompt is therefore visible through `poll()`, `take()` and `get()`.
- **Memory:** finished, cancelled and expired items are kept for the life of the queue, so a long-running process will need some form of pruning.