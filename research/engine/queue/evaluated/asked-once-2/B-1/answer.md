This module has not been run or tested, because I have no way to execute code in this session.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

// A token starts here: not in the middle of a word, though an escaped newline
// ("\n") or a URL escape ("%3D") just before it does not count as a word.
const EDGE = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt])|(?<=%[0-9A-Fa-f]{2}))`;
const edged = (source) => new RegExp(`${EDGE}(?:${source})`, 'g');

const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

const TOKEN_FORMS = [
  // GitHub. "ghp_" is redacted at any length and anywhere.
  /ghp_[A-Za-z0-9_]+/g,
  /ghs_[A-Za-z0-9]+_eyJ[\w-]+\.[\w-]+\.[\w-]+/g,
  /gh[ousr]_[A-Za-z0-9]{16,}/g,
  /github_pat_\w{20,}/g,
  // GitLab
  /(?:glpat|gldt|glrt|glrtr|glptt|glcbt|glft|glimt|glagent|gloas|glsoat|glffct)-[\w-]{16,}(?:\.[0-9a-z]{2}\.[0-9a-z]{7,})?/g,
  /GR1348941[\w-]{20,}/g,
  // JSON Web Tokens: encrypted (five parts), then signed or unsigned (three)
  edged(String.raw`eyJ[\w-]*\.[\w-]*\.[\w-]+\.[\w-]+\.[\w-]+`),
  edged(String.raw`eyJ[\w-]*\.[\w-]+\.[\w-]*`),
  // npm
  /npm_[A-Za-z0-9]{16,}/g,
  // Slack
  /(?:xoxe\.)?xox[a-z]-[A-Za-z0-9%-]{10,}/g,
  /xapp-\d-[A-Za-z0-9-]{10,}/g,
  /(?<=hooks\.slack\.com\/(?:services|workflows|triggers)\/)[\w/-]{20,}/g,
  // OpenAI and Anthropic
  edged(String.raw`sk-(?:(?:ant|proj|svcacct|admin)-[\w-]{16,}|[A-Za-z0-9]{16,})`),
  // Stripe
  edged(String.raw`(?:sk|rk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{16,}`),
  // AWS access key IDs
  edged(String.raw`(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])`),
  // Google
  /AIza[\w-]{30,}/g,
  /GOCSPX-[\w-]{20,}/g,
  edged(String.raw`ya29\.[\w-]{20,}`),
  edged(String.raw`1//0[\w-]{30,}`),
];

const BEARER = /(Bearer[ \t]+)([\w.~+/=|:%-]+)/gi;

const BASIC =
  /(authorization(?:\\*["'`])?\]?(?:[ \t]*(?:=>|[:=,])[ \t]*(?:\\*["'`])?|[ \t]+\\*["'`])basic[ \t]+)[\w+/=-]+/gi;

const URL_PASSWORD = /([A-Za-z0-9+.-]:\/\/[^\s/:?#"'<>`]*:)([^\s/"<>`]+)@/g;

// Matches a sensitive name and its operator. The value is read separately.
const ASSIGNMENT = new RegExp(
  String.raw`(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)` +
    // closing quote or bracket around the name
    String.raw`(?:\\*["'\x60])?\]?` +
    // type annotation, as in `password: str = ...`
    String.raw`(?:[ \t]*:[ \t]*(?:string|str)(?=[ \t]*=))?` +
    // "=>" counts only after a quoted name, so arrow functions are left alone
    String.raw`[ \t]*(?::=|(?<=["'\x60\]][ \t]*)=>|:(?![:=])|=(?![=>]))[ \t]*`,
  'gi',
);

const OPENING_QUOTE = /(?:[rbuf]{1,2}(?=["']))?(\\*["'`])/iy;
const BARE_VALUE = /(?:[^\s"'`]|["'`](?=[^\s"'`,;:)\]}>&]))*/y;
const ALREADY_REDACTED =
  /^(?:(?:bearer|basic)[ \t]+)?(?:\[REDACTED\]|\\[rnt])+$|^\[REDACTED\]@/i;

function findClosingQuote(text, from, quote) {
  for (let i = from; i < text.length && text[i] !== '\n'; i++) {
    if (text.startsWith(quote, i)) return i;
    if (quote.length === 1 && text[i] === '\\') i++;
  }
  return -1;
}

// Drops whatever follows the secret in an unquoted value: the next parameter,
// sentence punctuation, or a closing bracket that was opened outside it.
function trimBareValue(raw) {
  const cut = raw.search(/[&;,](?=[A-Za-z_][\w.-]*=)|\\[rn]/);
  const value = cut === -1 ? raw : raw.slice(0, cut);

  const excess = {};
  for (const [open, close] of ['()', '[]', '{}', '<>']) {
    excess[close] = value.split(close).length - value.split(open).length;
  }

  let end = value.length;
  while (end > 0) {
    const last = value[end - 1];
    if (',;.\\'.includes(last)) end--;
    else if (excess[last] > 0) {
      excess[last]--;
      end--;
    } else break;
  }
  return value.slice(0, end);
}

function valueSpan(text, start) {
  let from = start;
  OPENING_QUOTE.lastIndex = start;
  const opening = OPENING_QUOTE.exec(text);
  if (opening) {
    from = start + opening[0].length;
    const close = findClosingQuote(text, from, opening[1]);
    if (close !== -1) return [from, close];
  }
  BARE_VALUE.lastIndex = from;
  const [raw] = BARE_VALUE.exec(text);
  return [from, from + trimBareValue(raw).length];
}

function redactAssignments(text) {
  let result = '';
  let copied = 0;
  for (const match of text.matchAll(ASSIGNMENT)) {
    const start = match.index + match[0].length;
    if (start < copied) continue;
    const [from, to] = valueSpan(text, start);
    const value = text.slice(from, to);
    if (value.length < 8 || ALREADY_REDACTED.test(value)) continue;
    result += text.slice(copied, from) + MARK;
    copied = to;
  }
  return result + text.slice(copied);
}

function redact(text) {
  // Whole blocks and header values go first, so no part of one is left behind.
  let result = text
    .replace(PRIVATE_KEY, MARK)
    .replace(BEARER, (match, prefix, token) => {
      const secret = token.replace(/[.:]+$/, '');
      if (secret.length < 16) return match;
      return prefix + MARK + token.slice(secret.length);
    })
    .replace(BASIC, `$1${MARK}`);

  for (const form of TOKEN_FORMS) result = result.replace(form, MARK);

  result = result.replace(URL_PASSWORD, (match, prefix, password) =>
    // "host:8080?email=a@b" is a port and a query, not a password.
    /^\d{1,5}[?#,;'")\]}|]/.test(password) ? match : `${prefix}${MARK}@`,
  );

  return redactAssignments(result);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });

const isActive = (record) =>
  record.status === 'waiting' || record.status === 'taken';

const snapshot = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const records = new Map(); // id -> record, in the order added
  const latestByTask = new Map(); // task -> most recent record
  let count = 0;
  let paused = false;

  // Expiry is applied whenever a record is looked at; no timers are needed.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= EXPIRY_MS) {
      record.status = 'expired';
    }
    return record;
  }

  function find(id) {
    const record = records.get(id);
    return record ? refresh(record) : null;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (prompt.trim() === '') return refuse('prompt is blank');

      const previous = latestByTask.get(task);
      if (previous && isActive(refresh(previous))) {
        return refuse('task already has an active item');
      }

      const record = {
        id: `item-${++count}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        keys: new Set(),
      };
      records.set(record.id, record);
      latestByTask.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      if (paused) return [];
      return [...records.values()]
        .filter((record) => refresh(record).status === 'waiting')
        .map(snapshot);
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      if (typeof worker !== 'string' || worker.trim() === '') {
        return refuse('worker name is blank');
      }
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      return ok({ item: snapshot(record) });
    },

    report(id, worker, body) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item was not taken by this worker');
      }

      const { text, outcome, key } = body ?? {};
      const hasKey = key != null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      // A repeated key is a retry, so its contents are not even checked.
      if (hasKey && record.keys.has(key)) return ok();

      const hasText = text != null;
      const hasOutcome = outcome != null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('report is empty');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && record.status === 'taken') record.status = outcome;
      if (hasKey) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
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
      return record ? snapshot(record) : null;
    },
  };
}
```

**Choices I made where the definition was open**
- An empty `task` counts as a task like any other, so only one `""` item can be active at a time.
- `null` for `text`, `outcome` or `key` is treated the same as leaving it out.
- Expiry happens at exactly 24 hours, and an expired item stays expired even if the clock moves backwards.
- Stripe publishable keys (`pk_…`) are left alone because they are meant to be public.

**Limits of the redaction**
- It works by pattern matching, so it can miss secrets in unusual formats. Treat it as a safety net rather than a guarantee.
- The name-and-value rule is deliberately broad. For example, `token = getToken()` in a report will be redacted.
- Apart from `ghp_`, most token forms need a minimum length, so badly truncated tokens may get through.

The redaction patterns are the part I would test first, with both real-looking secrets and ordinary code or prose that should come through unchanged.