This module uses no imports beyond Node's built-in `Buffer`. I couldn't run code here, so it is untested.

```js
const DAY_MS = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Report text comes from workers we don't control, so every pattern here is
// written to avoid catastrophic or quadratic backtracking on hostile input.
// ---------------------------------------------------------------------------

// A block with no END line is redacted to the end of the text: there is no
// reliable way to tell where a truncated key stops.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

// scheme://user:SECRET@host. A port followed by ? or # is not a password.
const URL_PASSWORD = /(:\/\/[^\s/?#:@"<>]*:)(?!\d{1,5}[?#])[^\s/"<>`]+(?=@)/g;

// Inside an Authorization header, whatever follows the scheme is a secret.
const AUTH_HEADER =
  /(authorization(?:\\{0,8}["'])?\]?[ \t]*[:=][ \t]*(?:\\{0,8}["'`])?(?:bearer|basic)[ \t]+)([A-Za-z0-9._~+/=-]+)/gi;

// Elsewhere "basic" and "bearer" are also English words, so the value is checked.
const AUTH_BARE = /(?<![A-Za-z])((bearer|basic)[ \t]+)([A-Za-z0-9._~+/=-]{8,})/gi;

const SECRET_NAME =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[-_. ]?key)(?:\\{0,8}["'`])?\]?[ \t]*(?::=|=>|=(?!=)|:(?!:))[ \t]*/gi;
const OPENING_QUOTE = /\\{0,8}["'`]/y;
const NEXT_SETTING = /[,;&]\\{0,8}["']?[\w.-]+\\{0,8}["']?[=:]/y;
const SCHEME_AND_MARK = /^(?:bearer|basic)[ \t]+\[REDACTED\]\.*$/i;
const TRAILING_PUNCTUATION = new Set([',', ';', '.', ')', ']', '}', '>', '"', "'", '`']);

const SLACK_WEBHOOK = /(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[\w/+-]+/g;

const KNOWN_TOKENS = [
  // GitHub
  /gh[pousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_\w{22,}/g,
  // GitLab
  /gl(?:pat|oas|dt|rt|cbt|ptt|ft|imt|agent|soat|ffct)-[\w-]{20,}(?:\.[\w-]+)*/g,
  /GR1348941[\w-]{20,}/g,
  // npm
  /npm_[A-Za-z0-9]{16,}/g,
  // Slack
  /(?:xox[abeoprs](?:\.xox[bp])?|xapp)-[A-Za-z0-9-]{10,}/g,
  // OpenAI and Anthropic. The left boundary spares words such as "task-...",
  // while still allowing for escaped newlines and terminal colour codes.
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=\x1b\[[\d;]{0,16}m))sk-[\w-]{20,}/g,
  // Stripe
  /(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /whsec_[A-Za-z0-9+/=]{16,}/g,
  // AWS access key ids (secret keys are caught by the assignment rule)
  /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // Google
  /AIza[\w-]{30,}/g,
  /ya29\.[\w-]{20,}(?:\.[\w-]+)*/g,
  /GOCSPX-[\w-]{20,}/g,
  /(?<![\w/])1\/\/0[\w-]{30,}/g,
];

// A run of dot-separated base64url segments, which may contain a JWT or JWE.
const DOTTED_RUN = /(?<![\w-])[\w-]+(?:\.[\w-]*)+/g;

function redactJwt(run) {
  const parts = run.split('.');
  let offset = 0;
  for (let i = 0; i + 2 < parts.length; i++) {
    const at = parts[i].indexOf('eyJ');
    if (at !== -1 && parts[i].length - at >= 8 && (parts[i + 1] || parts[i + 2])) {
      let end = run.length;
      while (run[end - 1] === '.') end--;
      return run.slice(0, offset + at) + MARK + run.slice(end);
    }
    offset += parts[i].length + 1;
  }
  return run;
}

function splitTrailingDots(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === '.') end--;
  return [value.slice(0, end), value.slice(end)];
}

function isBasicCredential(value) {
  const decoded = Buffer.from(value, 'base64').toString('utf8');
  return decoded.includes(':') && !/[\x00-\x08\x0e-\x1f\ufffd]/.test(decoded);
}

function looksLikeBearerToken(value) {
  return value.length >= 16 || (value.length >= 8 && /\d|[_+/=~.]|[a-z][A-Z]/.test(value));
}

// Returns [start, end] of the value being assigned at position `from`.
function valueSpan(text, from) {
  OPENING_QUOTE.lastIndex = from;
  const quote = OPENING_QUOTE.exec(text)?.[0];

  if (quote) {
    const start = from + quote.length;
    let i = start;
    while (i < text.length && text[i] !== '\n' && text[i] !== '\r' && !text.startsWith(quote, i)) {
      i += quote.length === 1 && text[i] === '\\' ? 2 : 1;
    }
    return [start, Math.min(i, text.length)];
  }

  // Unquoted: runs to whitespace, or to a delimiter that starts another setting.
  let end = from;
  for (; end < text.length && !/\s/.test(text[end]); end++) {
    if (text[end] === ',' || text[end] === ';' || text[end] === '&') {
      NEXT_SETTING.lastIndex = end;
      if (NEXT_SETTING.test(text)) break;
    }
  }
  while (
    end > from &&
    TRAILING_PUNCTUATION.has(text[end - 1]) &&
    !text.startsWith(MARK, end - MARK.length)
  ) {
    end--;
  }
  return [from, end];
}

function redactAssignments(text) {
  let output = '';
  let copied = 0;
  SECRET_NAME.lastIndex = 0;

  while (SECRET_NAME.exec(text)) {
    const [start, end] = valueSpan(text, SECRET_NAME.lastIndex);
    const value = text.slice(start, end);
    // "x-access-token:[REDACTED]@host" was already handled as a URL password.
    const handled = value.startsWith(`${MARK}@`) || SCHEME_AND_MARK.test(value);

    if (value.length >= 8 && !handled) {
      output += text.slice(copied, start) + MARK;
      copied = end;
    }
    SECRET_NAME.lastIndex = Math.max(SECRET_NAME.lastIndex, end);
  }
  return output + text.slice(copied);
}

function redact(text) {
  let result = text
    .replace(PRIVATE_KEY, MARK)
    .replace(URL_PASSWORD, `$1${MARK}`)
    .replace(AUTH_HEADER, (match, prefix, raw) => {
      const [value, dots] = splitTrailingDots(raw);
      return value ? prefix + MARK + dots : match;
    })
    .replace(AUTH_BARE, (match, prefix, scheme, raw) => {
      const [value, dots] = splitTrailingDots(raw);
      const secret = scheme.toLowerCase() === 'basic'
        ? isBasicCredential(value)
        : looksLikeBearerToken(value);
      return secret ? prefix + MARK + dots : match;
    });

  result = redactAssignments(result).replace(SLACK_WEBHOOK, `$1${MARK}`);
  for (const pattern of KNOWN_TOKENS) result = result.replace(pattern, MARK);
  return result.replace(DOTTED_RUN, redactJwt);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers only ever get copies, so they cannot alter the queue's records.
const view = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now = Date.now } = {}) {
  const items = new Map();   // id -> item, everything ever added
  const waiting = new Set(); // waiting items, oldest first
  const open = new Map();    // task -> its waiting or taken item
  let lastId = 0;
  let paused = false;

  // Moves a waiting or taken item to a finished state.
  function close(item, status) {
    item.status = status;
    waiting.delete(item);
    open.delete(item.task);
  }

  function expire() {
    const time = now();
    for (const item of waiting) {
      if (time - item.addedAt >= DAY_MS) close(item, 'expired');
    }
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      expire();
      if (open.has(task)) return refuse('task already has an open item');

      const item = {
        id: `item-${++lastId}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(item.id, item);
      waiting.add(item);
      open.set(task, item);
      return ok({ id: item.id });
    },

    poll() {
      expire();
      return paused ? [] : Array.from(waiting, view);
    },

    take(id, worker) {
      expire();
      if (paused) return refuse('queue is paused');
      if (isBlank(worker)) return refuse('worker name is empty');

      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(item);
      return ok({ item: view(item) });
    },

    report(id, worker, details) {
      expire();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.worker === null || item.worker !== worker) {
        return refuse('not taken by this worker');
      }

      // A repeated key is a retry, whatever else it now contains.
      const { text, outcome, key } = details ?? {};
      if (key != null && item.keys.has(key)) return ok();

      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (text == null && outcome == null) return refuse('empty report');

      if (text != null) item.messages.push({ text: redact(text), at: now() });
      // Only the first outcome counts.
      if (outcome != null && item.status === 'taken') close(item, outcome);
      if (key != null) item.keys.add(key);
      return ok();
    },

    cancel(id) {
      expire();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      close(item, 'cancelled');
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
      expire();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```

**Before you rely on it with other people's workers**

- **Worker names are not authentication.** `get` shows who took an item, so another caller could report under that name. If that matters, put an authenticating layer in front that sets `worker` itself.
- **Prompts are visible and unredacted.** They are kept as given, as required, and any caller of `poll` can read them. Don't put secrets in prompts.
- **Redaction is best effort.** It won't catch a secret with no recognisable form or label, or a URL password containing an unencoded `/`.
- **Nothing is size-limited.** Items, messages and keys stay in memory for the life of the queue.

**Choices I made where the definition was open**

- A private key block with no end line is redacted through to the end of the message.
- Outside an `Authorization` header, `Bearer` and `Basic` values are redacted only if they look like credentials, so phrases such as "basic configuration" survive.
- The assignment rule errs towards redacting, so harmless code such as `token = process.env.TOKEN` will lose its right-hand side.
- Stripe publishable (`pk_`) keys are left alone, since they are meant to be public.