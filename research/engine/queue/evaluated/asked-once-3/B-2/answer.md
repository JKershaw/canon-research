```js
const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// Credentials recognised by their form. Order matters.
const TOKEN_PATTERNS = [
  // Private key blocks. A block with no end marker runs to the end of the text.
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g,
  // GitHub. ghp_ goes first so that no other pattern can split it.
  /ghp_[\w-]*/g,
  /gh[ousr]_[\w-]{10,}(?:\.[\w-]+){0,2}/g,
  /github_pat_\w{20,}/g,
  // GitLab
  /(?:gl(?:pat|dt|rt|ptt|ft|soat|cbt|imt|agent|oas|ffct)-|GR1348941)[\w-]{16,}(?:\.[\w-]+){0,2}/g,
  // npm
  /npm_[A-Za-z0-9]{16,}/g,
  // Slack
  /(?:xoxe\.)?(?:xox[a-z]|xapp|xwfp)-[A-Za-z0-9-]{10,}/g,
  // Stripe
  /(?<![A-Za-z0-9])(?:(?:sk|rk)_(?:live|test)|whsec)_[A-Za-z0-9]{8,}/g,
  // OpenAI, Anthropic. Also matches after a literal "\n", "\r" or "\t".
  /(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))sk-[\w-]{16,}/g,
  // Google API keys
  /AIza[\w-]{30,}/g,
  // AWS access key ids
  /(?<![A-Z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // JSON Web Tokens: encrypted (five parts), then signed or unsigned (three)
  /eyJ[\w-]+\.[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+/g,
  /eyJ[\w-]+\.[\w-]+\.[\w-]*/g,
];

const AUTH_HEADER =
  /(authorization[\\"'`\]]{0,4}[ \t]*(?:=>|[:=,])[ \t]*[\\"'`]{0,4}(?:bearer|basic)[ \t]+)(?!\$\{)[^\s"'`\\,;<>(){}]+/gi;

// The password runs to the last "@" of the authority, in case it contains one.
const URL_PASSWORD = /(:\/\/[^\s/?#:@"`<>]*:)[^\s/?#"`<>]+(?=@)/g;

// A sensitive name, its closing quote or bracket if any, and the operator.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[-_ .]?key)(?:\\*["'`])?\]?[ \t]*(?::=|=>|:(?!:)|=(?![=>]))[ \t]*/gi;
const OPENING_QUOTE = /\\*["'`]/y;
// "," ";" and "&" end a bare value only where they look like separators.
const BARE_VALUE = /(?:[^\s"'`;&,]|["'`](?=\w)|[;&,](?!\s|$|[\w.-]+[=:]))*/y;

/** Drops sentence punctuation and unmatched closing brackets from a bare value. */
function trimmedLength(value) {
  const surplus = { ')': 0, ']': 0, '}': 0, '>': 0 };
  const closerFor = { '(': ')', '[': ']', '{': '}', '<': '>' };
  for (const ch of value) {
    if (ch in surplus) surplus[ch] += 1;
    else if (ch in closerFor) surplus[closerFor[ch]] -= 1;
  }
  let end = value.length;
  while (end > 0) {
    const ch = value[end - 1];
    if (surplus[ch] > 0) surplus[ch] -= 1;
    else if (!'.,;:'.includes(ch)) break;
    end -= 1;
  }
  return end;
}

/** Returns [start, end] of the value beginning at `from`, without its quotes. */
function valueSpan(text, from) {
  OPENING_QUOTE.lastIndex = from;
  const open = OPENING_QUOTE.exec(text)?.[0];

  if (!open) {
    BARE_VALUE.lastIndex = from;
    const value = BARE_VALUE.exec(text)[0];
    return [from, from + trimmedLength(value)];
  }

  const quote = open.at(-1);
  const escaped = open.length > 1;
  const start = from + open.length;
  let end = start;
  let closed = false;

  while (end < text.length && text[end] !== '\n') {
    if (text[end] === quote || (escaped && text.startsWith(open, end))) {
      closed = true;
      break;
    }
    end += !escaped && text[end] === '\\' ? 2 : 1;
  }
  end = Math.min(end, text.length);

  // An unclosed quote is usually a cut-off secret. It can also be the closing
  // quote of a phrase such as "Enter password: ", which is left alone.
  if (!closed && /^[\s,)+;]/.test(text.slice(start, end))) return [start, start];
  return [start, end];
}

function redactAssignments(text) {
  let output = '';
  let copied = 0;

  for (const match of text.matchAll(ASSIGNMENT)) {
    const from = match.index + match[0].length;
    if (from < copied) continue;

    const [start, end] = valueSpan(text, from);
    const value = text.slice(start, end);
    // "[REDACTED]@host" is a URL already handled, so the host must survive.
    if (value.length < 8 || value === REDACTED || value.startsWith(`${REDACTED}@`)) continue;

    output += text.slice(copied, start) + REDACTED;
    copied = end;
  }

  return output + text.slice(copied);
}

function redact(text) {
  let result = text;
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, REDACTED);
  result = result.replace(AUTH_HEADER, `$1${REDACTED}`);
  result = result.replace(URL_PASSWORD, `$1${REDACTED}`);
  return redactAssignments(result);
}

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

function snapshot({ id, task, prompt, status, worker, messages }) {
  return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
}

export function createQueue({ now }) {
  const items = new Map(); // id -> item, never removed
  const open = new Map(); // task -> waiting or taken item, in the order added
  let paused = false;

  function finish(item, status) {
    item.status = status;
    open.delete(item.task);
  }

  // Expiry is applied lazily, before anything reads or changes an item.
  function expire() {
    const time = now();
    for (const item of open.values()) {
      if (item.status === 'waiting' && time - item.addedAt >= DAY_MS) finish(item, 'expired');
    }
  }

  return {
    add({ task, prompt } = {}) {
      expire();
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is blank');
      if (open.has(task)) return refuse('task already has an open item');

      const id = String(items.size + 1);
      const item = {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      items.set(id, item);
      open.set(task, item);
      return ok({ id });
    },

    poll() {
      expire();
      if (paused) return [];
      return [...open.values()].filter((item) => item.status === 'waiting').map(snapshot);
    },

    take(id, worker) {
      expire();
      if (paused) return refuse('queue is paused');
      if (isBlank(worker)) return refuse('worker is blank');
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      return ok({ item: snapshot(item) });
    },

    report(id, worker, body) {
      expire();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.worker === null || item.worker !== worker) return refuse('not your item');

      const { text, outcome, key } = body ?? {};
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      // A repeated key is a retry: succeed without looking at the rest.
      if (key !== undefined && item.keys.has(key)) return ok();

      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (text === undefined && outcome === undefined) return refuse('empty report');

      if (text !== undefined) item.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && item.status === 'taken') finish(item, outcome);
      if (key !== undefined) item.keys.add(key);
      return ok();
    },

    cancel(id) {
      expire();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      finish(item, 'cancelled');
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
      return item ? snapshot(item) : null;
    },
  };
}
```

I haven't run or tested this, so treat the redaction patterns in particular as unverified.

Choices I made where the definition was open:

- **Expiry:** an item expires at exactly 24 hours.
- **Retried reports:** a repeated key from the right worker returns `ok` without checking the new text or outcome.
- **Returned items:** they are copies, so changing one doesn't change the queue.
- **Authorization values:** `Bearer` and `Basic` values are redacted only when an `Authorization` header name is present, so ordinary prose like "basic setup" is left alone.
- **Over-redaction:** a cut-off private key redacts the rest of the message. The name-based rule also catches harmless values such as `token: process.env.TOKEN`.
- **Limits:** redaction is pattern matching and will miss some things, such as `password: str = "..."` or a secret split across two reports.