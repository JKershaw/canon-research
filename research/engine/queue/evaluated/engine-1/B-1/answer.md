This module has not been run or tested, since I have no way to execute code here.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule runs against the original text and yields [start, end) spans.
// Overlapping spans are merged at the end, so one rule's replacement can never
// hide context from another. Reports have no size limit, so the patterns are
// written to avoid catastrophic backtracking.
// ---------------------------------------------------------------------------

// Keys recognised by prefix, only when not directly after a letter or digit.
const PREFIXED_KEYS = [
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,9})?/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])(?:xoxe\.)?xox[abceoprs]-[A-Za-z0-9-]{10,}/g,
  /(?<![A-Za-z0-9])xoxd-[A-Za-z0-9%+/=_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, // OpenAI and Anthropic
  /(?<![A-Za-z0-9])[sr]k_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}/g, // Stripe
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

function findPrivateKeys(text, spans) {
  const begin = /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
  const end = /-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
  let match;
  while ((match = begin.exec(text)) !== null) {
    end.lastIndex = begin.lastIndex;
    const stop = end.exec(text) ? end.lastIndex : text.length;
    spans.push([match.index, stop]);
    begin.lastIndex = stop;
  }
}

function findGitHubTokens(text, spans) {
  const token = /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))([A-Za-z0-9_]+)/g;
  // The rest of an embedded JWT, whether complete or cut off in its payload.
  const jwtRest = /\.(?:[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)?|ey[A-Za-z0-9_-]*)/y;
  for (const match of text.matchAll(token)) {
    let end = match.index + match[0].length;
    if (/(?:^|_)eyJ/.test(match[1])) {
      jwtRest.lastIndex = end;
      if (jwtRest.test(text)) end = jwtRest.lastIndex;
    }
    spans.push([match.index, end]);
  }
}

function findJsonWebTokens(text, spans) {
  // Three parts, or five for an encrypted token.
  const rest = /\.[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)?/y;
  for (const match of text.matchAll(/[A-Za-z0-9_-]+/g)) {
    const header = match[0].indexOf('eyJ');
    if (header === -1) continue;
    rest.lastIndex = match.index + match[0].length;
    if (rest.test(text)) spans.push([match.index + header, rest.lastIndex]);
  }
}

/** Bearer tokens and Basic credentials. `pattern` captures the value in a lookahead. */
function findAuthValues(text, pattern, minLength, spans) {
  for (const match of text.matchAll(pattern)) {
    const value = match[1];
    let length = value.length;
    // Leave sentence punctuation outside the redaction.
    while (length > 0 && '.:!?'.includes(value[length - 1])) length -= 1;
    if (length < minLength) continue;
    const start = match.index + match[0].length;
    spans.push([start, start + length]);
  }
}

const BEARER = /(?<![A-Za-z0-9])bearer[ \t]+(?=([^\s"'`,;()<>{}[\]\\]+))/gi;
const BASIC_HEADER =
  /authorization(?:\\?["'`])?[ \t]*:[ \t]*(?:\\?["'`][ \t]*)?basic[ \t]+(?=([^\s"'`,;()<>{}[\]\\]+))/gi;

function findUrlPasswords(text, spans) {
  for (const match of text.matchAll(/:\/\/([^\s/:@"<>]*):([^\s/@"<>]+)@/g)) {
    const start = match.index + '://'.length + match[1].length + ':'.length;
    spans.push([start, start + match[2].length]);
  }
}

function findAssignments(text, spans) {
  const name =
    /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]\s*["'`]?/gi;
  const value = /[^\s"'`,;()]*/y;
  // End of the last value scanned. A later assignment inside that same run
  // ends at the same place, so the run is never scanned twice.
  let end = 0;
  for (const match of text.matchAll(name)) {
    const start = match.index + match[0].length;
    if (start >= end) {
      value.lastIndex = start;
      value.test(text);
      end = value.lastIndex;
    }
    if (end - start >= 8) spans.push([start, end]);
  }
}

function redact(text) {
  const spans = [];
  findPrivateKeys(text, spans);
  findGitHubTokens(text, spans);
  findJsonWebTokens(text, spans);
  for (const pattern of PREFIXED_KEYS) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  findAuthValues(text, BEARER, 16, spans);
  findAuthValues(text, BASIC_HEADER, 1, spans);
  findUrlPasswords(text, spans);
  findAssignments(text, spans);

  spans.sort((a, b) => a[0] - b[0]);
  const parts = [];
  let position = 0;
  for (const [start, end] of spans) {
    if (start >= position) {
      parts.push(text.slice(position, start), REDACTED);
      position = end;
    } else if (end > position) {
      position = end;
    }
  }
  parts.push(text.slice(position));
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record; never removed
  const waiting = new Set(); // waiting records, oldest first
  const latestByTask = new Map(); // task -> most recently added record
  let lastId = 0;
  let paused = false;

  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record && refresh(record);
  }

  // Callers get copies, so they cannot change what the queue holds.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const previous = latestByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).status)) {
        return refuse('task already has an active item');
      }

      lastId += 1;
      const record = {
        id: `item-${lastId}`,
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
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is empty');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) return refuse('item belongs to another worker');

      const { text, outcome, key } = details ?? {};
      if (key !== undefined && record.keys.has(key)) return ok();

      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (text === undefined && outcome === undefined) return refuse('nothing to report');

      if (text !== undefined) record.messages.push({ text: redact(text), at: now() });
      // The first outcome stands.
      if (outcome !== undefined && record.status === 'taken') record.status = outcome;
      if (key !== undefined) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
      waiting.delete(record);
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
      return record ? view(record) : null;
    },
  };
}
```

Choices I made where the definition was open:

- **Polling:** `poll()` returns the waiting items, oldest first.
- **Pausing:** while paused, `poll()` returns nothing and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- **Redaction scope:** only report text is redacted. Prompts are stored as given, because the worker needs them intact.
- **Bearer and Basic values:** they must be on the same line as the word `Bearer` or `Basic`. Trailing sentence punctuation is left in place.