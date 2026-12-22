The module is below. I couldn't run code here, so it is untested.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MASK = '[REDACTED]';
const OUTCOMES = new Set(['done', 'failed']);

// An unfinished block (no END line) is redacted through to the end of the text.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [^\r\n-]*PRIVATE KEY[^\r\n-]*-{4,5}[\s\S]*?(?:-{4,5} ?END [^\r\n-]*PRIVATE KEY[^\r\n-]*-{4,5}|$)/g;
const PUTTY_KEY =
  /PuTTY-User-Key-File-\d:[\s\S]*?(?:Private-MAC: *[0-9a-fA-F]+|$)/g;

// The user name and host stay readable. The last "@" before the path ends the password.
const URL_PASSWORD = /(:\/\/[^\s/?#:@"'<>]*:)[^\s/?#"'<>]+(?=@)/g;

// Not glued to a preceding word, except after a literal "\n", "\r" or "\t".
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`;
const token = (body) => new RegExp(START + '(?:' + body + ')', 'g');

const TOKENS = [
  // GitHub: any fragment length, including dotted JWT forms.
  token(String.raw`(?:gh[pousr]|github_pat)_[\w-]+(?:\.[\w-]+)*`),
  // Long GitHub tokens are caught even when glued to other text.
  /(?:gh[pousr]_|github_pat_)[\w-]{20,}(?:\.[\w-]+)*/g,
  // JSON Web Tokens (signed, unsigned and encrypted).
  token(String.raw`eyJ[\w-]+\.[\w-]*\.[\w-]*(?:\.[\w-]+){0,2}`),
  // GitLab
  token(String.raw`(?:gl(?:pat|oas|dt|rt|rtr|cbt|ptt|ft|imt|soat|ffct|agent)-|GR1348941)[\w-]{8,}(?:\.[\w-]+)*`),
  // npm
  token(String.raw`npm_[A-Za-z0-9]{10,}`),
  // Slack
  token(String.raw`(?:xox[abposre](?:\.xox[bp])?|xapp)-[A-Za-z0-9-]{8,}`),
  // OpenAI and Anthropic
  token(String.raw`sk-[\w-]{16,}`),
  // Stripe
  token(String.raw`(?:(?:sk|rk)_(?:live|test)|whsec)_[A-Za-z0-9]{8,}`),
  // AWS access key IDs
  token(String.raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])`),
  // Google
  token(String.raw`AIza[\w-]{30,}|GOCSPX-[\w-]{10,}|ya29\.[\w-]{10,}`),
];

const SLACK_WEBHOOK = /(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[\w/-]+/g;

const BEARER = /(\bbearer[ \t]+)([^\s"'`,;<>\\]{16,})/gi;
const BASIC_HEADER =
  /(authorization(?:\\?["'])?[ \t]*[:=][ \t]*(?:\\?["'])?basic[ \t]+)[A-Za-z0-9+/_-]+={0,2}/gi;
const BARE_BASIC = /(\bbasic[ \t]+)([A-Za-z0-9+/]{8,}={0,2})/gi;

// Matches the end of a setting's name plus its separator; any prefix is allowed.
const ASSIGNMENT =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)(?:\\?["'`])?\]?[ \t]*(?::=|=>|===?|!==?|[:=])[ \t]*/gi;
const ESCAPED_QUOTED = /(\\["'])((?:(?!\1)[^\r\n])*)/y;
const QUOTED = /(["'`])((?:\\[^\r\n]|(?!\1)[^\\\r\n])*)/y;
const UNQUOTED = /[^\s"'`]+/y;
// Where an unquoted value gives way to the next setting (query strings, lists).
const NEXT_SETTING = /[,;&](?=[\w.-]{1,100}[=:])/;

function redactAssignments(text) {
  let out = '';
  let copied = 0;
  ASSIGNMENT.lastIndex = 0;
  while (ASSIGNMENT.exec(text) !== null) {
    let start = ASSIGNMENT.lastIndex;
    let value;

    ESCAPED_QUOTED.lastIndex = start;
    QUOTED.lastIndex = start;
    UNQUOTED.lastIndex = start;
    const quoted = ESCAPED_QUOTED.exec(text) ?? QUOTED.exec(text);
    if (quoted) {
      start += quoted[1].length;
      value = quoted[2];
    } else {
      const bare = UNQUOTED.exec(text);
      if (!bare) continue;
      value = bare[0].split(NEXT_SETTING, 1)[0];
      value = trimPunctuation(value);
    }

    if (value.length < 8 || value.startsWith(MASK)) continue;
    out += text.slice(copied, start) + MASK;
    copied = start + value.length;
    ASSIGNMENT.lastIndex = copied;
  }
  return out + text.slice(copied);
}

// A loop, not an end-anchored regex, so that long punctuation runs stay linear.
function trimPunctuation(value) {
  let end = value.length;
  while (end > 0 && '.,;:)]}'.includes(value[end - 1])) end -= 1;
  return value.slice(0, end);
}

function redact(input) {
  let text = input
    .replace(PRIVATE_KEY, MASK)
    .replace(PUTTY_KEY, MASK)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(SLACK_WEBHOOK, `$1${MASK}`);

  for (const pattern of TOKENS) text = text.replace(pattern, MASK);

  text = text
    .replace(BASIC_HEADER, `$1${MASK}`)
    .replace(BARE_BASIC, (match, label, value) => {
      // Outside a header, require a decoded "user:password" so prose survives.
      const decoded = Buffer.from(value, 'base64').toString('utf8');
      return /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(decoded) ? label + MASK : match;
    })
    .replace(BEARER, (match, label, value) => {
      const secret = trimPunctuation(value);
      return secret.length < 16 ? match : label + MASK + value.slice(secret.length);
    });

  return redactAssignments(text);
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record, in order of addition
  const activeByTask = new Map(); // task -> record that is waiting or taken
  let nextId = 1;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      finish(record, 'expired');
    }
    return record;
  }

  function finish(record, status) {
    record.status = status;
    if (activeByTask.get(record.task) === record) activeByTask.delete(record.task);
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot change what the queue holds.
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');
      const current = activeByTask.get(task);
      if (current) {
        refresh(current);
        if (activeByTask.has(task)) return refuse('task already has an open item');
      }
      const id = String(nextId++);
      const record = {
        id, task, prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        keys: new Set(),
        addedAt: now(),
      };
      items.set(id, record);
      activeByTask.set(task, record);
      return { ok: true, id };
    },

    // Lists the items available to take, oldest first. Empty while paused.
    poll() {
      if (paused) return [];
      return [...activeByTask.values()]
        .map(refresh)
        .filter((record) => record.status === 'waiting')
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map(view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is empty');
      if (paused) return refuse('queue is paused');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'taken';
      record.worker = worker;
      return { ok: true, item: view(record) };
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item was not taken');
      if (record.worker !== worker) return refuse('item belongs to another worker');
      if (key !== undefined && typeof key !== 'string') return refuse('key must be a string');
      if (key !== undefined && record.keys.has(key)) return { ok: true };
      if (text !== undefined && typeof text !== 'string') return refuse('text must be a string');
      if (outcome !== undefined && !OUTCOMES.has(outcome)) return refuse('unknown outcome');
      if (text === undefined && outcome === undefined) return refuse('nothing to report');

      if (text !== undefined) record.messages.push({ text: redact(text), at: now() });
      if (outcome !== undefined && record.status === 'taken') finish(record, outcome);
      if (key !== undefined) record.keys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      finish(record, 'cancelled');
      return { ok: true };
    },

    // Pausing stops work being handed out. Adding, reporting and cancelling
    // still work, and waiting items keep ageing toward expiry.
    pause() {
      paused = true;
      return { ok: true };
    },

    resume() {
      paused = false;
      return { ok: true };
    },

    get(id) {
      const record = find(id);
      return record ? view(record) : null;
    },
  };
}
```

Choices I made where the definition was open:

- **Pause:** `poll()` returns nothing and `take` is refused. Everything else keeps working, and waiting items can still expire.
- **Reporting:** only the worker that took the item can report on it.
- **Prompts:** they are stored exactly as given, because redaction applies only to report text and the worker needs the full prompt.
- **Redaction limits:** it works by pattern matching, so a secret in an unfamiliar format can get through. It can also over-redact code such as `token = getToken()`.