```js
const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

/* ---------------------------------------------------------------- redaction */

// Reports have no size limit, so every pattern here is written to run in roughly
// linear time. A hostile or accidental multi-megabyte log must not stall the queue.

// Multi-line key material as [start, end] markers. No end marker means "to the end".
const KEY_BLOCKS = [
  [
    /-{4,5} ?BEGIN [A-Z0-9 ]*?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/gi,
    /-{4,5} ?END [A-Z0-9 ]*?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/gi,
  ],
  [/PuTTY-User-Key-File-\d+:/g, /Private-(?:MAC|Hash): *[0-9a-f]+/gi],
];

// ghp_ matches anywhere. The other prefixes must not follow a letter or digit.
// The first body alternative is the form with an embedded JSON Web Token.
const GITHUB =
  /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))(?:(?:[A-Za-z0-9_]*_)?eyJ[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){0,2}|[A-Za-z0-9_]+)/g;

// The dotted tail is optional so that a long dotless run is consumed once,
// not rescanned from every "eyJ" inside it. Covers signed and encrypted tokens.
const JWT =
  /eyJ[A-Za-z0-9_-]*(\.eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*|\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){3}|\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*)?/g;

const PREFIXED_KEYS = [
  // GitLab
  /(?<![A-Za-z0-9])(?:(?:glpat|gloas|gldt|glrtr?|glcbt|glptt|glft|glimt|glagent|glsoat|glffct|glwt)-|GR1348941)[A-Za-z0-9_-]{10,}(?:\.[0-9a-z]{2}\.[0-9a-z]{9})?/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  // Slack (app tokens, xapp-, are deliberately not matched)
  /(?<![A-Za-z0-9])(?:xoxe\.)?xox[abcdeoprs]-[A-Za-z0-9_%-]{10,}/g,
  // OpenAI and Anthropic
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  // Stripe secret and restricted
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}/g,
  // Google API keys
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

const BASIC_HEADER =
  /(authorization[\\"'`]*[ \t]*:\s*(?:[\\"'`]+\s*)?basic[ \t]+)([A-Za-z0-9+\/=_.:~%-]+)/gi;

const BEARER = /(bearer[ \t]+)([A-Za-z0-9._~+\/=%|:!@#$^&*-]{16,})/gi;

// Applied to the text immediately after each "://".
const URL_USERINFO = /^(?!\[[0-9a-f:.]*\])([^\s\/?#@:"]*:)([^\s@"`<>]+)(?=@)/i;

const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\*["'`])?\s*[=:](?![=:>])\s*(?:\\*["'`])?)([^\s"'`,;()]{8,})/gi;

function redactBlocks(text, begin, end) {
  let output = '';
  let copied = 0;
  let match;
  begin.lastIndex = 0;
  while ((match = begin.exec(text)) !== null) {
    end.lastIndex = begin.lastIndex;
    const stop = end.exec(text) ? end.lastIndex : text.length;
    output += text.slice(copied, match.index) + REDACTED;
    copied = begin.lastIndex = stop;
  }
  return output + text.slice(copied);
}

// Redacts `value` but keeps trailing punctuation, which belongs to the sentence
// or the surrounding syntax. A loop, because an end-anchored regex can go quadratic.
function redactValue(match, head, value, punctuation, minLength) {
  let end = value.length;
  while (end > 0 && punctuation.includes(value[end - 1])) end -= 1;
  return end < minLength ? match : head + REDACTED + value.slice(end);
}

function redactUrlPasswords(text) {
  return text
    .split('://')
    .map((part, index) =>
      index === 0
        ? part
        : part.replace(URL_USERINFO, (match, user, password) =>
            // "host:8080/users/@me" is a port and a path, not a password.
            /^\d{1,5}[\/?#]/.test(password) ? match : user + REDACTED,
          ),
    )
    .join('://');
}

// Order matters: whole blocks and whole tokens go first, so that a later, looser
// rule cannot cut one in half and leave the remainder behind.
function redact(input) {
  let text = input;
  for (const [begin, end] of KEY_BLOCKS) text = redactBlocks(text, begin, end);

  text = text
    .replace(GITHUB, REDACTED)
    .replace(JWT, (match, tail) =>
      tail === undefined || match.indexOf('.') < 8 ? match : REDACTED,
    );

  for (const pattern of PREFIXED_KEYS) text = text.replace(pattern, REDACTED);

  text = text
    .replace(BASIC_HEADER, (match, head, value) => redactValue(match, head, value, '.:', 1))
    .replace(BEARER, (match, head, value) => redactValue(match, head, value, '.:!*', 16));

  text = redactUrlPasswords(text);

  return text.replace(ASSIGNMENT, (match, head, value) =>
    // "x-access-token:[REDACTED]@github.com" is already handled; keep the host.
    value.startsWith(`${REDACTED}@`) ? match : redactValue(match, head, value, '\\', 8),
  );
}

/* -------------------------------------------------------------------- queue */

const isBlank = (value) => typeof value !== 'string' || value.trim() === '';
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> record; never deleted
  const waiting = new Set(); // records that can still be taken, oldest first
  const latestByTask = new Map(); // exact task name -> most recent record
  let lastId = 0;
  let paused = false;

  // Expiry is applied lazily, on every path that reads or changes a status.
  // Once applied it sticks, even if the clock is later set back.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= DAY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so editing a returned item cannot change the queue.
  function snapshot({ id, task, prompt, status, worker, messages }) {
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
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt must be a non-blank string');

      const previous = latestByTask.get(task);
      if (previous) {
        const { status } = refresh(previous);
        if (status === 'waiting' || status === 'taken') {
          return refuse('task already has an open item');
        }
      }

      const record = {
        id: String(++lastId),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker must be a non-blank string');
      if (paused) return refuse('queue is paused');

      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('no such item');
      // Ownership comes before the retry check, so keys reveal nothing to others.
      if (record.worker === null || record.worker !== worker) {
        return refuse('only the worker that took the item can report on it');
      }

      const { text, outcome, key } = details ?? {};
      if (key != null && record.keys.has(key)) return { ok: true };

      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text == null && outcome == null) return refuse('report needs text or an outcome');

      // Build the message before changing anything, so a failure leaves no half-report.
      const message = text == null ? null : { text: redact(text), at: now() };

      if (message) record.messages.push(message);
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key != null) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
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
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this code, so treat the redaction patterns in particular as untested.

**Choices I made where the definition was open**
- `poll` returns only waiting items, oldest first.
- While paused, `poll` returns nothing and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- Only report text is redacted. Prompts are stored as given, because changing them would change the worker's instructions.

**Ways this can still go wrong**
- **Keys after terminal colour codes or escaped newlines:** in `\x1b[32msk-…` or a literal `\nsk-…`, the key directly follows a letter, so the rules say to leave it. Strip ANSI codes and decode escaped logs before reporting.
- **Split secrets:** a secret divided across two reports won't be recognised reliably.
- **Impersonation:** a worker name is only a label, and `get` shows it to anyone. If callers don't trust each other, authenticate them before calling `report`.
- **Stuck tasks:** as specified, a crashed worker leaves its item taken forever and blocks that task name. If that matters, the rules need an explicit operator release.
- **Memory growth:** items are never removed and text has no size limit, so memory grows until the process restarts.