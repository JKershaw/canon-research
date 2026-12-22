```js
const LIFETIME_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule looks at the original text and returns the [start, end) ranges
// that hold secrets. The ranges are merged and replaced in one pass, so no rule
// can hide part of a secret from another.
// ---------------------------------------------------------------------------

// Not glued to a preceding word, though "\n"-style and "%3D"-style escapes are allowed.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=%[0-9A-Fa-f]{2}))`;
const atStart = (pattern) => new RegExp(`${START}(?:${pattern.source})`, 'g');

const TOKEN_PATTERNS = [
  // GitHub, including the form with a JSON Web Token after the prefix.
  /github_pat_\w+/g,
  /ghp_[\w-]+(?:\.[\w-]+)*/g,
  atStart(/gh[ousr]_[\w-]+(?:\.[\w-]+)*/),
  // Glued to other text, require a realistic body so "highs_and_lows" survives.
  /gh[ousr]_(?:\d+_)?(?:eyJ|[A-Za-z0-9]{16})[\w-]*(?:\.[\w-]+)*/g,
  // GitLab
  atStart(/gl(?:pat|oas|dt|rtr|rt|cbt|ptt|ft|imt|agent|soat|ffct)-[\w-]{16,}(?:\.[\w-]+)*/),
  atStart(/GR1348941[\w-]{16,}/),
  // npm
  atStart(/npm_[A-Za-z0-9]{30,}/),
  // Slack
  atStart(/(?:xoxe\.)?xox[abeoprs]-[A-Za-z0-9-]{10,}/),
  atStart(/xapp-[A-Za-z0-9-]{16,}/),
  // OpenAI, Anthropic and compatible
  atStart(/sk-(?:ant|proj|svcacct|admin|None|or-v1)-[\w-]{20,}/),
  atStart(/sk-[A-Za-z0-9]{20,}/),
  // Stripe (publishable pk_ keys are deliberately not listed)
  atStart(/[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/),
  atStart(/whsec_[A-Za-z0-9+/=]{24,}/),
  // AWS access key ids
  atStart(/(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Za-z0-9])/),
  // Google
  atStart(/AIza[\w-]{30,}/),
  atStart(/ya29\.[\w-]{20,}/),
  atStart(/GOCSPX-[\w-]{20,}/),
  atStart(/1\/\/0[\w-]{30,}/),
  // JSON Web Tokens (signed, unsigned or encrypted)
  atStart(/eyJ[\w-]{5,}\.[\w-]*\.[\w-]*(?:\.[\w-]+){0,2}/),
];

const KEY_BLOCKS = [
  [
    /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g,
    /-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g,
  ],
  [/PuTTY-User-Key-File-\d+:/g, /Private-MAC: ?[0-9A-Fa-f]+/g],
];

const SLACK_WEBHOOK = /hooks\.slack\.com\/(?:services|workflows|triggers)\/([\w/+-]{20,})/gd;
const BASIC_HEADER =
  /authorization(?:\\*["'`])?\]?[ \t]*[:=][ \t]*(?:\\*["'`])?basic[ \t]+([A-Za-z0-9+/_=-]+)/gid;
const BEARER_PREFIX = /(?<![A-Za-z])bearer[ \t]+/gi;
const BEARER_VALUE = /[^\s"'`,;<>()[\]{}\\]+/y;
const URL_PASSWORD = /:\/\/[^\s/?#:@"'`<>]*:([^\s/"'`<>]+)@/gd;
const URL_AUTHORITY = /:\/\/[^\s/?#;"'`<>]*/g;
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\*["'`])?\]?[ \t]*(:=|=>|=(?!=)|:(?!:))[ \t]*(?:\\*["'`])?/gi;
const ASSIGNED_VALUE = /[^\s"'`,;()]+/y;

function valueEnd(pattern, text, start) {
  pattern.lastIndex = start;
  return pattern.test(text) ? pattern.lastIndex : start;
}

function findTokens(text, spans) {
  for (const pattern of TOKEN_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  for (const pattern of [SLACK_WEBHOOK, BASIC_HEADER]) {
    for (const match of text.matchAll(pattern)) spans.push(match.indices[1]);
  }
}

function findKeyBlocks(text, spans) {
  for (const [begin, end] of KEY_BLOCKS) {
    let from = 0;
    for (;;) {
      begin.lastIndex = from;
      const opening = begin.exec(text);
      if (!opening) break;
      end.lastIndex = begin.lastIndex;
      // With no end line, everything that follows is treated as key material.
      from = end.test(text) ? end.lastIndex : text.length;
      spans.push([opening.index, from]);
    }
  }
}

function findBearerTokens(text, spans) {
  for (const match of text.matchAll(BEARER_PREFIX)) {
    const start = match.index + match[0].length;
    let end = valueEnd(BEARER_VALUE, text, start);
    while (end > start && '.!?:*'.includes(text[end - 1])) end -= 1; // sentence punctuation
    if (end - start >= 16 && text[start] !== '$') spans.push([start, end]);
  }
}

function findUrlPasswords(text, spans) {
  for (const match of text.matchAll(URL_PASSWORD)) {
    // "host:8080?email=a@b" is a port and a query, not a password.
    if (!/^\d*[?#]/.test(match[1])) spans.push(match.indices[1]);
  }
}

function findAssignments(text, spans) {
  const authorities = Array.from(text.matchAll(URL_AUTHORITY), (m) => [m.index, m.index + m[0].length]);
  let next = 0;
  let end = 0;
  for (const match of text.matchAll(ASSIGNMENT)) {
    while (next < authorities.length && authorities[next][1] <= match.index) next += 1;
    // Inside a URL, "name:value" is user:password or host:port. The URL rule
    // handles passwords and keeps the host readable.
    if (match[1] === ':' && next < authorities.length && match.index >= authorities[next][0]) continue;

    const start = match.index + match[0].length;
    // A value starting inside the previous one ends at the same place.
    if (start >= end) end = valueEnd(ASSIGNED_VALUE, text, start);

    let stop = end;
    if (`"'\``.includes(text[stop] || ' ')) {
      while (stop > start && text[stop - 1] === '\\') stop -= 1; // escaped closing quote
    }
    if (stop - start >= 8) spans.push([start, stop]);
  }
}

function redact(text) {
  const spans = [];
  findTokens(text, spans);
  findKeyBlocks(text, spans);
  findBearerTokens(text, spans);
  findUrlPasswords(text, spans);
  findAssignments(text, spans);
  spans.sort((a, b) => a[0] - b[0]);

  const parts = [];
  let copied = 0;
  for (let i = 0; i < spans.length; ) {
    const [start] = spans[i];
    let [, end] = spans[i];
    for (i += 1; i < spans.length && spans[i][0] <= end; i += 1) {
      end = Math.max(end, spans[i][1]);
    }
    parts.push(text.slice(copied, start), REDACTED);
    copied = end;
  }
  parts.push(text.slice(copied));
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

function snapshot({ id, task, prompt, status, worker, messages }) {
  return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
}

export function createQueue({ now }) {
  const items = new Map(); // every item ever added
  const waiting = new Set(); // ids, oldest first
  const active = new Map(); // task -> id of its waiting or taken item
  let paused = false;

  function expireIfDue(item) {
    if (item.status === 'waiting' && now() - item.addedAt >= LIFETIME_MS) {
      item.status = 'expired';
      waiting.delete(item.id);
      active.delete(item.task);
    }
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item && expireIfDue(item);
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (!isFilled(prompt)) return refuse('prompt is empty');
      if (active.has(task)) expireIfDue(items.get(active.get(task)));
      if (active.has(task)) return refuse('task already queued');

      const id = String(items.size + 1);
      items.set(id, {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      });
      waiting.add(id);
      active.set(task, id);
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...waiting]
        .map((id) => find(id))
        .filter((item) => item.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (!isFilled(worker)) return refuse('worker is empty');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      if (paused) return refuse('queue is paused');

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(id);
      return ok({ item: snapshot(item) });
    },

    report(id, worker, details) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.worker === null || item.worker !== worker) return refuse('not taken by this worker');

      const { text, outcome, key } = details ?? {};
      const hasKey = key !== undefined && key !== null;
      // A retry is accepted before its contents are even looked at.
      if (hasKey && item.keys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') return refuse('unknown outcome');
      if (!hasText && !hasOutcome) return refuse('empty report');

      if (hasText) item.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && item.status === 'taken') {
        item.status = outcome;
        active.delete(item.task);
      }
      if (hasKey) item.keys.add(key);
      return ok();
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse('not found');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'cancelled';
      waiting.delete(id);
      active.delete(item.task);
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
      const item = find(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

I haven't run or tested this, as I have no way to execute code here.

**Choices I made where the definition was open**
- **Pause:** `poll()` returns nothing and `take` is refused. Adding, reporting and cancelling still work, and the 24-hour expiry clock keeps running.
- **Poll:** it returns every waiting item, oldest first.
- **Reports:** only the worker that took an item can report on it.
- **Prompts:** they are stored as written, because the redaction rule covers only report text.
- **Extra redaction:** Slack webhook URLs and PuTTY private key files are also covered.

**Redaction limits**
- **Unknown formats:** pattern matching can't catch every secret. A bare AWS secret access key with no setting name next to it will get through.
- **False positives:** following the assignment rules strictly also redacts code such as `token = process.env.TOKEN`.