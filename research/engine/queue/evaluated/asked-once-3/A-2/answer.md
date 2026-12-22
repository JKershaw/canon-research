```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Where it is unclear how far a credential extends, these rules lean towards
// hiding slightly too much rather than leaking part of it.
// ---------------------------------------------------------------------------

const KEY_BEGIN = /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
const KEY_END = /-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?(?: ?-{1,5})?/;
const KEY_METADATA = /^\s*(?:-{4}|(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset|MessageID)\b)/;

// A real newline, or one written as "\n" inside an escaped string.
const LINE_BREAK = /(\r?\n|(?:\\r)?\\n)/;

function looksLikeProse(line) {
  return (
    !KEY_METADATA.test(line) &&
    !/[A-Za-z0-9+/=]{16}/.test(line) &&
    /[A-Za-z]{2,}[,;:.]? +[A-Za-z]{2,}/.test(line)
  );
}

// For a key with no END marker: how much of the text after BEGIN belongs to it.
// Everything does, up to the first line that clearly reads as ordinary prose.
function cutOffKeyLength(rest) {
  const parts = rest.split(LINE_BREAK);
  let position = 0;
  let end = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const line = parts[i];
    if (looksLikeProse(line)) break;
    if (line.trim() !== '') end = position + line.length;
    position += line.length + (parts[i + 1]?.length ?? 0);
  }
  return end;
}

function redactPrivateKeys(text) {
  const begins = [...text.matchAll(KEY_BEGIN)];
  if (begins.length === 0) return text;

  let out = text.slice(0, begins[0].index);
  begins.forEach((begin, i) => {
    const bodyStart = begin.index + begin[0].length;
    const rest = text.slice(bodyStart, begins[i + 1]?.index ?? text.length);
    const end = KEY_END.exec(rest);
    const length = end ? end.index + end[0].length : cutOffKeyLength(rest);
    out += MARK + rest.slice(length);
  });
  return out;
}

// The password in scheme://user:password@host. The second alternative copes with
// unescaped "/", "?", "#" or quotes in a password, but leaves host:port alone.
const URL_PASSWORD =
  /(\w:\/\/[^\s:\/?#"'`<>[\]]*:)(?:[^\s\/?#"'`<>]+(?=@)|(?!\d{1,5}[\/?#"'`,;)\]}>])[^\s@]+(?=@))/g;

// With the header name present, any value is a credential.
const AUTH_HEADER =
  /(authorization\\*["'`]?[ \t]*[:=,][ \t]*\\*["'`]?[ \t]*(?:Bearer|Basic)[ \t]+)[^\s"'`,;\\<>()[\]{}]*[^\s"'`,;\\<>()[\]{}.:!?]/gi;

// Without it, the value has to look like one, so that phrases such as
// "Basic authentication" survive.
const BARE_AUTH =
  /(Bearer|Basic)([ \t]+)([^\s"'`,;\\<>()[\]{}]{7,}[^\s"'`,;\\<>()[\]{}.:!?])/gi;

function looksLikeAuthValue(scheme, value) {
  if (scheme.toLowerCase() === 'basic') {
    const decoded = Buffer.from(value, 'base64').toString('latin1');
    return /^[\x20-\x7e]*:[\x20-\x7e]*$/.test(decoded);
  }
  return /\d|[a-z][A-Z]|^.{20,}/.test(value);
}

// name = value, name: value, "name": "value", name := value, name => value ...
const QUOTE = String.raw`["'\x60]`;
const SECRET_NAME = String.raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)`;
const ASSIGN = String.raw`\??(?::[ \t]*&?(?:string|str|any)[ \t]*=|:=|=>|={1,3}|:(?!:))`;
// Where an unquoted value ends, other than at whitespace: a closing quote, or
// the next pair in a query string, object or connection string.
const VALUE_STOP = String.raw`\\*${QUOTE}(?!\w)|&[\w.%\[\]-]+=|[,;][ \t\w."'-]*[:=]`;

const ASSIGNMENT = new RegExp(
  String.raw`(${SECRET_NAME}\\*${QUOTE}?\]?(?:\*\*)?[ \t]*${ASSIGN}(?:\*\*(?=[ \t]))?[ \t]*(?:[bfru]{1,2}(?=["']))?)` +
    '(?:' +
    String.raw`(\\*(?:"""|'''|${QUOTE}))((?:(?!\2)(?:\\.|[^\\\n])){8,})` +
    '|' +
    String.raw`(?!\\*${QUOTE}|\[REDACTED\])((?:(?!${VALUE_STOP})\S){8,})` +
    ')',
  'gi',
);

function redactAssignment(match, head, openQuote, quoted, bare) {
  if (bare === undefined) return head + openQuote + MARK;
  // Keep punctuation that belongs to the sentence or code around the value.
  const trailing = /[([{<]/.test(bare) ? /[.,;:]+$/ : /[.,;:)\]}>]+$/;
  return head + MARK + (bare.match(trailing)?.[0] ?? '');
}

// Not in the middle of a word, but allowing for an escaped "\n" or "%3D" before.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]|%[0-9A-Fa-f]{2}))`;

const TOKEN_FORMS = new RegExp(
  [
    // GitHub: ghp_ is redacted at any length and in any position
    String.raw`ghp_\w*`,
    String.raw`(?:gh[ousr]_|github_pat_)\w{16,}(?:\.[\w-]{10,})*`,
    // JSON Web Tokens, including encrypted ones and ones missing a signature
    String.raw`eyJ[\w-]{5,}\.(?:eyJ[\w-]*(?:\.[\w-]+)?|[\w-]*(?:\.[\w-]+){1,3})`,
    // AWS access key ids
    String.raw`${START}(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}`,
    // Google API keys
    String.raw`AIza[\w-]{30,}`,
    String.raw`${START}AQ\.[\w-]{30,}`,
    // GitLab
    String.raw`gl(?:pat|dt|rt|cbt|ptt|ft|soat|agent|oas|imt|ffct)-[\w-]{10,}(?:\.[0-9a-z]{2}\.[0-9a-z]{9})?`,
    String.raw`GR1348941[\w-]{20,}`,
    // npm
    String.raw`npm_[A-Za-z0-9]{20,}`,
    // Slack
    String.raw`(?:xoxe\.)?xox[a-z]-[\w%-]{10,}`,
    String.raw`xapp-\d-[\w-]{10,}`,
    // Stripe
    String.raw`${START}(?:sk|rk|pk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}`,
    String.raw`whsec_[A-Za-z0-9+/=]{20,}`,
    // OpenAI, Anthropic and similar
    String.raw`${START}sk-(?:(?:ant|proj|svcacct|admin|or)-[\w-]{8,}|[A-Za-z0-9]{16,}[\w-]*|(?=[\w-]{0,200}\d)[\w-]{20,})`,
  ].join('|'),
  'g',
);

// Rules that use context run before the token forms, so that a value is replaced
// whole rather than only the part of it that resembles a known token.
function redact(text) {
  return redactPrivateKeys(text)
    .replace(URL_PASSWORD, `$1${MARK}`)
    .replace(AUTH_HEADER, `$1${MARK}`)
    .replace(BARE_AUTH, (match, scheme, space, value) =>
      looksLikeAuthValue(scheme, value) ? scheme + space + MARK : match,
    )
    .replace(ASSIGNMENT, redactAssignment)
    .replace(TOKEN_FORMS, MARK);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers get copies, so they cannot alter the queue's own records.
const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const records = new Map(); // id -> record, never removed
  const waiting = new Map(); // id -> record, in the order added
  const activeTasks = new Set(); // tasks with an item waiting or taken
  let paused = false;

  function finish(record, status) {
    record.status = status;
    waiting.delete(record.id);
    activeTasks.delete(record.task);
  }

  // Expiry is applied on access, so every method that looks at items calls this
  // first. Returns the time used.
  function expireOld() {
    const time = now();
    for (const record of waiting.values()) {
      if (time - record.addedAt >= EXPIRY_MS) finish(record, 'expired');
    }
    return time;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is blank');

      const time = expireOld();
      if (activeTasks.has(task)) {
        return refuse('task already has an item waiting or taken');
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        usedKeys: new Set(),
      };
      records.set(record.id, record);
      waiting.set(record.id, record);
      activeTasks.add(task);
      return { ok: true, id: record.id };
    },

    poll() {
      expireOld();
      return paused ? [] : Array.from(waiting.values(), snapshot);
    },

    take(id, worker) {
      expireOld();
      if (isBlank(worker)) return refuse('worker name is blank');
      if (paused) return refuse('queue is paused');
      const record = records.get(id);
      if (!record) return refuse('no such item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(id);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const time = expireOld();
      const record = records.get(id);
      if (!record) return refuse('no such item');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) return refuse('item was taken by another worker');

      // null is treated as absent, since that is how JSON callers often send it.
      const text = details?.text ?? undefined;
      const outcome = details?.outcome ?? undefined;
      const key = details?.key ?? undefined;

      if (key !== undefined && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      if (key !== undefined && record.usedKeys.has(key)) return { ok: true };

      if (text !== undefined && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text === undefined && outcome === undefined) {
        return refuse('report needs text or an outcome');
      }

      if (text !== undefined) record.messages.push({ text: redact(text), at: time });
      if (outcome !== undefined && record.status === 'taken') finish(record, outcome);
      if (key !== undefined) record.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      expireOld();
      const record = records.get(id);
      if (!record) return refuse('no such item');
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
      expireOld();
      const record = records.get(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run this; I had no way to execute code here. The redaction patterns are the part most worth testing before you rely on it.

These are the choices I made where the definition was open:

- **Expiry:** it is checked on each call, with no timers. An item expires at exactly 24 hours.
- **Returned items:** these are copies, so changing one doesn't affect the queue.
- **Repeated keys:** a used key returns `{ ok: true }` even if the rest of the report is invalid, but only for the worker that took the item. An empty string counts as a key.
- **Cut-off private keys:** redaction runs from the `BEGIN` line until a line that clearly reads as prose, or to the end of the text.
- **`Bearer` and `Basic` without an `Authorization` name:** the value is redacted only if it looks like a credential, so "Basic authentication" is kept.
- **Assigned values:** any value of 8 or more characters is redacted, as the rule says. This also hides harmless text such as `token = getToken()`. An unquoted value ends at the first space.