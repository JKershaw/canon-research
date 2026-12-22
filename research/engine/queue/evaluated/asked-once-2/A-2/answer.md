```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';
const MIN_ASSIGNED_LENGTH = 8;

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule runs against the original text and yields [start, end) spans.
// Overlapping spans are merged before replacing, so rule order is irrelevant
// and one rule can never hide part of a secret from another.
// ---------------------------------------------------------------------------

// Token prefixes such as "sk-" also occur inside ordinary words ("task-"), so
// they must not follow a letter or digit, unless that character is the tail of
// an escaped newline or tab, a percent-escape or a terminal colour code.
const TOKEN_START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]|%[0-9A-Fa-f]{2}|\x1b\[[0-9;]{0,16}m))`;

const TOKEN_FORMS = [
  // GitHub (ghp_ and github_pat_ have their own rules below)
  String.raw`gh[ousr]_\w{16,}(?:[\w-]*\.[\w-]+\.[\w-]+)?`,
  // GitLab
  String.raw`gl(?:pat|dt|rtr|rt|cbt|ptt|ft|soat|imt|agent|oas|ffct|wt)-[\w-]{16,}(?:(?:\.[0-9a-z]{2})?\.[0-9a-z]{9}\b)?`,
  String.raw`GR1348941[\w-]{16,}`,
  // npm
  String.raw`npm_[A-Za-z0-9]{20,}`,
  // Slack
  String.raw`(?:xoxe\.)?xox[a-z]-(?:[\w-]|%[0-9A-Fa-f]{2}){10,}`,
  String.raw`xapp-\d-[\w-]{10,}`,
  // OpenAI and Anthropic
  String.raw`sk-(?:(?:ant|proj|svcacct|admin|None)-[\w-]{16,}|[A-Za-z0-9]{20,})`,
  // Stripe
  String.raw`[srp]k_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}`,
  String.raw`whsec_[A-Za-z0-9+/]{16,}={0,2}`,
  // AWS
  String.raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}`,
  String.raw`ABSK[A-Za-z0-9+/]{40,}={0,2}`,
  // Google
  String.raw`AIza[\w-]{30,}`,
  String.raw`ya29\.(?:[\w-]+\.)*[\w-]{20,}`,
  String.raw`GOCSPX-[\w-]{20,}`,
  String.raw`1//0[\w-]{30,}`,
  String.raw`AQ\.[\w-]{30,}`,
];

// If a pattern has a capture group, only the group is secret. Otherwise the
// whole match is.
const RULES = [
  // Private key blocks. Without an END marker there is no telling where the
  // key stops, so everything after BEGIN goes.
  {
    pattern:
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/dg,
  },

  // JSON Web Tokens: signed (three parts) or encrypted (five parts). The
  // prefixes are base64url for '{"', '{ "', '{\n ' and '{\r\n'.
  {
    pattern:
      /(?:eyJ|eyAi|ewog|ew0K)[\w-]{10,}\.(?:[\w-]+\.[\w-]*(?:\.[\w-]+\.[\w-]+)?|\.[\w-]+\.[\w-]+\.[\w-]+)/dg,
  },

  // Any length, and even when glued to preceding text.
  { pattern: /ghp_\w+/dg },
  { pattern: /github_pat_\w{16,}/dg },

  { pattern: new RegExp(`${TOKEN_START}(?:${TOKEN_FORMS.join('|')})`, 'dg') },

  // Bearer tokens. A trailing full stop or colon belongs to the sentence.
  {
    pattern:
      /Bearer(?:[ \t]+|%20)\\*["'`<]?([\w.~+/=|:%-]{15,}[\w~+/=|%-])/dgi,
  },

  // Basic credentials in an Authorization header, whatever their length.
  {
    pattern:
      /authorization[\\"'`\]]*[ \t]*(?:=>|[:=,])[ \t]*[\\"'`]*Basic(?:[ \t]+|%20)([\w+/=:.~-]*[\w+/=~-])/dgi,
  },
  // The same value quoted without its header name, only if it really decodes
  // to user:password, so that "Basic authentication" survives.
  {
    pattern: /Basic(?:[ \t]+|%20)([\w+/-]{4,}={0,2})/dgi,
    accept: decodesToUserAndPassword,
  },

  // scheme://user:password@host, where the password may contain "@".
  {
    pattern:
      /(?<=[a-z0-9+.-]):\/\/[^\s:/?#"'`<>]*:([^\s/?#"'`<>]+)@/dgi,
  },
  // The same with an unencoded "/", "?" or "#" in the password, taking care
  // not to mistake host:port/path@something for a password.
  {
    pattern:
      /(?<=[a-z0-9+.-]):\/\/[^\s:@/?#"'`<>]*:(?!\d+[/?#]|[$[{:])([^\s@"'`<>]+)@/dgi,
  },
];

function decodesToUserAndPassword(value) {
  const decoded = Buffer.from(value, 'base64').toString('latin1');
  return decoded.includes(':') && /^[\x20-\x7e]+$/.test(decoded);
}

// Everything up to the start of an assigned value: the end of the name, an
// optional closing quote, the separator and any spacing. It also allows a type
// annotation before a quoted value (`token: string = "..."`) and Markdown bold
// (`**Password:** ...`). The lookbehind leaves `scheme://token:password@host`
// to the URL rules, which keep the host.
const ASSIGNMENT = new RegExp(
  [
    String.raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[ ._-]?key)`,
    '(?:\\\\*["\'`]\\]?|\\*\\*)?[ \\t]*',
    '(?::[ \\t]*[^\\s"\'`=:,;]{1,60}[ \\t]+=(?=[ \\t]*["\'`])|={1,3}>?|:(?!\\/\\/)=?)',
    String.raw`(?<!:\/\/[^\s:@\/?#]*:)`,
    String.raw`(?:\*\*(?=[ \t]))?[ \t]*`,
  ].join(''),
  'gi',
);

// Opening quote of a value, possibly escaped, possibly with a string prefix
// such as Python's b"".
const OPENING_QUOTE = /(?:[bruf]{1,2})?(\\*)(["'`])/iy;

// An unquoted value runs to whitespace. Punctuation counts as part of it
// unless it looks like the surrounding text carrying on: the next parameter, a
// closing bracket or quote, a tag, or the end of a sentence.
const BARE_VALUE = new RegExp(
  '(?:' +
    [
      '\\[[^\\]\\s"\'`]*\\]',
      '\\{[^}\\s"\'`]*\\}',
      '\\([^)\\s"\'`]*\\)',
      '[^\\s"\'`&,;.)\\]}<\\\\]',
      '&(?!\\s|$|[\\w.%[\\]-]*=)',
      '[,;](?!\\s|$|["\'`]|[\\w.-]+(?: [\\w.-]+){0,2}[:=])',
      '\\.(?!\\s|$|["\'`)\\]}])',
      '[)\\]}"\'`](?=[a-z0-9])',
      '<(?![/!a-z])',
      '\\\\(?!\\\\*["\'`])',
    ].join('|') +
    ')*',
  'iy',
);

function assignedValueSpan(text, from) {
  OPENING_QUOTE.lastIndex = from;
  const opening = OPENING_QUOTE.exec(text);
  if (!opening) {
    BARE_VALUE.lastIndex = from;
    return [from, from + BARE_VALUE.exec(text)[0].length];
  }

  const start = from + opening[0].length;
  const depth = opening[1].length;
  const quote = opening[2];
  let escapes = 0;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === '\\') {
      escapes++;
      continue;
    }
    // A quote escaped more deeply than the opening one is part of the value.
    if (char === quote && escapes % (2 * (depth + 1)) <= depth) {
      return [start, i - Math.min(escapes, depth)];
    }
    if (char === '\n' || char === '\r') return [start, i];
    escapes = 0;
  }
  return [start, text.length];
}

function findSecrets(text) {
  const spans = [];

  for (const { pattern, accept } of RULES) {
    for (const match of text.matchAll(pattern)) {
      const span = match.indices[1] ?? match.indices[0];
      if (!accept || accept(text.slice(...span))) spans.push(span);
    }
  }

  ASSIGNMENT.lastIndex = 0;
  while (ASSIGNMENT.exec(text)) {
    const [start, end] = assignedValueSpan(text, ASSIGNMENT.lastIndex);
    // A value that is too short is searched again, since it may itself be the
    // name in another assignment.
    if (end - start >= MIN_ASSIGNED_LENGTH) {
      spans.push([start, end]);
      ASSIGNMENT.lastIndex = end;
    }
  }

  return spans.sort((a, b) => a[0] - b[0]);
}

function redact(text) {
  let result = '';
  let position = 0;
  let current = null;

  const flush = () => {
    if (!current) return;
    result += text.slice(position, current[0]) + REDACTED;
    position = current[1];
  };

  for (const [start, end] of findSecrets(text)) {
    if (current && start <= current[1]) {
      current[1] = Math.max(current[1], end);
    } else {
      flush();
      current = [start, end];
    }
  }
  flush();

  return result + text.slice(position);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// Callers get copies, so they cannot alter the queue's own records.
const snapshot = (item) => ({
  id: item.id,
  task: item.task,
  prompt: item.prompt,
  status: item.status,
  worker: item.worker,
  messages: item.messages.map((message) => ({ ...message })),
});

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> item
  const waiting = new Set(); // waiting items, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken item
  let paused = false;

  // Moves an item to a status in which it no longer occupies its task.
  function close(item, status) {
    item.status = status;
    waiting.delete(item);
    activeByTask.delete(item.task);
  }

  // Expiry is applied whenever an item is looked at, so no timer is needed.
  function expireIfDue(item, time) {
    if (item.status === 'waiting' && time - item.addedAt >= EXPIRY_MS) {
      close(item, 'expired');
    }
  }

  function find(id) {
    const item = items.get(id);
    if (item) expireIfDue(item, now());
    return item;
  }

  return {
    add(request) {
      const { task, prompt } = request ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const active = activeByTask.get(task);
      if (active) {
        expireIfDue(active, time);
        if (activeByTask.has(task)) {
          return refuse(`task already has a ${active.status} item`);
        }
      }

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        acceptedKeys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      activeByTask.set(task, item);
      return { ok: true, id: item.id };
    },

    poll() {
      if (paused) return [];
      const time = now();
      for (const item of waiting) expireIfDue(item, time);
      return Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is blank');
      if (paused) return refuse('queue is paused');
      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(item);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, details) {
      const item = find(id);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== worker) return refuse('item was taken by another worker');

      // null is treated as absent, as JSON clients often send it that way.
      const { text, outcome, key } = details ?? {};
      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      const hasKey = key !== undefined && key !== null;

      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      // Checked before the contents, which do not matter on a repeat.
      if (hasKey && item.acceptedKeys.has(key)) return { ok: true };

      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (!hasText && !hasOutcome) return refuse('report needs text or an outcome');

      if (hasText) item.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && item.status === 'taken') close(item, outcome);
      if (hasKey) item.acceptedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = find(id);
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
      const item = find(id);
      return item ? snapshot(item) : null;
    },
  };
}
```

I haven't run this. I'd test the redaction patterns first, since they are the most intricate part.

Where the definition left room, I chose the following:

- **Returned items are copies.** Changing one doesn't affect the queue. IDs are random UUIDs, so an ID left over from before a restart can't match a new item.
- **Repeated keys still need the right worker.** Another worker reusing an accepted key is refused, not told `ok`.
- **`null` counts as absent** for `text`, `outcome` and `key`. Other wrong types are refused.
- **A private key with no END marker redacts everything after its BEGIN line.** There is no reliable way to tell where the key stops, so any prose after it is lost too.
- **Unquoted assigned values lean towards redacting too much.** They end at whitespace, or at punctuation that clearly starts something else, such as `&next=` or a sentence's full stop. This means ordinary text like `token: implementing` is also redacted, as the 8-character rule requires.
- **Stripe publishable keys (`pk_`) are redacted** along with the secret ones, because the rule says Stripe keys without exception.
- **Nothing is ever removed from memory.** Finished items stay available through `get`, so a long-running process will need some way to clear old ones.