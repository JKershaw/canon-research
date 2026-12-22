```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);
const REDACTED = '[REDACTED]';

// Credentials recognisable by their own shape. The whole match is the secret.
// (?<![A-Za-z0-9]) stops prefixes matching inside ordinary words.
const TOKEN_PATTERNS = [
  // PEM private keys, running to the end of the text if END is missing
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/dg,
  // JSON Web Tokens: encrypted (five parts), then signed, unsigned or detached
  /(?<![A-Za-z0-9])eyJ[\w-]+\.[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+/dg,
  /(?<![A-Za-z0-9])eyJ[\w-]+\.(?:[\w-]+\.[\w-]*|\.[\w-]+)/dg,
  // AWS access key ids
  /(?<![A-Za-z0-9])(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Z0-9])/dg,
  // GitHub: ghp_ counts even when glued to a preceding word
  /ghp_[A-Za-z0-9]{10,}/dg,
  /(?<![A-Za-z0-9])(?:ghs_\d+_eyJ[\w-]+\.[\w-]+\.[\w-]+|gh[ousr]_[A-Za-z0-9]{10,}|github_pat_\w{20,})/dg,
  // GitLab
  /(?<![A-Za-z0-9])(?:glpat|gldt|glrt|glcbt|glptt|glft|glimt|glagent|glsoat|gloas)-[\w-]{16,}(?:\.[A-Za-z0-9]{2}\.[A-Za-z0-9]{7,})?/dg,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{16,}/dg,
  // Slack
  /(?<![A-Za-z0-9])(?:(?:xoxe\.)?xox[abcdeoprs]|xapp)-[A-Za-z0-9%-]{10,}/dg,
  // Stripe
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:(?:org_)?(?:live|test)_[A-Za-z0-9]{8,}|[A-Za-z0-9]{16,})/dg,
  // Google
  /(?<![A-Za-z0-9])(?:AIza[\w-]{30,}|GOCSPX-[\w-]{20,}|ya29\.[\w-]{20,})/dg,
  // OpenAI, Anthropic and other sk- keys
  /(?<![A-Za-z0-9])sk-[\w-]{16,}/dg,
];

// These match some context around the secret; only the "secret" group is removed.
const BEARER = /(?<![A-Za-z0-9])bearer[ \t]+(?<secret>[\w.~+/|:%=-]{16,})/dgi;
const BASIC = /authorization\\*["'`]?\]?[ \t]*[:=,][ \t]*\\*["'`]?basic[ \t]+(?<secret>[\w+/-]{4,}={0,2})/dgi;
const URL_PASSWORD = /(?<=[a-z0-9+.-]):\/\/[^\s\/?#@:"<>`]*:(?<secret>[^\s\/?#"<>`]+)@/dgi;

// name = value, or name: value. The value sits in a lookahead so that it is not
// consumed and can itself be read as the next name.
const ASSIGNMENT = new RegExp(
  [
    /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _-]?key)/,
    /(?:\\*["'`])?\]?[ \t]*(?::=|=>|:(?!:)|=(?![=>]))[ \t]*/,
    /(?=(?:\\+["'](?<escaped>[^\s\\"']+)|"(?<double>(?:\\.|[^"\\\r\n])*)"|'(?<single>(?:\\.|[^'\\\r\n])*)'|`(?<backtick>(?:\\.|[^`\\\r\n])*)`|["'`]?(?<bare>(?:(?![,;&](?:\s|$|["'}\]]|[\w.-]+=))[^\s"'`])+)))/,
  ]
    .map((part) => part.source)
    .join(''),
  'dgi',
);

/** Drops sentence punctuation and unmatched closing brackets from the end. */
function trimTail(value) {
  const openers = { ')': '(', ']': '[', '}': '{', '>': '<' };
  let end = value.length;
  while (end > 0) {
    const char = value[end - 1];
    if ('.,;:'.includes(char)) {
      end -= 1;
      continue;
    }
    if (!Object.hasOwn(openers, char)) break;
    const opener = value.indexOf(openers[char]);
    if (opener !== -1 && opener < end - 1) break;
    end -= 1;
  }
  return value.slice(0, end);
}

/** Finds every secret in the original text, so that rule order cannot matter. */
function findSecrets(text) {
  const spans = [];

  for (const pattern of TOKEN_PATTERNS) {
    for (const match of text.matchAll(pattern)) spans.push(match.indices[0]);
  }

  for (const pattern of [BASIC, URL_PASSWORD]) {
    for (const match of text.matchAll(pattern)) spans.push(match.indices.groups.secret);
  }

  for (const match of text.matchAll(BEARER)) {
    const value = trimTail(match.groups.secret);
    const [start] = match.indices.groups.secret;
    if (value.length >= 16) spans.push([start, start + value.length]);
  }

  for (const match of text.matchAll(ASSIGNMENT)) {
    const [kind, [start, end]] = Object.entries(match.indices.groups).find(([, span]) => span);
    let value = text.slice(start, end);
    if (kind === 'bare') value = trimTail(value);
    if (value.length >= 8) spans.push([start, start + value.length]);
  }

  return spans;
}

function redact(text) {
  const merged = [];
  for (const [start, end] of findSecrets(text).sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last && start < last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }

  let result = '';
  let copied = 0;
  for (const [start, end] of merged) {
    result += text.slice(copied, start) + REDACTED;
    copied = end;
  }
  return result + text.slice(copied);
}

const accept = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

/** A copy, so callers cannot change what the queue holds. */
const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now = Date.now } = {}) {
  const records = new Map(); // id -> record, in the order added
  const latestByTask = new Map(); // task -> id of its newest item
  let lastId = 0;
  let paused = false;

  // All reads go through here, so expiry is applied before anyone sees a status.
  function find(id) {
    const record = records.get(id);
    if (record?.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.status = 'expired';
    }
    return record;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (prompt.trim() === '') return refuse('prompt is blank');

      const previous = find(latestByTask.get(task));
      if (previous?.status === 'waiting' || previous?.status === 'taken') {
        return refuse('task is already queued');
      }

      const id = String(++lastId);
      records.set(id, {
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
      return accept({ id });
    },

    poll() {
      if (paused) return [];
      return [...records.keys()]
        .map(find)
        .filter((record) => record.status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      if (typeof worker !== 'string' || worker.trim() === '') return refuse('worker is blank');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      return accept({ item: snapshot(record) });
    },

    report(id, worker, body) {
      const { text, outcome, key } = body ?? {};
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item not taken by this worker');
      }
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      // A repeated key is a retry: acknowledge it without looking at the rest.
      if (key != null && record.keys.has(key)) return accept();

      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && !OUTCOMES.has(outcome)) return refuse('unknown outcome');
      if (text == null && outcome == null) return refuse('report is empty');

      if (text != null) record.messages.push({ text: redact(text), at: now() });
      // Only the first outcome finds the item still "taken".
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key != null) record.keys.add(key);
      return accept();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      record.status = 'cancelled';
      return accept();
    },

    pause() {
      paused = true;
      return accept();
    },

    resume() {
      paused = false;
      return accept();
    },

    get(id) {
      const record = find(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run or tested this code. It needs Node 16.9 or later.

Choices I made where the definition was open:

- **Returned items** are copies, and ids are sequential strings.
- **Redaction overlaps:** all rules run against the original text, and overlapping matches become a single `[REDACTED]`.
- **Minimum lengths:** prefixed keys need a plausible length, so a bare `sk-` or `npm_config` is left alone.
- **Assignments:** `API key: …` with a space counts. This errs towards redacting, so something like `token: undefined` is redacted too.
- **Unquoted values** end at whitespace, so an unquoted password containing spaces is only partly covered, or missed if its first part is under 8 characters.