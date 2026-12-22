```js
import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = "[REDACTED]";

const isBlank = (value) => typeof value !== "string" || value.trim() === "";
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in the order added
  const waiting = new Set(); // records with status "waiting", oldest first
  const activeByTask = new Map(); // task -> record that is waiting or taken
  let paused = false;

  // Callers get copies, so they cannot change the queue's own state.
  const snapshot = (record) => ({
    id: record.id,
    task: record.task,
    prompt: record.prompt,
    status: record.status,
    worker: record.worker,
    messages: record.messages.map(({ text, at }) => ({ text, at })),
  });

  // Moves a waiting or taken record to a final status and frees its task.
  const close = (record, status) => {
    record.status = status;
    waiting.delete(record);
    activeByTask.delete(record.task);
  };

  // Expiry is applied lazily: every method that depends on it calls this first.
  const expireOverdue = () => {
    const time = now();
    for (const record of waiting) {
      if (time - record.addedAt >= DAY_MS) close(record, "expired");
    }
    return time;
  };

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== "string") return refuse("task must be a string");
      if (typeof prompt !== "string") return refuse("prompt must be a string");
      if (isBlank(prompt)) return refuse("prompt is empty");

      const addedAt = expireOverdue();
      if (activeByTask.has(task)) {
        return refuse("task already has an item waiting or taken");
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: "waiting",
        worker: null,
        messages: [],
        addedAt,
        usedKeys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      expireOverdue();
      return paused ? [] : Array.from(waiting, snapshot);
    },

    take(id, worker) {
      expireOverdue();
      if (isBlank(worker)) return refuse("worker name is empty");
      const record = items.get(id);
      if (!record) return refuse("no such item");
      if (paused) return refuse("queue is paused");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);

      record.status = "taken";
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, input) {
      const time = expireOverdue();
      const record = items.get(id);
      if (!record) return refuse("no such item");
      if (record.worker === null) return refuse("item has not been taken");
      if (record.worker !== worker) return refuse("item was taken by another worker");

      const { text = null, outcome = null, key = null } = input ?? {};
      if (outcome !== null && outcome !== "done" && outcome !== "failed") {
        return refuse('outcome must be "done" or "failed"');
      }
      if (key !== null && typeof key !== "string") return refuse("key must be a string");
      if (key !== null && record.usedKeys.has(key)) return { ok: true };
      if (text !== null && typeof text !== "string") return refuse("text must be a string");
      if (text === null && outcome === null) return refuse("report needs text or an outcome");

      if (text !== null) record.messages.push({ text: redact(text), at: time });
      if (outcome !== null && record.status === "taken") close(record, outcome);
      if (key !== null) record.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      expireOverdue();
      const record = items.get(id);
      if (!record) return refuse("no such item");
      if (record.status !== "waiting") return refuse(`item is ${record.status}`);
      close(record, "cancelled");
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
      expireOverdue();
      const record = items.get(id);
      return record ? snapshot(record) : null;
    },
  };
}

// --- Redaction ---------------------------------------------------------------
//
// Every rule looks at the original text and yields [start, end) spans. The spans
// are merged before anything is replaced, so rules cannot interfere with each
// other's output.

// Patterns whose whole match is the secret. They are kept separate so that a
// match for one can never hide an overlapping match for another.
const WHOLE_MATCH_PATTERNS = [
  // Private key block, running to the end of the text if the end line is missing.
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,64}PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g,
  // JSON Web Token; the signature may be empty.
  /eyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g,
  // ghp_ is replaced even straight after a letter or digit.
  /ghp_\w+/g,
  /(?<![A-Za-z0-9])(?:gh[ousr]|github_pat)_\w+/g,
  /(?<![A-Za-z0-9])glpat-[\w-]{10,}/g,
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  /(?<![A-Za-z0-9])xox[a-z]-[\w-]{10,}/g,
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/g,
  /(?<![A-Za-z0-9])[sr]k_(?:live|test)_\w{10,}/g,
  /(?<![A-Za-z0-9])AIza[\w-]{30,}/g,
  /(?<![A-Za-z0-9])A[KS]IA[A-Z0-9]{16}(?![A-Za-z0-9])/g,
];

// In the next three patterns the secret is group 1 and ends the match.
const BEARER =
  /(?<![A-Za-z0-9])bearer(?:\s*[:=]\s*|\s+)\\*["'`]?([^\s"'`\\<>()[\]{},;*]+)/gi;
const BASIC =
  /authorization\\*["'`]?\s*:\s*\\*["'`]?basic\s+([^\s"'`\\<>()[\]{},;*]+)/gi;
const URL_PASSWORD = /:\/\/[^\s/?#:"<>`]*:([^\s/?#"<>`]+)(?=@)/g;

// A setting name and its separator; the value starts where the match ends.
// "::" and "://" are not assignments, and "=>" counts only before a quote, so
// that arrow functions are left alone.
const ASSIGNMENT = new RegExp(
  [
    /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)/,
    /\\*["'`]?\]?\*{0,2}[^\S\r\n]*/, // closing quote, bracket or bold marker
    /(?::[^\S\r\n]*(?:string|str)[^\S\r\n]*(?==))?/, // type annotation
    /(?::=|=>(?=[^\S\r\n]*["'])|=|:(?!:|\/\/))/,
    /(?:\*\*(?=[^\S\r\n]))?[^\S\r\n]*/,
  ]
    .map((part) => part.source)
    .join(""),
  "gi",
);

// Where an unquoted value stops: whitespace, a closing quote, a closing tag, or
// a separator that is followed by another setting.
const VALUE_END =
  /\s|["'`](?![A-Za-z0-9])|\\+["'`]|<\/|(?:[,;&]|\\[nrt])["'{]*[\w.-]+(?: [\w.-]+)?\\?["']?\s*[:=]/g;
const QUERY_VALUE_END = new RegExp(`[&#]|${VALUE_END.source}`, "g");

const OPENERS = { ")": "(", "]": "[", "}": "{" };

function redact(text) {
  const urlSpans = [...groupSpans(text, URL_PASSWORD)];
  const spans = [
    ...wholeMatchSpans(text),
    ...urlSpans,
    ...bearerSpans(text),
    ...basicSpans(text),
    ...assignmentSpans(text, urlSpans),
  ].sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const merged = [];
  for (const [start, end] of spans) {
    const last = merged[merged.length - 1];
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = "";
  let position = 0;
  for (const [start, end] of merged) {
    result += text.slice(position, start) + REDACTED;
    position = end;
  }
  return result + text.slice(position);
}

function* wholeMatchSpans(text) {
  for (const pattern of WHOLE_MATCH_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      yield [match.index, match.index + match[0].length];
    }
  }
}

function* groupSpans(text, pattern) {
  for (const match of text.matchAll(pattern)) {
    const end = match.index + match[0].length;
    yield [end - match[1].length, end];
  }
}

function* bearerSpans(text) {
  for (const [start, rawEnd] of groupSpans(text, BEARER)) {
    const end = trimEnd(text, start, rawEnd, ".:!?");
    // Trailing "=" padding is replaced but does not count towards the length.
    if (trimEnd(text, start, end, "=") - start >= 16) yield [start, end];
  }
}

function* basicSpans(text) {
  for (const [start, rawEnd] of groupSpans(text, BASIC)) {
    const end = trimEnd(text, start, rawEnd, ".:!?");
    if (end > start) yield [start, end];
  }
}

function* assignmentSpans(text, urlSpans) {
  for (const match of text.matchAll(ASSIGNMENT)) {
    const valueStart = match.index + match[0].length;

    // In https://x-access-token:SECRET@host the URL rule already has the exact
    // password; treating it as an assignment would swallow the host as well.
    if (urlSpans.some(([start, end]) => valueStart >= start && valueStart < end)) continue;

    const [start, end] =
      quotedValue(text, valueStart) ?? unquotedValue(text, valueStart, match.index);
    if (end - start < 8) continue;

    // Keep an authorization scheme inside a quoted value readable.
    const scheme = /^(?:bearer|basic)\s+(?=\S)/i.exec(text.slice(start, end));
    yield [start + (scheme ? scheme[0].length : 0), end];
  }
}

// Returns the span inside the quotes, or null if there is no quoted value that
// closes on the same line. Handles quotes that are themselves escaped (\"...\").
function quotedValue(text, position) {
  let open = position;
  while (text[open] === "\\") open++;
  const quote = text[open];
  if (quote !== '"' && quote !== "'" && quote !== "`") return null;

  const depth = open - position;
  const start = open + 1;
  let backslashes = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\n" || char === "\r") return null;
    if (char === "\\") {
      backslashes++;
      continue;
    }
    if (char === quote) {
      if (depth === 0 && backslashes % 2 === 0) return [start, i];
      if (depth > 0 && backslashes <= depth) return [start, i - backslashes];
    }
    backslashes = 0;
  }
  return null;
}

function unquotedValue(text, position, nameIndex) {
  // Step over an opening quote that is never closed.
  let start = position;
  while (text[start] === "\\") start++;
  if (/["'`]/.test(text[start] ?? "")) start++;
  else start = position;

  const pattern = inQueryString(text, nameIndex) ? QUERY_VALUE_END : VALUE_END;
  pattern.lastIndex = start;
  const stop = pattern.exec(text);
  return [start, trimValue(text, start, stop ? stop.index : text.length)];
}

// True when the setting name is a query parameter, as in ?token=... or &token=...
function inQueryString(text, nameIndex) {
  let i = nameIndex - 1;
  while (i >= 0 && /[\w.%-]/.test(text[i])) i--;
  return text[i] === "?" || text[i] === "&";
}

// Drops punctuation that belongs to the surrounding sentence or code. A closing
// bracket is kept when the value also contains its opening one.
function trimValue(text, start, end) {
  const value = text.slice(start, end);
  while (end > start) {
    const char = text[end - 1];
    const opener = OPENERS[char];
    const isSurrounding = opener ? !value.includes(opener) : ".,;:".includes(char);
    if (!isSurrounding) break;
    end--;
  }
  return end;
}

function trimEnd(text, start, end, characters) {
  while (end > start && characters.includes(text[end - 1])) end--;
  return end;
}
```

I haven't run this code. These are the choices I made where the definition was open:

- **Expiry:** it is checked whenever a method is called, with no timers. An item counts as expired at exactly 24 hours.
- **Copies:** returned items are copies, so changing one doesn't affect the queue.
- **Repeated keys:** the worker check still applies to a repeated `key`. An empty string counts as a real key.
- **Cut-off private keys:** if a key block has no end line, everything from its first line to the end of the text is replaced.
- **Assigned values:**
  - Quoted values are replaced whole, including any spaces.
  - Unquoted values stop at whitespace or at the next setting, and trailing sentence punctuation is kept.
  - The value must be on the same line as its name.
- **Ordinary text after a setting name:** the rule goes by name and length only, so `token: refreshed` is also redacted.