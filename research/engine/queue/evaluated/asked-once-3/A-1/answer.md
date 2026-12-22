This is a single ES module with no dependencies beyond Node built-ins. I haven't run it.

```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const raw = String.raw;

// \x60 is a backtick, spelled this way so it can sit inside template literals.
const QUOTE = raw`["'\x60]`;
const NOT_REDACTED_YET = raw`(?!\[REDACTED\])`;

const SECRET_NAME =
  raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)`;
// What may sit between a name and its separator: "name", \"name\", ['name'].
const NAME_END = raw`\\*${QUOTE}?\]?[ \t]*`;

// --- Private key blocks ----------------------------------------------------

const KEY_MARKER =
  /-{4,5} ?(BEGIN|END) [A-Z0-9 ]{0,40}?PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
const KEY_HEADERS =
  /(?:(?:\s|\\[nr])*(?:Proc-Type|DEK-Info|Version|Comment|Hash|Charset):[^\n\\]*)*/y;
// A gap, a run of base64 (or escaped newlines), and whether it ends its line.
const KEY_CHUNK =
  /([\s"'`>|,.…]*)([A-Za-z0-9+/=\\]+)(?=([^\w\n]*(?:\n|$))?)/y;
const PARTIAL_END_MARKER = /(?:\s|\\[nr])*-{1,5}(?:END[A-Z0-9 ]*-*|EN|E)?$/y;

function matchEnd(regex, text, from) {
  regex.lastIndex = from;
  return regex.test(text) ? regex.lastIndex : from;
}

// A block with no END marker: redact what still looks like key material, so
// that ordinary text following a truncated key survives.
function cutOffKeyEnd(text, from) {
  let end = matchEnd(KEY_HEADERS, text, from);
  for (let first = true; ; first = false) {
    KEY_CHUNK.lastIndex = end;
    const match = KEY_CHUNK.exec(text);
    if (!match) break;
    const [, gap, chunk, lineEnd] = match;
    const endsLine =
      lineEnd !== undefined && (first || !/\n\s*\n/.test(gap));
    const looksEncoded =
      first && /\d|[A-Z]{2}|[a-z][A-Z]|[\\+/=]/.test(chunk);
    if (chunk.length < 16 && !endsLine && !looksEncoded) break;
    end = KEY_CHUNK.lastIndex;
  }
  return matchEnd(PARTIAL_END_MARKER, text, end);
}

function redactPrivateKeys(text) {
  const markers = [...text.matchAll(KEY_MARKER)];
  let result = '';
  let position = 0;
  markers.forEach((marker, i) => {
    if (marker[1] !== 'BEGIN') return;
    const next = markers[i + 1];
    const end =
      next && next[1] === 'END'
        ? next.index + next[0].length
        : cutOffKeyEnd(text, marker.index + marker[0].length);
    result += text.slice(position, marker.index) + REDACTED;
    position = end;
  });
  return result + text.slice(position);
}

// --- URL passwords ---------------------------------------------------------

// Up to the last "@" of the authority, so an unescaped "@" is covered.
const URL_PASSWORD =
  /(\w:\/\/[^\s/?#:"'`<>]*:)(?:[^\s/?#"'`<>]|'(?=\w))+(?=@)/g;
// Passwords with an unescaped "/", "?" or "#", while leaving host:port/ alone.
const URL_RAW_PASSWORD =
  /(\w:\/\/(?!\[)[^\s/?#:@"'`<>]*:)(?!\d+[/?#])[^\s"'`<>@]+(?=@)/g;

// --- Authorization headers -------------------------------------------------

const AUTH_HEADER = new RegExp(
  raw`((?:authorization(?: header)?|${SECRET_NAME})${NAME_END}[:=,]>?[ \t]*` +
    raw`\\*${QUOTE}?[ \t]*(?:bearer|basic)[ \t]+)${NOT_REDACTED_YET}` +
    raw`[^\s"'\x60\\,;]*[^\s"'\x60\\,;.)\]}]`,
  'gi',
);

// The scheme on its own, without a header name. "Basic" and "bearer" are also
// ordinary words, so here the value has to look like a credential.
const BARE_AUTH = /(bearer|basic)([ \t]+)([\w.~+/-]*[\w~+/-]=*)/gi;

function looksLikeCredential(scheme, value) {
  if (scheme.toLowerCase() === 'basic') {
    const decoded = Buffer.from(value, 'base64').toString('latin1');
    return /^[^\x00-\x1f]*:[^\x00-\x1f]*$/.test(decoded);
  }
  return (
    value.length >= 20 ||
    (value.length >= 8 && /\d|[a-z][A-Z]/.test(value))
  );
}

// --- Assignments -----------------------------------------------------------

const ASSIGN = raw`(?::[ \t]*(?:string|str)[ \t]*=|:=|=>|={1,3}|:)[ \t]*`;

// One character of an unquoted value. Separators and quotes belong to the
// value unless they visibly end it, as in "a=1&b=2" or "a=1; b=2".
const VALUE_CHAR =
  raw`(?:[^\s"'\x60,;&\\]` +
  raw`|${QUOTE}(?=\w)` +
  raw`|[,;&](?!\s|$|["'\x60\\]|[\w.-]{1,40}(?: \w{1,40})?[=:])` +
  raw`|\\(?![nr"'\x60\\]))`;

// In "secret: password: hunter22" the value belongs to the inner name.
const INNER_NAME =
  raw`[\w.-]{0,40}${SECRET_NAME}\\*${QUOTE}?[ \t]*[:=]+[ \t]+\S`;

const ASSIGNMENT = new RegExp(
  raw`(${SECRET_NAME}${NAME_END}${ASSIGN})(?![=>])(?:` +
    // Quoted: up to the matching quote, or the end of the line without one.
    raw`([bfru]{0,2}(?<quote>\\*${QUOTE}))` +
    raw`(?:(?!\k<quote>)(?:\\.|[^\\\n])){8,}` +
    // Unquoted: trailing brackets and full stops belong to the text around it.
    raw`|(?!\\*${QUOTE})${NOT_REDACTED_YET}(?!${INNER_NAME})` +
    raw`${VALUE_CHAR}{8,}(?<![.)\]}>])` +
    raw`)`,
  'gi',
);

// --- Tokens recognised by their form ---------------------------------------

// Not in the middle of a word, though an escape such as \n or %3D may precede.
const START = raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=%[0-9A-Fa-f]{2}))`;

const TOKENS = new RegExp(
  [
    // GitHub
    raw`ghp_[\w-]*`,
    raw`ghs_\d+_eyJ[\w-]+(?:\.[\w-]+)*`,
    raw`gh[ousr]_[A-Za-z0-9]{16,}`,
    raw`github_pat_\w{10,}`,
    // GitLab
    raw`gl(?:pat|dt|rtr|rt|cbt|ptt|ft|imt|agent|oas|soat|ffct)-[\w-]{10,}(?:\.[0-9a-z]{2,12}){0,2}`,
    raw`GR1348941[\w-]{16,}`,
    // npm
    raw`npm_[A-Za-z0-9]{20,}`,
    // Slack
    raw`xoxd-[\w%+/=-]{8,}`,
    raw`(?:xoxe\.)?xox[a-z]-[\w%-]{8,}`,
    raw`xapp-\d-[\w-]{8,}`,
    raw`xwfp-[\w-]{8,}`,
    // Stripe
    raw`${START}[srp]k_(?:org_)?(?:live|test)_\w{8,}`,
    raw`[srp]k_(?:org_)?(?:live|test)_[A-Za-z0-9]{20,}`,
    raw`whsec_[A-Za-z0-9+/=]{16,}`,
    // OpenAI, Anthropic and others using the same style
    raw`sk-ant-[a-z]+\d{2}-[\w-]+`,
    raw`${START}sk-(?:ant|proj|svcacct|admin)-[\w-]{8,}`,
    raw`${START}sk-(?=[\w-]*(?:\d|[A-Za-z0-9]{16}))[\w-]{12,}`,
    // AWS access key ids
    raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}`,
    // Google API keys
    raw`AIza[\w-]{30,}`,
    // JSON Web Tokens, signed or encrypted
    raw`eyJ[\w-]{8,}\.[\w-]*\.[\w-]*(?:\.[\w-]+){0,2}`,
  ].join('|'),
  'g',
);

// The order matters: rules that use context run before the token forms, so a
// value is replaced whole rather than only the part that has a known form.
function redact(text) {
  return redactPrivateKeys(text)
    .replace(URL_PASSWORD, `$1${REDACTED}`)
    .replace(URL_RAW_PASSWORD, `$1${REDACTED}`)
    .replace(AUTH_HEADER, `$1${REDACTED}`)
    .replace(BARE_AUTH, (match, scheme, space, value) =>
      looksLikeCredential(scheme, value) ? scheme + space + REDACTED : match,
    )
    .replace(ASSIGNMENT, `$1$2${REDACTED}`)
    .replace(TOKENS, REDACTED);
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

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record, never removed
  const waiting = new Set(); // waiting records, oldest first
  const openTasks = new Map(); // task -> its waiting or taken record
  let paused = false;

  // Expiry is applied on access, so no timer is needed.
  function expireOld() {
    const time = now();
    for (const item of waiting) {
      if (time - item.addedAt >= EXPIRY_MS) close(item, 'expired');
    }
    return time;
  }

  function close(item, status) {
    item.status = status;
    waiting.delete(item);
    openTasks.delete(item.task);
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt must be a non-blank string');

      const time = expireOld();
      const open = openTasks.get(task);
      if (open) return refuse(`task already has a ${open.status} item`);

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        usedKeys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      openTasks.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      expireOld();
      return paused ? [] : [...waiting].map(snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker must be a non-blank string');
      expireOld();
      if (paused) return refuse('queue is paused');
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(item);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, input) {
      const time = expireOld();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item was never taken');
      if (item.worker !== worker) {
        return refuse('item was taken by another worker');
      }

      const { text, outcome, key } = input ?? {};
      if (key !== undefined && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      // A retry of an accepted report succeeds whatever else it contains.
      if (key !== undefined && item.usedKeys.has(key)) return { ok: true };

      if (text !== undefined && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text === undefined && outcome === undefined) {
        return refuse('report needs text or an outcome');
      }

      if (text !== undefined) {
        item.messages.push({ text: redact(text), at: time });
      }
      if (outcome !== undefined && item.status === 'taken') {
        close(item, outcome);
      }
      if (key !== undefined) item.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      expireOld();
      const item = items.get(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      close(item, 'cancelled');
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
      const item = items.get(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

Where the definition left room, I chose the following:

- **Ids:** These are random UUIDs, so an id left over from before a restart can't match a new item.
- **Returned items:** Callers get copies, so changing one doesn't affect the queue.
- **Repeated keys:** The worker check comes first, then the key check, then the check on the report's contents. A retry with a used key therefore succeeds even if its contents are invalid, but another worker can't use that key to get an `ok`.
- **Absent fields:** Only `undefined` counts as absent. `null` for `text`, `outcome` or `key` is refused.
- **Cut-off private keys:** Only what still looks like key material is redacted, so prose after a truncated key is normally kept. A single word alone on the next line may be redacted with it.
- **`Bearer` and `Basic` without a header name:** The value is redacted only if it looks like a credential, so "basic authentication" stays readable. After `Authorization:`, any value is redacted.
- **Over-redaction:** Where a value was ambiguous, I generally leaned towards redacting. For example, `password: incorrect` becomes `password: [REDACTED]`, because the rule covers any value of 8 or more characters.