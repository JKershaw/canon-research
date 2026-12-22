This is an in-memory queue with no dependencies. I haven't run or tested it, since I had no way to execute code here.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule runs against the original text and yields the ranges that hold a
// secret. Overlapping ranges are merged before replacing, so one rule can never
// hide part of a secret from another and leave the rest behind.
// ---------------------------------------------------------------------------

/** Makes a key pattern that only counts when no letter or digit precedes it. */
const keyRule = (pattern) => ({
  pattern: new RegExp(`(?<![A-Za-z0-9])(?:${pattern.source})`, 'dg'),
});

const CLOSERS = { ')': '(', ']': '[', '}': '{', '>': '<' };

/** Drops sentence punctuation and unmatched closing brackets from the end. */
function trimPunctuation(value) {
  const count = (char) => value.split(char).length - 1;
  const unmatched = {};
  for (const [close, open] of Object.entries(CLOSERS)) {
    unmatched[close] = count(close) - count(open);
  }

  let end = value.length;
  while (end > 0) {
    const char = value[end - 1];
    if (char === '.' || char === ':') {
      end -= 1;
    } else if (unmatched[char] > 0) {
      unmatched[char] -= 1;
      end -= 1;
    } else {
      break;
    }
  }
  return value.slice(0, end);
}

// A named group marks the secret; without one, the whole match is the secret.
// Lookaheads keep the secret unconsumed, so a match can begin inside another.
const RULES = [
  // Passwords in URLs. Must run before the assignment rule.
  {
    pattern: /:\/\/[^\s/?#"'<>`:]*:(?=(?<secret>[^\s/?#"<>`]+)@)/dg,
    isUrlPassword: true,
  },

  // PEM (and PGP) private keys, to the end of the text if unterminated.
  {
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY[A-Z0-9 ]*-----|$)/dg,
  },

  // JSON Web Tokens, signed or encrypted.
  keyRule(/eyJ[\w-]{4,}\.(?:[\w-]+\.[\w-]*(?:\.[\w-]+){0,2}|\.[\w-]+\.[\w-]+\.[\w-]+)/),

  // AWS access key ids.
  keyRule(/(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])/),

  // GitHub. `ghp_` counts even when glued to the end of another word.
  { pattern: /ghp_(?:(?!ghp_)[A-Za-z0-9]){10,}/dg },
  keyRule(/gh[our]_[A-Za-z0-9]{10,}/),
  keyRule(/ghs_[\w-]{10,}(?:\.[\w-]+){0,2}/),
  keyRule(/github_pat_\w{20,}/),

  // GitLab.
  keyRule(
    /(?:glpat|gldt|glrt|glcbt|glptt|glft|glimt|glagent|gloas|glsoat|glffct)-[\w-]{16,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/,
  ),

  // npm, Slack, Stripe.
  keyRule(/npm_[A-Za-z0-9]{16,}/),
  keyRule(/(?:xox[a-z]|xapp)-[A-Za-z0-9-]{10,}/),
  keyRule(/[rs]k_(?:(?:live|test)_[A-Za-z0-9]{8,}|[A-Za-z0-9]{16,})/),

  // Google API keys, OAuth client secrets and access tokens.
  keyRule(/AIza[\w-]{30,}/),
  keyRule(/GOCSPX-[\w-]{20,}/),
  keyRule(/ya29\.[\w-]{20,}/),

  // OpenAI, Anthropic and other `sk-` keys.
  keyRule(/sk-[\w-]{16,}/),

  // Bearer tokens.
  {
    pattern: /(?<![A-Za-z0-9])bearer[ \t]+(?=(?<secret>[\w.~+/=|%:-]+))/dgi,
    trim: trimPunctuation,
    min: 16,
  },

  // Basic authorization header values.
  {
    pattern:
      /authorization(?:\\?["'`])?\]?[ \t]*(?:=>|[:=,])[ \t]*\[?(?:\\?["'`])?basic[ \t]+(?=(?<secret>[\w+/=-]{4,}))/dgi,
  },

  // Values assigned to secret-sounding names. The value may be quoted,
  // JSON-escaped or bare. A bare value continues past `,` `;` `&` unless what
  // follows looks like the next field.
  {
    pattern:
      /(?:password|passwd|secret|token|(?:api|access|private|secret)[_.-]?key)(?:\\?["'`])?\]?(?:[ \t]*:[ \t]*(?:string|str)(?=[ \t]*=))?[ \t]*(?::=|=>|=(?!=)|:(?![:=]))[ \t]*(?=\\"(?<escaped>(?:(?!\\")[^"\n])*)\\"|"(?<double>[^"\\\n]*(?:\\.[^"\\\n]*)*)"|'(?<single>[^'\\\n]*(?:\\.[^'\\\n]*)*)'|`(?<backtick>[^`\\\n]*(?:\\.[^`\\\n]*)*)`|(?:\\?["'`])?(?<bare>[^\s"'`,;&]+(?:[,;&](?!\s|$|["']?[\w.-]+["']?[=:])[^\s"'`,;&]*)*))/dgi,
    trim: (value, group) => (group === 'bare' ? trimPunctuation(value) : value),
    min: 8,
    skipUrlPasswords: true,
  },
];

function findSecrets(text) {
  const spans = [];
  const urlPasswordStarts = new Set();

  for (const rule of RULES) {
    for (const match of text.matchAll(rule.pattern)) {
      let [start, end] = match.indices[0];
      let group;

      if (match.indices.groups) {
        const [name, range] = Object.entries(match.indices.groups).find(([, r]) => r);
        group = name;
        [start, end] = range;
      }

      if (rule.isUrlPassword) urlPasswordStarts.add(start);
      // In `https://x-access-token:PASSWORD@host`, the URL rule already has the
      // password; treating it as an assignment would swallow the host too.
      if (rule.skipUrlPasswords && urlPasswordStarts.has(start)) continue;

      if (rule.trim) end = start + rule.trim(text.slice(start, end), group).length;
      if (end - start >= (rule.min ?? 1)) spans.push({ start, end });
    }
  }

  return spans;
}

function redact(text) {
  const spans = findSecrets(text).sort((a, b) => a.start - b.start);

  const merged = [];
  for (const span of spans) {
    const last = merged.at(-1);
    if (last && span.start < last.end) {
      last.end = Math.max(last.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }

  let result = '';
  let copied = 0;
  for (const { start, end } of merged) {
    result += text.slice(copied, start) + REDACTED;
    copied = end;
  }
  return result + text.slice(copied);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record, kept forever
  const waiting = new Set(); // waiting records, oldest first
  const latestByTask = new Map(); // task -> most recently added record
  let nextId = 1;
  let paused = false;

  function leaveWaiting(record, status) {
    record.status = status;
    waiting.delete(record);
  }

  /** Applies expiry lazily; every read of a status goes through here. */
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      leaveWaiting(record, 'expired');
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record && refresh(record);
  }

  /** A copy, so callers cannot change the queue's own state. */
  function view({ id, task, prompt, status, worker, messages }) {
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
      if (isBlank(task)) return refuse('task is required');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const previous = latestByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).status)) {
        return refuse('task is already queued');
      }

      const record = {
        id: String(nextId++),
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
      // Refreshing may remove entries from the set, so iterate over a copy.
      return [...waiting]
        .map(refresh)
        .filter((record) => record.status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      if (isBlank(worker)) return refuse('worker name is required');

      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      leaveWaiting(record, 'taken');
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item was not taken by this worker');
      }

      const { text, outcome, key } = details ?? {};
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      if (key !== undefined && record.keys.has(key)) return ok();

      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (text === undefined && outcome === undefined) {
        return refuse('report needs text or an outcome');
      }

      if (text !== undefined) record.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && record.status === 'taken') record.status = outcome;
      if (key !== undefined) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      leaveWaiting(record, 'cancelled');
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

**Choices I made where the definition was open**
- A blank `task` is refused, as a blank prompt is.
- Returned items are copies, so changing one doesn't affect the queue.
- A reused report key still has to come from the worker that took the item.
- Pausing or resuming twice is harmless.
- Key patterns need a minimum length, so short strings such as `sk-learn` are left alone.

**Redaction limits**
- **Too much:** the assignment rule follows the definition literally, so `token = getToken()` has `getToken()` redacted. An error such as `bad token: expected ...` loses the word `expected`.
- **Too little:** secrets in unrecognised formats will get through. So will a prefixed key that directly follows a letter or digit (except `ghp_`), including the `n` of a literal `\n` in logged JSON.