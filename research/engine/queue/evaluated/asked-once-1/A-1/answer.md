```js
import { randomUUID } from 'node:crypto';

const MAX_WAIT_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

/**
 * In-memory work queue. `now` returns the current time in milliseconds.
 * Items handed out are copies, so callers cannot alter the queue's records.
 */
export function createQueue({ now }) {
  const records = new Map(); // id -> record, kept indefinitely
  const waiting = new Set(); // waiting records, in the order they were added
  const activeByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  });

  // Moves a record to a final status and frees its task for reuse.
  function finish(record, status) {
    record.status = status;
    waiting.delete(record);
    activeByTask.delete(record.task);
  }

  // Expiry is applied lazily, whenever a record is about to be looked at.
  function expireIfDue(record, time) {
    if (record.status === 'waiting' && time - record.addedAt >= MAX_WAIT_MS) {
      finish(record, 'expired');
    }
  }

  function lookup(id) {
    const record = records.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const existing = activeByTask.get(task);
      if (existing) {
        expireIfDue(existing, time);
        if (activeByTask.has(task)) return refuse(`task is already ${existing.status}`);
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        acceptedKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      for (const record of waiting) expireIfDue(record, time);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is required');
      const record = lookup(id);
      if (!record) return refuse('item not found');
      if (paused) return refuse('queue is paused');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const record = lookup(id);
      if (!record) return refuse('item not found');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) return refuse('item was taken by another worker');

      // null is treated as absent, since JSON callers often send it that way.
      const { text, outcome, key } = details ?? {};
      const hasText = text != null;
      const hasOutcome = outcome != null;
      const hasKey = key != null;

      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasKey && record.acceptedKeys.has(key)) return { ok: true };
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && !OUTCOMES.has(outcome)) return refuse('outcome must be "done" or "failed"');
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && record.status === 'taken') finish(record, outcome);
      if (hasKey) record.acceptedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = lookup(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      finish(record, 'cancelled');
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
      const record = lookup(id);
      return record ? snapshot(record) : null;
    },
  };
}

// --- Redaction -------------------------------------------------------------
//
// Every rule runs against the original text and yields [start, end) spans.
// Overlapping spans are merged before replacing, so one rule can never hide
// part of a secret from another.

const REDACTED = '[REDACTED]';

// If a pattern has a capture group, group 1 is leading context to keep and the
// rest of the match is the secret. `accept` can veto a candidate secret.
const RULES = [
  // PEM private keys, running to the end of the text if END is missing.
  {
    pattern:
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  },

  // JSON Web Tokens: signed or unsigned (3 parts) and encrypted (5 parts).
  {
    pattern:
      /(?<![A-Za-z0-9])ey[JA][\w-]{8,4096}(?:\.[\w-]+\.[\w-]*(?:(?:\.[\w-]+){2})?|\.\.[\w-]+\.[\w-]+\.[\w-]+)/g,
  },

  // AWS access key ids.
  { pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}/g },

  // GitHub. Only ghp_ counts when joined to the end of another word.
  { pattern: /ghp_[A-Za-z0-9]{16}\w*/g },
  { pattern: /(?<![A-Za-z0-9])(?:gh[ousr]|github_pat)_[A-Za-z0-9]{16}\w*/g },

  // GitLab, including the newer form with dotted routing suffixes.
  {
    pattern:
      /(?<![A-Za-z0-9])gl(?:pat|ptt|dt|rtr|rt|cbt|ft|soat|imt|agent|oas|ffct|wt)-[\w-]{16,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/g,
  },

  // npm.
  { pattern: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{16,}/g },

  // Slack.
  {
    pattern:
      /(?<![A-Za-z0-9])(?:(?:xoxe\.)?xox[a-z]-[A-Za-z0-9%-]{10,}|xapp-\d-[A-Za-z0-9-]{10,}|xwfp-[A-Za-z0-9-]{10,})/g,
  },

  // Stripe.
  {
    pattern:
      /(?<![A-Za-z0-9])[sr]k_(?:(?:org_)?(?:live|test|prod)_[A-Za-z0-9]{8,}|[A-Za-z0-9]{20,})/g,
  },

  // Google API keys, OAuth client secrets and access tokens.
  {
    pattern:
      /(?<![A-Za-z0-9])(?:AIza[\w-]{30,}|GOCSPX-[\w-]{20,}|ya29\.(?:[a-z]\.)?[\w-]{20,}|AQ\.Ab[\w-]{20,})/g,
  },

  // OpenAI, Anthropic and similar. Needs a digit or a long unbroken run, so
  // hyphenated names such as CSS classes starting "sk-" are left alone.
  {
    pattern: /(?<![A-Za-z0-9])sk-[\w-]{16,}/g,
    accept: (secret) => /\d|[A-Za-z0-9]{16}/.test(secret),
  },

  // Bearer tokens; a trailing "." or ":" is treated as punctuation.
  { pattern: /(?<![A-Za-z0-9])(bearer\s+)[\w.~+/=|:%-]{15,}[\w~+/=|%-]/gi },

  // Basic credentials in an Authorization header.
  {
    pattern:
      /(authorization(?:\\*["'`])?\]?\s*[:=,]>?\s*(?:\\*["'`])?basic\s+)[A-Za-z0-9+/_-]+=*/gi,
  },
  // Basic credentials elsewhere, if they really decode to "user:password".
  {
    pattern: /(?<![A-Za-z0-9])(basic\s+)[A-Za-z0-9+/_-]{4,}=*/gi,
    accept: (secret) => {
      const decoded = Buffer.from(secret, 'base64').toString('latin1');
      return decoded.includes(':') && /^[\x20-\x7e]+$/.test(decoded);
    },
  },

  // Passwords in URLs: up to the last "@" before the path.
  { pattern: /(:\/\/[^\s/?#:"'`<>[]*:)[^\s/?#"'`<>]+(?=@)/g },
  // The same where the password has an unescaped "/", "?" or "#", taking care
  // not to mistake a port followed by a path for a password.
  {
    pattern:
      /(:\/\/[^\s/?#:@"'`<>[]*:)(?!\$|\d{1,5}[/?#])[^\s@"<>]{1,256}(?=@)/g,
  },
];

function* ruleSpans(text) {
  for (const { pattern, accept } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index + (match[1]?.length ?? 0);
      const end = match.index + match[0].length;
      if (!accept || accept(text.slice(start, end))) yield [start, end];
    }
  }
}

const MIN_ASSIGNED_LENGTH = 8;

// A sensitive name, then "=" or ":" (also ":=", "=>", "=="), allowing for
// quotes, a closing "]" and Markdown bold. "::" is not an assignment.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)(?:\\*["'`]|\*\*)?\]?[ \t]*(?::(?!:)|=)[=>]*(?:\*\*(?=[ \t]))?[ \t]*/gi;

const OPENING_QUOTE = /(\\*)("""|'''|["'`])/y;

// Where an unquoted value stops: whitespace, a separator that clearly starts
// something new, a closing quote from around the assignment, or end of text.
const UNQUOTED_END =
  /\s|[&,;](?=\s|$|["'`]|[\w.-]+["'`]?[ \t]*[=:])|\\{0,3}["'`](?![A-Za-z0-9])|$/g;

function* assignmentSpans(text) {
  let covered = 0;
  for (const match of text.matchAll(ASSIGNMENT)) {
    let start = match.index + match[0].length;
    if (start < covered) continue; // already inside a redacted value

    let end;
    OPENING_QUOTE.lastIndex = start;
    const opening = OPENING_QUOTE.exec(text);
    if (opening) {
      start += opening[0].length;
      end = quotedEnd(text, start, opening[2][0], opening[1].length);
    } else {
      if (text.startsWith(REDACTED, start)) continue;
      end = unquotedEnd(text, start);
    }

    if (end - start >= MIN_ASSIGNED_LENGTH) {
      yield [start, end];
      covered = end;
    }
  }
}

// Finds the closing quote, or the end of the line if there is none. `depth` is
// the number of backslashes before the opening quote (as in JSON inside JSON);
// a closing quote carries the same number, beyond any escaped backslashes.
function quotedEnd(text, start, quote, depth) {
  let backslashes = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '\n' || char === '\r') return i;
    if (char === '\\') {
      backslashes++;
      continue;
    }
    if (char === quote && backslashes % (2 * (depth + 1)) === depth) return i - depth;
    backslashes = 0;
  }
  return text.length;
}

function unquotedEnd(text, start) {
  UNQUOTED_END.lastIndex = start;
  let end = UNQUOTED_END.exec(text).index;
  // Leave trailing punctuation in place, along with closing brackets unless
  // the value itself contains an opening one.
  const hasOpener = /[([{<]/.test(text.slice(start, end));
  const trailing = hasOpener ? '.,;:' : '.,;:)]}>';
  while (end > start && trailing.includes(text[end - 1])) end--;
  return end;
}

function redact(text) {
  const spans = [...ruleSpans(text), ...assignmentSpans(text)].sort((a, b) => a[0] - b[0]);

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
```

I haven't run this, so test it before relying on it, especially the redaction patterns.

Where the definition left room, I chose the following:

- **Ids:** they are random UUIDs, so a worker holding an id from before a restart can't report on a different item.
- **Returned items:** these are copies, so changing one doesn't affect the queue.
- **Expiry:** it is checked whenever an item is looked at, so there are no timers to clean up.
- **Empty task names:** `add` accepts them because the rules only forbid blank prompts. Non-string tasks are refused.
- **Repeated keys:** the worker check comes first, so another worker reusing an accepted key is still refused. `null` for `text`, `outcome` or `key` counts as absent.
- **Unclear redactions:** when it's hard to tell where a secret ends, it usually removes slightly too much. For example, `token = getTokenFromRequest()` is redacted because the rule covers any assigned value of 8 or more characters.
- **`sk-` names:** hyphenated names with no digit and no unbroken run of 16 letters are left alone, such as `sk-toggleable-label-arrow`.