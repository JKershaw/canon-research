```javascript
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Each rule marks a secret in the ORIGINAL text: capture group 1 if present,
// otherwise the whole match. Overlapping marks are merged, so no rule ever
// sees (or is confused by) another rule's replacement.
const SECRET_PATTERNS = [
  // Private key blocks (PEM, OpenSSH, PGP, SSH2). No end line: through to the end.
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-{4,5}|$)/dg,

  // GitHub tokens, including the form with an embedded JWT. Any length.
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:\w*eyJ[\w-]*(?:\.ey[\w-]*(?:\.[\w-]*)?|\.[\w-]{10,}\.[\w-]*)?|\w+)/dg,

  // JSON Web Tokens (signed or encrypted), anywhere.
  /eyJ[\w-]{5,}\.[\w-]*\.[\w-]*(?:\.[\w-]+\.[\w-]+)?/dg,

  // Keys recognised by prefix.
  /(?<![A-Za-z0-9])(?:glpat|gldt|glrt|glptt|glsoat|glcbt|glft|glimt|glagent|gloas)-[\w-]{10,}(?:\.[\w-]{2}\.[\w-]{9,})?/dg,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/dg,
  /(?<![A-Za-z0-9])xox[abcdeoprs]-[A-Za-z0-9%-]{10,}/dg,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/dg, // OpenAI and Anthropic
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/dg, // Stripe
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16,}/dg, // AWS
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/dg, // Google

  // Bearer tokens of 16 characters or more (trailing punctuation is not counted).
  /(?<![A-Za-z0-9])bearer[ \t]+([^\s"'`,;()<>[\]{}\\]{15,}[^\s"'`,;()<>[\]{}\\.:!?])/dgi,

  // Basic credentials, of any length, only in an Authorization header.
  /authorization(?:\\?["'`])?[ \t]*:[ \t]*(?:\\?["'`])?basic[ \t]+([\w+/=-]+)/dgi,
];

// Password in a URL. The scheme is not matched, which keeps long inputs fast.
const URL_PASSWORD = /:\/\/[^\s/?#@:"'`[\]]*:([^\s@"'`]+)@/dg;

const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\?["'`])?\s*[:=](?![=:>])\s*(\\?["'`])?([^\s"'`,;()]{8,})/dgi;

function findSecrets(text) {
  const spans = [];

  for (const pattern of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push(match.indices[1] ?? match.indices[0]);
    }
  }

  for (const match of text.matchAll(URL_PASSWORD)) {
    // "host:8080/path@thing" is a port and a path, not a password.
    if (!/^\d*[/?#]/.test(match[1])) spans.push(match.indices[1]);
  }

  const assignment = new RegExp(ASSIGNMENT);
  let match;
  while ((match = assignment.exec(text)) !== null) {
    let [start, end] = match.indices[2];
    // Resume at the value, in case it is itself the name of another setting.
    assignment.lastIndex = start;
    // In escaped JSON (\"value\"), the last backslash belongs to the quote.
    if (match[1]?.startsWith('\\') && match[2].endsWith('\\')) end -= 1;
    if (end - start >= 8) spans.push([start, end]);
  }

  return spans;
}

function redact(text) {
  const spans = findSecrets(text).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of spans) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = '';
  let position = 0;
  for (const [start, end] of merged) {
    result += text.slice(position, start) + REDACTED;
    position = end;
  }
  return result + text.slice(position);
}

const ok = (extra = {}) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isNonBlank = (value) => typeof value === 'string' && value.trim() !== '';

export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  const activeByTask = new Map(); // task -> its latest record
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.item.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.item.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record && refresh(record);
  }

  // Callers get copies, so they cannot change the queue's state.
  function copy({ item }) {
    return { ...item, messages: item.messages.map((message) => ({ ...message })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isNonBlank(prompt)) return refuse('prompt is empty');

      const previous = activeByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).item.status)) {
        return refuse('task already has an active item');
      }

      const id = String(nextId++);
      const record = {
        item: { id, task, prompt, status: 'waiting', worker: null, messages: [] },
        addedAt: now(),
        keys: new Set(),
      };
      records.set(id, record);
      activeByTask.set(task, record);
      return ok({ id });
    },

    // Items available to take, oldest first. Nothing is offered while paused.
    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter((record) => refresh(record).item.status === 'waiting')
        .map(copy);
    },

    take(id, worker) {
      if (!isNonBlank(worker)) return refuse('worker name is empty');
      if (paused) return refuse('queue is paused');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.item.status !== 'waiting') return refuse(`item is ${record.item.status}`);

      record.item.status = 'taken';
      record.item.worker = worker;
      return ok({ item: copy(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      const { item } = record;
      if (item.worker === null || item.worker !== worker) {
        return refuse('item is not held by this worker');
      }
      if (key !== undefined && record.keys.has(key)) return ok();

      if (text === undefined && outcome === undefined) return refuse('nothing to report');
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');

      if (text !== undefined) item.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && item.status === 'taken') item.status = outcome;
      if (key !== undefined) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.item.status !== 'waiting') return refuse(`item is ${record.item.status}`);
      record.item.status = 'cancelled';
      return ok();
    },

    pause() {
      paused = true;
      return ok();
    },

    resume() {
      paused = false;
      return ok();
    },

    get(id) {
      const record = find(id);
      return record ? copy(record) : null;
    },
  };
}
```

I haven't run this code, because I have no way to execute anything here.

Choices I made where the definition was open:

- **Pause:** `poll()` returns nothing and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- **Poll:** it returns only waiting items, oldest first.
- **Redaction scope:** only report text is redacted. Prompts are stored as given, so workers receive exactly what was added.
- **Returned items:** they are copies, and `worker` is `null` until an item is taken.