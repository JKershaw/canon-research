```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === '';

/* ------------------------------------------------------------------ */
/* Redaction                                                          */
/*                                                                    */
/* Every rule reports ranges of the original text. Overlapping ranges */
/* are merged and replaced once, so rules never see each other's      */
/* output.                                                            */
/* ------------------------------------------------------------------ */

const REDACTED = '[REDACTED]';

const MIN_BEARER_LENGTH = 16;
const MIN_ASSIGNED_LENGTH = 8;
const MIN_JWT_HEADER_LENGTH = 'eyJ'.length + 8;

// With no END marker, everything to the end of the text counts as the key.
const PRIVATE_KEY =
  /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g;

// A whole run of token characters followed by two more dotted parts. The
// lookbehind pins the match to the start of a run, keeping this linear.
const DOTTED_RUN = /(?<![\w-])([\w-]+)(?=(\.[\w-]+\.[\w-]*))/g;

// The only prefix that is replaced even straight after a letter or digit.
const GITHUB_PERSONAL = /ghp_\w+/g;

const SERVICE_KEY = new RegExp(
  '(?<![A-Za-z0-9])(?:' +
    [
      'gh[ousr]_\\w+',
      'github_pat_\\w+',
      'glpat-[\\w-]{10,}',
      'npm_[A-Za-z0-9]{20,}',
      'xox[a-z]-[\\w-]{10,}',
      'sk-[\\w-]{16,}',
      '[sr]k_(?:live|test)_\\w{10,}',
      'AIza[\\w-]{30,}',
    ].join('|') +
    ')',
  'g',
);

const AWS_KEY = /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g;

// First form: a normal URL, where the password runs to the last "@" before the
// host ends. Second form: a password with an unescaped "/", "?" or "#", taking
// care not to mistake a port followed by a path for one.
const URL_PASSWORD =
  /(?<=[a-z0-9]):\/\/(?:[^\s/?#:"'`]*:((?:[^\s/?#"'`]|'(?=\w))+)@|[^\s/?#:@"'`[]*:(?!\d*[/?#]|\$\{?\w+\}?[/?#])([^\s@"'`]{1,256})(?<!\/)@)/gi;

// These match only what comes before the secret; the value is read separately.
const BEARER_PREFIX =
  /(?<![a-z0-9])bearer(?:[ \t]*[:=][ \t]*|[ \t]+)\\{0,3}["'`]?/gi;
const BASIC_PREFIX =
  /authorization\\{0,3}["'`]?[ \t]*:[ \t]*\\{0,3}["'`]?basic[ \t]+\\{0,3}["'`]?/gi;
const ASSIGNMENT_PREFIX =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)\\{0,3}["'`]?\]?[ \t]*(?::=|=>(?=[ \t]*\\{0,3}["'`])|=|:(?!:))[ \t]*/gi;

const AUTH_VALUE = /[^\s"'`,;<>\\]+/y;
const OPENING_QUOTE = /(\\{0,3})(["'`])/y;
const AUTH_SCHEME = /(?:bearer|basic)[ \t]+/iy;

// Where an unquoted value stops: whitespace, a closing quote, or a separator
// that is clearly followed by the next field rather than by more of the value.
const VALUE_END =
  /\s|\\{0,3}["'`](?!\w)|[,;](?=$|\s|["'`{[]|[\w.-]+["']?[ \t]*[=:])|&(?=(?:amp;)?[\w.%[\]-]+=)/g;

function matchAt(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.exec(text);
}

// Runs `locate` on each match and continues after the range it returns, or
// straight after the match when it returns null.
function scan(text, pattern, locate) {
  const ranges = [];
  let at = 0;
  let match;
  while ((match = matchAt(pattern, text, at)) !== null) {
    const matchEnd = match.index + match[0].length;
    const range = locate(match, matchEnd);
    if (range) ranges.push(range);
    at = range ? Math.max(range.end, matchEnd) : matchEnd;
  }
  return ranges;
}

const wholeMatch = (match, end) => ({ start: match.index, end });

function locateJwt(match) {
  const [, run, rest] = match;
  const offset = run.indexOf('eyJ');
  if (offset === -1 || run.length - offset < MIN_JWT_HEADER_LENGTH) return null;
  return {
    start: match.index + offset,
    end: match.index + run.length + rest.length,
  };
}

function locateUrlPassword(match, matchEnd) {
  const end = matchEnd - 1; // the "@"
  return { start: end - (match[1] ?? match[2]).length, end };
}

// Drops sentence punctuation and unmatched closing brackets from the end of an
// unquoted value, since those belong to the surrounding text.
function trimValueEnd(text, start, end) {
  const surplus = { ')': 0, ']': 0, '}': 0 };
  const closerFor = { '(': ')', '[': ']', '{': '}' };
  for (let i = start; i < end; i++) {
    const char = text[i];
    if (char in surplus) surplus[char]++;
    else if (char in closerFor) surplus[closerFor[char]]--;
  }
  while (end > start) {
    const char = text[end - 1];
    if (char in surplus && surplus[char] > 0) surplus[char]--;
    else if (!'.,;:'.includes(char)) break;
    end--;
  }
  return end;
}

function locateAuthValue(text, start, minLength) {
  const match = matchAt(AUTH_VALUE, text, start);
  if (!match) return null;
  const end = trimValueEnd(text, start, start + match[0].length);
  let counted = end;
  while (counted > start && text[counted - 1] === '=') counted--; // padding
  return counted - start >= minLength ? { start, end } : null;
}

// Index where a quoted value ends, or -1 if it is not closed on its line.
// `depth` is the number of backslashes before the opening quote, which is
// above zero for JSON nested inside a string.
function findClosingQuote(text, start, quote, depth) {
  let backslashes = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '\n' || char === '\r') return -1;
    if (char === '\\') {
      backslashes++;
      continue;
    }
    if (char === quote) {
      if (depth === 0 && backslashes % 2 === 0) return i;
      if (depth > 0 && backslashes <= depth) return i - backslashes;
    }
    backslashes = 0;
  }
  return -1;
}

function locateAssignedValue(text, at) {
  let start = at;
  let end = -1;

  const opening = matchAt(OPENING_QUOTE, text, at);
  if (opening) {
    start += opening[0].length;
    // A quote followed by a space is closing something, as in "Password: ".
    if (start >= text.length || /\s/.test(text[start])) return null;
    end = findClosingQuote(text, start, opening[2], opening[1].length);
  }
  if (end === -1) {
    const stop = matchAt(VALUE_END, text, start);
    end = trimValueEnd(text, start, stop ? stop.index : text.length);
  }
  if (end - start < MIN_ASSIGNED_LENGTH) return null;

  // Keep the scheme readable in values such as token="Bearer abc...".
  const scheme = matchAt(AUTH_SCHEME, text, start);
  if (scheme && start + scheme[0].length < end) start += scheme[0].length;
  return { start, end };
}

function redact(text) {
  const urlPasswords = scan(text, URL_PASSWORD, locateUrlPassword);

  // In https://x-access-token:abc@host the colon is part of the URL, not an
  // assignment, and treating it as one would swallow the host as well.
  const insideUrlPassword = (at) =>
    urlPasswords.some((range) => at >= range.start && at < range.end);

  const ranges = [
    ...urlPasswords,
    ...scan(text, PRIVATE_KEY, wholeMatch),
    ...scan(text, DOTTED_RUN, locateJwt),
    ...scan(text, GITHUB_PERSONAL, wholeMatch),
    ...scan(text, SERVICE_KEY, wholeMatch),
    ...scan(text, AWS_KEY, wholeMatch),
    ...scan(text, BEARER_PREFIX, (_, at) =>
      locateAuthValue(text, at, MIN_BEARER_LENGTH),
    ),
    ...scan(text, BASIC_PREFIX, (_, at) => locateAuthValue(text, at, 1)),
    ...scan(text, ASSIGNMENT_PREFIX, (_, at) =>
      insideUrlPassword(at) ? null : locateAssignedValue(text, at),
    ),
  ].sort((a, b) => a.start - b.start);

  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.start < last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }

  let result = '';
  let position = 0;
  for (const { start, end } of merged) {
    result += text.slice(position, start) + REDACTED;
    position = end;
  }
  return result + text.slice(position);
}

/* ------------------------------------------------------------------ */
/* Queue                                                              */
/* ------------------------------------------------------------------ */

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> item, every item ever added
  const waiting = new Set(); // waiting items, oldest first
  const active = new Map(); // task -> its waiting or taken item
  let paused = false;

  // Callers get copies, so they cannot alter the queue's own records.
  const snapshot = (item) => ({
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((message) => ({ ...message })),
  });

  function setStatus(item, status) {
    item.status = status;
    waiting.delete(item);
    if (status !== 'taken') active.delete(item.task);
  }

  // Expiry is applied whenever an item is looked at, so no timer is needed.
  function expireIfDue(item, time) {
    if (item.status === 'waiting' && time - item.addedAt >= EXPIRY_MS) {
      setStatus(item, 'expired');
    }
  }

  function find(id) {
    const item = items.get(id);
    if (item) expireIfDue(item, now());
    return item;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const current = active.get(task);
      if (current) expireIfDue(current, time);
      if (active.has(task)) {
        return refuse('task already has an item waiting or taken');
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        reportKeys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      active.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      for (const item of waiting) expireIfDue(item, time);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (typeof worker !== 'string') return refuse('worker must be a string');
      if (isBlank(worker)) return refuse('worker is empty');
      if (paused) return refuse('queue is paused');

      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.worker = worker;
      setStatus(item, 'taken');
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, details) {
      const { text, outcome, key } = details ?? {};
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasKey = key !== undefined && key !== null;

      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== worker) {
        return refuse('item was taken by another worker');
      }

      if (hasOutcome && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (hasKey && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      // A repeat is accepted before its other contents are looked at.
      if (hasKey && item.reportKeys.has(key)) return { ok: true };

      if (hasText && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (!hasText && !hasOutcome) {
        return refuse('report needs text or an outcome');
      }

      if (hasText) item.messages.push({ text: redact(text), at: now() });
      // Only the first outcome counts; by then the item is no longer taken.
      if (hasOutcome && item.status === 'taken') setStatus(item, outcome);
      if (hasKey) item.reportKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      setStatus(item, 'cancelled');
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

I haven't run this or written tests for it. Where the definition was open, I chose the following:

- **Truncated private keys:** if there is no `END` line, everything from `BEGIN` to the end of the text is redacted. This can remove ordinary text after the key, but it won't leak part of one.
- **Assigned values:**
  - A quoted value is redacted up to its closing quote, spaces included.
  - An unquoted value stops at whitespace, a closing quote, or a separator that clearly starts another field, such as `&user=`.
  - Trailing sentence punctuation and unmatched closing brackets are kept as surrounding text and don't count towards the 8 characters.
- **`::` is not an assignment:** code such as `AccessToken::create` is left readable.
- **URLs with token-like user names:** in `https://x-access-token:…@github.com/org/repo`, only the password is replaced, so the host and path stay readable.
- **Repeated keys:** the worker check comes first, so a different worker reusing a key is still refused.
- **Returned items:** these are copies, so changing one doesn't affect the queue.