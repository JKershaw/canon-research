```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule runs against the original text and yields the spans to hide.
// Overlapping spans are merged before replacing, so one rule can never break up
// a secret in a way that stops another rule from seeing all of it.
// ---------------------------------------------------------------------------

// Start of a token: not glued to a preceding word, though a literal "\n", "\r"
// or "\t" (as found in JSON-encoded logs) still counts as a break.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`;
const atStart = (source) => new RegExp(START + source, 'dg');

// If a rule has a capture group, only the group is hidden.
const RULES = [
  // Private key blocks, including ones cut off before the END line.
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}?PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,40}?PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/dg,

  // JSON Web Tokens (signed, unsigned, detached and encrypted).
  /eyJ[\w-]{4,}\.(?:[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+|[\w-]+\.[\w-]*|\.[\w-]+)/dg,

  // GitHub. "ghp_" is hidden at any length and in any position.
  /ghp_\w+/dg,
  /github_pat_\w{20,}/dg,
  /ghs_\d+_eyJ[\w-]+\.[\w-]+\.[\w-]+/dg,
  /gh[ousr]_[A-Za-z0-9]{16,}/dg,

  // GitLab
  /(?:gl(?:pat|oas|dt|rtr|rt|cbt|ptt|ft|imt|agent|soat|ffct)-|GR1348941)[\w-]{16,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/dg,

  // npm
  /npm_[A-Za-z0-9]{16,}/dg,

  // Slack tokens and webhook URLs
  /(?:xoxe\.)?xox[a-z]-[A-Za-z0-9-]{8,}/dg,
  /xapp-\d-[A-Za-z0-9-]{8,}/dg,
  /hooks\.slack\.com\/(?:services|workflows|triggers)\/([\w/-]{20,})/dg,

  // OpenAI and Anthropic
  atStart(String.raw`sk-(?:(?:proj|svcacct|admin|None|ant)-[\w-]{16,}|[A-Za-z0-9]{16,})`),

  // Stripe
  atStart(String.raw`(?:sk|rk)_(?:live|test|org)_[A-Za-z0-9_]{10,}`),
  atStart(String.raw`whsec_[A-Za-z0-9]{16,}`),

  // AWS access key IDs and session tokens
  atStart(String.raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])`),
  atStart(String.raw`(?:FwoGZXIvYXdz|FQoGZXIvYXdz|IQoJb3JpZ2lu)[A-Za-z0-9+/=]{20,}`),

  // Google API keys, OAuth tokens and client secrets
  /AIza[\w-]{30,}/dg,
  /ya29\.[\w-]{16,}/dg,
  /GOCSPX-[\w-]{20,}/dg,
  atStart(String.raw`1//0[\w-]{30,}`),

  // Bearer tokens of 16+ characters (a closing full stop is not part of one).
  /\bBearer[ \t]+([\w.~+/=|:%-]{15,}[\w~+/=-])/dgi,

  // Basic authorization header values
  /authorization(?:[ \t]+header)?\\?["'`]?\]?[ \t]*(?:=>|[:=,])[ \t]*\\?["'`]?Basic[ \t]+([\w+/-]+={0,2})/dgi,

  // Passwords in scheme://user:password@host
  /(?<=[a-z0-9+.-]):\/\/[^\s/?#:"`<>]*:([^\s/?#"`<>]+)@(?=[^\s/@])/dgi,
];

// A secret-like name followed by an assignment operator. The value is read
// separately, starting where this match ends.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)(?:\\?["'`])?\]?\*{0,2}[ \t]*(?::=|=>|=(?!=)|:(?![:=]))\*{0,2}[ \t]*/gi;

// \"value\"
const ESCAPED_VALUE = /\\(["'`])((?:(?!\\\1)[^\n])*)\\\1/dy;
// "value", 'value', `value`, b"value"
const QUOTED_VALUE = /[rbuf]{0,2}(["'`])((?:\\.|(?!\1)[^\\\n])*)\1/diy;
// Bare (or unterminated) value. It ends at whitespace, at a closing quote, or
// where the next field of a query string, connection string or list begins.
const BARE_VALUE =
  /\\?["'`]?((?![\s"'`])(?:(?!["'`](?:[\s,;)\]}]|$)|\\["']|&[\w.%-]+=|;[\w.-]+(?: \w+)?=|,["'`]?[\w.-]+["'`]?[=:]|[,;](?:[\s"'`{[]|$))\S)+)/dy;

const OPENER = { ')': '(', ']': '[', '}': '{' };

// Drop punctuation that belongs to the surrounding sentence or code.
function trimmedLength(value) {
  let end = value.length;
  while (end > 0) {
    const last = value[end - 1];
    if (',;."\'`'.includes(last)) {
      end -= 1;
    } else if (last in OPENER) {
      const head = value.slice(0, end);
      if (head.split(last).length <= head.split(OPENER[last]).length) break;
      end -= 1;
    } else {
      break;
    }
  }
  return end;
}

function matchAt(pattern, text, position) {
  pattern.lastIndex = position;
  return pattern.exec(text);
}

function assignedSpans(text) {
  const spans = [];
  for (const name of text.matchAll(ASSIGNMENT)) {
    const position = name.index + name[0].length;
    const quoted =
      matchAt(ESCAPED_VALUE, text, position) ?? matchAt(QUOTED_VALUE, text, position);
    if (quoted) {
      const [start, end] = quoted.indices[2];
      if (end - start >= 8) spans.push([start, end]);
      continue;
    }
    const bare = matchAt(BARE_VALUE, text, position);
    if (bare) {
      const start = bare.indices[1][0];
      const length = trimmedLength(bare[1]);
      if (length >= 8) spans.push([start, start + length]);
    }
  }
  return spans;
}

function redact(text) {
  const spans = assignedSpans(text);
  for (const rule of RULES) {
    for (const match of text.matchAll(rule)) {
      spans.push(match.indices[1] ?? match.indices[0]);
    }
  }
  spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

  let result = '';
  let copied = 0; // end of the last hidden region
  for (const [start, end] of spans) {
    if (start >= copied) {
      result += text.slice(copied, start) + REDACTED;
    }
    copied = Math.max(copied, end);
  }
  return result + text.slice(copied);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in the order added
  const latestByTask = new Map(); // task -> id of its newest item
  let lastId = 0;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at, and is permanent.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot change what the queue holds.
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
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (prompt.trim() === '') return refuse('prompt is empty');

      const previous = find(latestByTask.get(task));
      if (previous?.status === 'waiting' || previous?.status === 'taken') {
        return refuse('task already has an active item');
      }

      const id = String(++lastId);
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
      latestByTask.set(task, id);
      return ok({ id });
    },

    poll() {
      if (paused) return [];
      return [...items.values()]
        .filter((record) => refresh(record).status === 'waiting')
        .map(view);
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      if (typeof worker !== 'string' || worker.trim() === '') {
        return refuse('worker name is blank');
      }
      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: view(record) });
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item was not taken by this worker');
      }

      const { text, outcome, key } = details ?? {};
      const hasKey = key !== undefined && key !== null;
      // A repeat is acknowledged before its contents are even looked at.
      if (hasKey && record.keys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('report is empty');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      // Only the first outcome counts: after it, the item is no longer "taken".
      if (hasOutcome && record.status === 'taken') record.status = outcome;
      if (hasKey) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'cancelled';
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

I haven't run or tested this.

**Choices I made where the definition was open**
- An empty `task` counts as a task like any other, so it can have only one active item.
- `null` for `text`, `outcome` or `key` is treated as absent.
- A repeated key is acknowledged only for the worker that took the item. Anyone else is refused.
- Expiry is permanent, even if `now()` later goes backwards.
- Stripe publishable keys (`pk_…`) are left alone because they are meant to be public.

**Limits of the redaction**
- It works by pattern matching, so treat it as a safety net rather than a guarantee.
- It can hide harmless text. For example, `token = getToken()` is redacted, as the assignment rule applies to any value of 8 or more characters.
- A private key block with no END line hides everything after its header.
- It can miss unusual forms, such as `password: str = "…"` or a URL password containing an unencoded `/` or `#`.

Test the redaction first, using both real-looking secrets and ordinary text that should pass through unchanged.