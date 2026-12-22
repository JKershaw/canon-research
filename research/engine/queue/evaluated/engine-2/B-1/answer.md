This module implements the whole definition. I couldn't run code here, so it is untested.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every detector looks at the original text and reports [start, end) spans.
// Overlapping spans are merged at the end, so no detector can hide a secret
// from another by rewriting the text first.
// ---------------------------------------------------------------------------

const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

const SERVICE_KEYS = [
  /ghp_\w+/g, // replaced even straight after a letter or digit
  /(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)\w+/g,
  /(?<![A-Za-z0-9])glpat-[\w-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[\w-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g,
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_\w{10,}/g,
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/g,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,
];

// Matches only at the start of a run, which keeps the scan linear.
const JWT_CANDIDATE = /(?<![\w-])[\w-]+(?=(\.[\w-]+\.[\w-]*))/g;

const BEARER = /(?<![A-Za-z0-9])bearer\s+(?:\\*["'`])?/gi;
const BASIC =
  /authorization(?:\\*["'`])?\s*:\s*(?:\\*["'`])?basic\s+(?:\\*["'`])?/gi;
const AUTH_VALUE = /[^\s"'`,;&<>()[\]{}\\]*/y;

const URL_PASSWORD = /:\/\/[^\s/?#:"<>]*:([^\s/?#"<>]+)@/g;

// Compound names come first so that "secret_key" is not read as just "secret".
const SECRET_NAME =
  /(?:api|access|private|secret)[_.\- ]?key|password|passwd|secret|token/gi;
const ASSIGN = /(?:\\*["'`])?\]?[ \t]*(?::=|=>|=(?!=)|:(?!:))[ \t]*/y;
const OPENING_QUOTE = /(\\*)(["'`])/y;
// What may follow , ; & or | for it to count as the end of an unquoted value.
const NEXT_FIELD = /$|\s|["'`{}[\]]|[A-Za-z_][\w.-]{0,64}["']?[=:]/y;

function matchAt(regex, text, index) {
  regex.lastIndex = index;
  return regex.exec(text);
}

function findJwts(text, spans) {
  let covered = 0;
  for (const match of text.matchAll(JWT_CANDIDATE)) {
    const [head, rest] = match;
    const offset = head.indexOf('eyJ');
    if (offset === -1 || head.length - offset < 11) continue;
    const start = match.index + offset;
    if (start < covered) continue;
    covered = match.index + head.length + rest.length;
    spans.push([start, covered]);
  }
}

function findAuthValues(text, spans) {
  const read = (from) =>
    matchAt(AUTH_VALUE, text, from)[0].replace(/[.:!?]+$/, '');

  for (const match of text.matchAll(BEARER)) {
    const start = match.index + match[0].length;
    const value = read(start);
    // Trailing "=" is redacted but does not count towards the minimum.
    if (value.replace(/=+$/, '').length >= 16) {
      spans.push([start, start + value.length]);
    }
  }

  for (const match of text.matchAll(BASIC)) {
    const start = match.index + match[0].length;
    const value = read(start);
    if (value.length > 0) spans.push([start, start + value.length]);
  }
}

function quotedValue(text, from, opening) {
  const [whole, escapes, quote] = opening;
  const start = from + whole.length;
  let end = start;
  let closed = false;

  while (end < text.length && text[end] !== '\n' && text[end] !== '\r') {
    if (escapes ? text.startsWith(whole, end) : text[end] === quote) {
      closed = true;
      break;
    }
    end += !escapes && text[end] === '\\' ? 2 : 1;
  }
  end = Math.min(end, text.length);

  // An unmatched quote before punctuation closes an earlier string,
  // as in: log("Enter password:", input)
  if (!closed && /[\s,;+.)\]}]/.test(text[start] ?? '')) return null;
  return [start, end];
}

function unquotedValue(text, start, inQuery) {
  let end = start;
  for (; end < text.length; end += 1) {
    const char = text[end];
    const next = text[end + 1];
    if (/\s/.test(char)) break;
    if (char === '<' && next === '/') break;
    if (/["'`]/.test(char) && /^$|[\s,;:&.)\]}>]/.test(next ?? '')) break;
    if (inQuery && (char === '&' || char === '#')) break;
    if (/[,;&|]/.test(char) && matchAt(NEXT_FIELD, text, end + 1)) break;
  }

  // Drop sentence punctuation and brackets that belong to the surrounding text.
  const value = text.slice(start, end);
  const count = (char) => value.split(char).length - 1;
  const unbalanced = {
    ')': count(')') - count('('),
    ']': count(']') - count('['),
    '}': count('}') - count('{'),
  };
  for (; end > start; end -= 1) {
    const last = text[end - 1];
    if (unbalanced[last] > 0) unbalanced[last] -= 1;
    else if (!/[.,;:"'`]/.test(last)) break;
  }
  return [start, end];
}

function findAssignments(text, spans) {
  for (const match of text.matchAll(SECRET_NAME)) {
    const operator = matchAt(ASSIGN, text, match.index + match[0].length);
    if (!operator) continue;
    const from = ASSIGN.lastIndex;

    let nameStart = match.index;
    while (nameStart > 0 && /[\w.-]/.test(text[nameStart - 1])) nameStart -= 1;
    const inQuery = /[?&]/.test(text[nameStart - 1] ?? '');

    const opening = matchAt(OPENING_QUOTE, text, from);
    const span = opening
      ? quotedValue(text, from, opening)
      : unquotedValue(text, from, inQuery);
    if (span && span[1] - span[0] >= 8) spans.push(span);
  }
}

function redact(text) {
  const spans = [];

  for (const pattern of [PRIVATE_KEY, ...SERVICE_KEYS]) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  for (const match of text.matchAll(URL_PASSWORD)) {
    const end = match.index + match[0].length - 1; // the "@"
    spans.push([end - match[1].length, end]);
  }
  findJwts(text, spans);
  findAuthValues(text, spans);
  findAssignments(text, spans);

  spans.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of spans) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = '';
  let copied = 0;
  for (const [start, end] of merged) {
    result += text.slice(copied, start) + MARK;
    copied = end;
  }
  return result + text.slice(copied);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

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

export function createQueue({ now }) {
  const items = new Map();
  const waiting = new Set(); // insertion order, so oldest first
  const latestByTask = new Map();
  let paused = false;
  let sequence = 0;

  // Expiry is applied lazily, whenever an item is looked at.
  function refresh(item) {
    if (item.status === 'waiting' && now() - item.addedAt >= EXPIRY_MS) {
      item.status = 'expired';
      waiting.delete(item);
    }
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item ? refresh(item) : null;
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const previous = latestByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).status)) {
        return refuse('task already has an active item');
      }

      sequence += 1;
      const item = {
        id: `item-${sequence}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      latestByTask.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      if (paused) return [];
      for (const item of waiting) refresh(item);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      if (isBlank(worker)) return refuse('worker name is empty');
      const item = find(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(item);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, details) {
      const { text = null, outcome = null, key = null } = details ?? {};
      const item = find(id);
      if (!item) return refuse('unknown item');
      if (item.worker === null || item.worker !== worker) {
        return refuse('item is not held by this worker');
      }
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('invalid outcome');
      }
      if (key !== null && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      if (key !== null && item.keys.has(key)) return { ok: true };
      if (text !== null && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (text === null && outcome === null) return refuse('empty report');

      if (text !== null) {
        item.messages.push({ text: redact(text), at: now() });
      }
      // The first outcome stands.
      if (outcome !== null && item.status === 'taken') item.status = outcome;
      if (key !== null) item.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      item.status = 'cancelled';
      waiting.delete(item);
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
      const item = find(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

**Choices I made where the definition was open**

- **Expiry:** an item expires at exactly 24 hours.
- **Copies:** returned items are copies, so callers can't change the queue's state through them.
- **Report checks:** the worker and outcome are checked before the duplicate `key`. A repeated key therefore never lets another worker, or an invalid outcome, through.
- **Names with separators:** `api key`, `api-key`, `api.key` and `apiKey` all count as secret names.
- **Assigned values:** quoted values may contain spaces. Unquoted values stop at whitespace or an obvious field separator, and leave sentence punctuation in place.
- **Code references:** something like `token = process.env.TOKEN` is redacted too, because the value is 8 or more characters assigned to a matching name.

Credential detection by pattern is the part most likely to have edge cases. Test it against samples of your workers' real output before relying on it.