```js
import { randomUUID } from "node:crypto";

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(["done", "failed"]);
const REDACTED = "[REDACTED]";
const MIN_ASSIGNED_LENGTH = 8;

// ---------------------------------------------------------------------------
// Redaction
//
// Every pattern runs against the original text and contributes spans, which
// are merged before replacing. That way no pattern can hide text from another.
// ---------------------------------------------------------------------------

// If a pattern has a `keep` group, that leading part stays readable.
const CREDENTIAL_PATTERNS = [
  // Private key blocks. A block with no END line runs to the end of the text.
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,

  // JSON Web Tokens. The signature may be empty.
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g,

  // Service keys and tokens. Only ghp_ counts straight after a letter or digit.
  /ghp_[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_)[A-Za-z0-9_]+/g,
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9_-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9_]{10,}/g,
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,

  // AWS access key ids: exactly 16 characters after the prefix.
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g,

  // Bearer values: 16+ characters, not counting trailing "=". The last counted
  // character cannot be sentence punctuation, so a closing full stop survives.
  /(?<keep>(?<![A-Za-z0-9])bearer(?:\s*[:=]\s*|\s+)\\*["'`]?)[^\s"'`,;&<>()[\]{}\\]{15,}[^\s"'`,;&<>()[\]{}\\=.:!?|*]=*/gi,

  // Basic values, only after "Authorization:" (which may be a quoted JSON key).
  /(?<keep>authorization\\*["'`]?[ \t]*:[ \t]*\\*["'`]?basic[ \t]+)[^\s"'`,;&<>()[\]{}\\]*[^\s"'`,;&<>()[\]{}\\=.:!?|*]=*/gi,
];

// scheme://user:password@host. The first alternative takes everything up to the
// last "@" of the authority. The second covers passwords containing a raw
// "/", "?" or "#", without mistaking host:port/path@x for a password.
const URL_PASSWORD =
  /(?<keep>:(?:\\?\/){2}[^\s/?#:"`<>[]*:)(?:[^\s/?#"`<>]+|(?!\d*[/?#])[^\s"`<>]+?)(?=@)/g;

// A sensitive setting name and its "=" or ":", up to where the value starts.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)\\*["'`]?\]?[ \t]*(?::=|=>|={1,3}|:)[ \t]*/gi;

const OPENING_QUOTE = /(\\*)("""|'''|["'`])/y;

// An unquoted value. Separators and quotes end it only where they look like
// the end of the value, so passwords containing them are still fully covered.
const UNQUOTED_VALUE =
  /(?:[^\s"'`,;&<\\]|<(?!\/)|\\(?!\\*["'`])|[,;&](?!\s|$|["'`]|[\w.-]+\s*[=:])|["'`](?=\w))+/y;

const OPENER_FOR = new Map([[")", "("], ["]", "["], ["}", "{"], [">", "<"]]);

function matchAt(stickyPattern, text, index) {
  stickyPattern.lastIndex = index;
  return stickyPattern.exec(text);
}

function patternSpans(text, pattern) {
  return Array.from(text.matchAll(pattern), (match) => ({
    start: match.index + (match.groups?.keep.length ?? 0),
    end: match.index + match[0].length,
  }));
}

// Finds the end of a quoted value on the same line, or returns -1. `depth` is
// how many backslashes came before the opening quote, as in JSON inside JSON.
function findQuotedEnd(text, from, quote, depth) {
  const newline = text.indexOf("\n", from);
  const limit = newline === -1 ? text.length : newline;
  let index = text.indexOf(quote, from);
  while (index !== -1 && index < limit) {
    let slashes = 0;
    while (index - slashes > from && text[index - slashes - 1] === "\\") slashes++;
    const closes = depth === 0 ? slashes % 2 === 0 : slashes <= depth;
    if (closes) return index - Math.min(slashes, depth);
    index = text.indexOf(quote, index + 1);
  }
  return -1;
}

// Length of an unquoted value without trailing sentence punctuation or closing
// brackets that were opened before the value began.
function trimmedLength(value) {
  const counts = new Map();
  for (const char of value) counts.set(char, (counts.get(char) ?? 0) + 1);

  let length = value.length;
  while (length > 0) {
    const char = value[length - 1];
    const opener = OPENER_FOR.get(char);
    const unbalanced =
      opener !== undefined && counts.get(char) > (counts.get(opener) ?? 0);
    if (!unbalanced && !".,;:".includes(char)) break;
    counts.set(char, counts.get(char) - 1);
    length--;
  }
  return length;
}

function assignedValueSpan(text, from) {
  let start = from;
  const opening = matchAt(OPENING_QUOTE, text, from);
  if (opening) {
    start += opening[0].length;
    const end = findQuotedEnd(text, start, opening[2], opening[1].length);
    if (end !== -1) {
      if (end - start < MIN_ASSIGNED_LENGTH) return null;
      // Keep the scheme readable in values like token="Bearer abc".
      const scheme = /^bearer\s+/i.exec(text.slice(start, end));
      return { start: start + (scheme ? scheme[0].length : 0), end };
    }
  }

  const match = matchAt(UNQUOTED_VALUE, text, start);
  if (!match) return null;
  const length = trimmedLength(match[0]);
  return length >= MIN_ASSIGNED_LENGTH ? { start, end: start + length } : null;
}

function redact(text) {
  const urlSpans = patternSpans(text, URL_PASSWORD);
  const urlPasswordStarts = new Set(urlSpans.map((span) => span.start));
  const spans = [
    ...urlSpans,
    ...CREDENTIAL_PATTERNS.flatMap((pattern) => patternSpans(text, pattern)),
  ];

  for (const match of text.matchAll(ASSIGNMENT)) {
    const valueStart = match.index + match[0].length;
    // In https://x-access-token:abc@host the name is a URL user, and the URL
    // pattern has already found where that password ends.
    if (urlPasswordStarts.has(valueStart)) continue;
    const span = assignedValueSpan(text, valueStart);
    if (span) spans.push(span);
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end);

  let result = "";
  let position = 0;
  let covered = 0;
  for (const { start, end } of spans) {
    if (end <= start) continue;
    if (start >= covered) {
      result += text.slice(position, start) + REDACTED;
    }
    covered = Math.max(covered, end);
    position = covered;
  }
  return result + text.slice(position);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === "";
const isOptionalString = (value) => value === null || typeof value === "string";

// Callers get copies, so they cannot change the queue's own records.
function snapshot(item) {
  return {
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map((message) => ({ ...message })),
  };
}

export function createQueue({ now }) {
  const items = new Map(); // id -> item, kept forever
  const waiting = new Set(); // waiting items, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken item
  let paused = false;

  // Moves an item to a final status and frees its task.
  function finish(item, status) {
    item.status = status;
    waiting.delete(item);
    activeByTask.delete(item.task);
  }

  // Expiry is applied whenever an item is looked at, so no timers are needed.
  function expireIfDue(item, time) {
    if (item.status === "waiting" && time - item.addedAt >= EXPIRY_MS) {
      finish(item, "expired");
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
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is empty");

      const time = now();
      const active = activeByTask.get(task);
      if (active) expireIfDue(active, time);
      if (activeByTask.has(task)) {
        return refuse("task already has an item waiting or taken");
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt: time,
        usedKeys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      activeByTask.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      const time = now();
      for (const item of waiting) expireIfDue(item, time);
      return paused ? [] : Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (typeof worker !== "string" || isBlank(worker)) {
        return refuse("worker name is empty");
      }
      if (paused) return refuse("queue is paused");
      const item = find(id);
      if (!item) return refuse("item not found");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);

      item.status = "taken";
      item.worker = worker;
      waiting.delete(item);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, details) {
      const item = find(id);
      if (!item) return refuse("item not found");
      if (item.worker === null) return refuse("item has not been taken");
      if (item.worker !== worker) return refuse("item was taken by another worker");

      const text = details?.text ?? null;
      const outcome = details?.outcome ?? null;
      const key = details?.key ?? null;
      if (!isOptionalString(text)) return refuse("text must be a string");
      if (!isOptionalString(key)) return refuse("key must be a string");
      if (outcome !== null && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }

      // A retry of an accepted report succeeds without doing anything.
      if (key !== null && item.usedKeys.has(key)) return { ok: true };
      if (text === null && outcome === null) {
        return refuse("report needs text or an outcome");
      }

      if (text !== null) item.messages.push({ text: redact(text), at: now() });
      // The first outcome stands; later ones are ignored.
      if (outcome !== null && item.status === "taken") finish(item, outcome);
      if (key !== null) item.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
      if (!item) return refuse("item not found");
      if (item.status !== "waiting") return refuse(`item is ${item.status}`);
      finish(item, "cancelled");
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

I haven't run this code. Where the definition left something open, I chose the following:

- **Copies:** returned items are copies, so changing one doesn't affect the queue.
- **Expiry:** an item expires at exactly 24 hours. This is checked when the queue is used, so there are no timers.
- **Report keys:** an empty string counts as a real key. A refused report doesn't use up its key.
- **Cut-off private keys:** with no `END` line, everything after the `BEGIN` line is redacted, because there is no reliable way to tell where the key stops.
- **Assigned values:** a quoted value is redacted up to its closing quote, including spaces. An unquoted value ends at whitespace, or at a separator that looks like the start of another setting. Trailing full stops, commas and unmatched closing brackets are kept.
- **Ambiguous cases:** unclear values are mostly redacted. For example, `token: undefined` becomes `token: [REDACTED]`, since it fits the rule of 8 or more characters.