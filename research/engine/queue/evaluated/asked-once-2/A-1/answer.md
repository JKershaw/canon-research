This is one self-contained ES module. I haven't run it or tested it.

```js
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = new Set(['done', 'failed']);

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const MARK = '[REDACTED]';
const MIN_ASSIGNED_LENGTH = 8;

// In the patterns below, \x60 is a backtick.

// A block with no END line is redacted to the end of the text: there is no
// reliable way to tell where the key material stops.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

// scheme://user:password@host. The second alternative allows an unescaped
// "/", "?" or "#" in the password, unless it looks like host:port/path.
const URL_PASSWORD =
  /(?<=[a-z0-9+.-])(:\/\/(?!\[)[^\s\/?#:"'\x60<>]*:)(?:[^\s\/?#"'\x60<>]+|(?!\d{1,5}[\/?#])[^\s@"'\x60<>]+)(?=@)/gi;

// The last character may not be sentence punctuation.
const BEARER =
  /(bearer(?:[ \t]+|%20)["'\x60]?)[^\s"'\x60<>,;\\()\[\]{}&]{15,}[^\s"'\x60<>,;\\()\[\]{}&.:?!]/gi;

const BASIC_HEADER =
  /(authorization[\\"'\x60\])]{0,4}[ \t]*(?:=>|[:=,])[ \t]*[\\"'\x60]{0,4}basic[ \t]+)(?!(?:auth|authentication|authorization|scheme|credentials?)\b)[^\s"'\x60,;\\<>()\[\]{}]*[^\s"'\x60,;\\<>()\[\]{}.]/gi;

// "Basic xyz" without the header name counts only if it decodes to user:pass.
const BASIC_BARE = /(basic[ \t]+)([a-z0-9+\/]{4,}={0,2})/gi;
const USER_PASS = /^[ -~\xa0-\xff]*:[ -~\xa0-\xff]*$/;

const SECRET_NAME =
  '(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)';

const ASSIGNMENT_HEAD =
  '(' +
  SECRET_NAME +
  // Closing quote, bracket or markdown emphasis after the name.
  String.raw`[\\"'\x60*\]]{0,4}` +
  // Type annotation, as in: password: string = "..."
  String.raw`(?:[ \t]*:[ \t]*&?str(?:ing)?(?=[ \t]*=))?` +
  String.raw`[ \t]*(?:=>|:=|:(?!:)|=)(?:\*{1,2}(?=[ \t]))?[ \t]*)`;

// Runs to the matching quote, or to the end of the line if it never closes.
const QUOTED_VALUE = String.raw`(\\*["'\x60])((?:(?!\2)(?:\\[^\r\n]|[^\\\r\n]))+)`;

// If the "value" is itself a secret's name ("bad token: password: abc"), leave
// it alone so that the inner assignment is the one that gets matched.
const NOT_ANOTHER_NAME =
  String.raw`(?![{(\[]*[\w.-]*` +
  SECRET_NAME +
  String.raw`\\*["'\x60]?[ \t]*[:=][ \t\\"'\x60])`;

// Punctuation belongs to an unquoted value only when the value carries on
// after it, so surrounding syntax such as ", user=bob" or "&page=2" survives.
const BARE_VALUE =
  NOT_ANOTHER_NAME +
  '((?:' +
  [
    String.raw`\([^()\s"'\x60]*\)`,
    String.raw`\[[^\[\]\s"'\x60]*\]`,
    String.raw`\{[^{}\s"'\x60]*\}`,
    String.raw`[^\s"'\x60,;&<>()\[\]{}\\]`,
    String.raw`[(\[{]`,
    String.raw`[)\]}>](?=[\w!@#$%^*+~/-])`,
    String.raw`[,;&](?![\s,;&"'\x60)\]}]|$|[\w.%\[\]-]+["'\x60]?[ \t]*[=:])`,
    String.raw`<(?!/?[a-z][^<>]{0,200}>)`,
    String.raw`(?<=[a-z0-9])["'\x60](?=[a-z0-9])`,
    String.raw`\\(?![nrt"'\x60\\])`,
  ].join('|') +
  ')+)';

const ASSIGNMENT = new RegExp(
  `${ASSIGNMENT_HEAD}(?:${QUOTED_VALUE}|${BARE_VALUE})`,
  'gi',
);

// Start of a token whose prefix also occurs inside ordinary words ("task-").
// Escapes such as a literal \n, %3D or a terminal colour code may precede it.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrtbf]|%[0-9A-Fa-f]{2}|\x1b\[[0-9;]{0,16}m))`;

const KNOWN_FORMS = new RegExp(
  [
    // GitHub
    String.raw`ghs_\d+_eyJ[\w-]+\.[\w-]+\.[\w-]+`,
    String.raw`ghp_[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*`,
    String.raw`gh[ousr]_[A-Za-z0-9]{16,}`,
    String.raw`github_pat_[A-Za-z0-9]{10,}[A-Za-z0-9_]*`,
    // JSON Web Tokens: five-part encrypted, three-part signed, then unsigned
    String.raw`(?:ey[JA]|ewo[gJ]|ew0K)[\w-]{8,}\.[\w-]*(?:(?:\.[\w-]+){3}|\.[\w-]+)`,
    String.raw`eyJ[\w-]{8,}\.ey[\w-]+\.`,
    // GitLab
    String.raw`gl(?:pat|dt|rtr|rt|cbt|ptt|ft|imt|agent|soat|oas|ffct|wt)-[\w-]{16,}(?:(?:\.[0-9a-z]{2})?\.[0-9a-z]{9}(?![A-Za-z0-9]))?`,
    String.raw`GR1348941[\w-]{16,}`,
    // npm
    String.raw`npm_[A-Za-z0-9]{20,}`,
    // Slack
    String.raw`xoxd-[A-Za-z0-9%+/=-]{10,}`,
    String.raw`(?:xoxe\.)?xox[abceoprs]-[A-Za-z0-9-]{10,}`,
    String.raw`xapp-\d-[A-Za-z0-9-]{10,}`,
    // Anthropic and OpenAI
    String.raw`sk-ant-[a-z]+\d+-[\w-]+`,
    START + String.raw`sk-(?:ant|proj|svcacct|service|admin|None)-[\w-]{10,}`,
    START + String.raw`sk-[\w-]*T3BlbkFJ[\w-]+`,
    START + String.raw`sk-[A-Za-z0-9]{20,}`,
    // Stripe
    START + String.raw`[srp]k_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}`,
    String.raw`whsec_[A-Za-z0-9+/]{16,}={0,2}`,
    // AWS
    START + String.raw`(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16,}`,
    START + String.raw`ABSK[A-Za-z0-9+/]{100,}={0,2}`,
    String.raw`bedrock-api-key-[A-Za-z0-9+/]{20,}={0,2}`,
    // Google
    String.raw`AIza[\w-]{30,}`,
    String.raw`ya29\.(?:[a-z]\.)?[\w-]{16,}`,
    String.raw`GOCSPX-[\w-]{20,}`,
    START + String.raw`1//0[\w-]{20,}`,
    START + String.raw`AQ\.Ab[\w-]{20,}`,
  ].join('|'),
  'g',
);

function redactAssignment(match, head, quote, quoted, bare) {
  if (quoted !== undefined) {
    return quoted.length < MIN_ASSIGNED_LENGTH ? match : head + quote + MARK;
  }
  // A full stop or colon after an unquoted value is the sentence's, not its own.
  const tail = /[.:]+$/.exec(bare)?.[0] ?? '';
  const length = bare.length - tail.length;
  return length < MIN_ASSIGNED_LENGTH ? match : head + MARK + tail;
}

function redactBareBasic(match, head, value) {
  const decoded = Buffer.from(value, 'base64').toString('latin1');
  return USER_PASS.test(decoded) ? head + MARK : match;
}

// Order matters. Private keys go first, because the assignment rule could
// otherwise remove just the BEGIN line and leave the body. Known forms go last,
// so they cannot split a longer secret that a contextual rule would remove.
function redact(text) {
  return text
    .replace(PRIVATE_KEY, MARK)
    .replace(URL_PASSWORD, `$1${MARK}`)
    .replace(BEARER, `$1${MARK}`)
    .replace(BASIC_HEADER, `$1${MARK}`)
    .replace(BASIC_BARE, redactBareBasic)
    .replace(ASSIGNMENT, redactAssignment)
    .replace(KNOWN_FORMS, MARK);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === '';

// Callers get copies, so they cannot change the queue's own records.
function snapshot({ id, task, prompt, status, worker, messages }) {
  return {
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now = Date.now } = {}) {
  const items = new Map(); // id -> record, every item ever added
  const waiting = new Set(); // waiting records, oldest first
  const activeByTask = new Map(); // task -> its waiting or taken record
  let paused = false;

  // Reads the clock and expires whatever is due. Every method that looks at
  // items calls this first, so no caller sees an overdue item as waiting.
  function tick() {
    const time = now();
    for (const record of waiting) {
      if (time - record.addedAt >= EXPIRY_MS) close(record, 'expired');
    }
    return time;
  }

  // Moves a waiting or taken record to a final status and frees its task.
  function close(record, status) {
    record.status = status;
    waiting.delete(record);
    activeByTask.delete(record.task);
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = tick();
      if (activeByTask.has(task)) {
        return refuse('task already has an active item');
      }

      const record = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        acceptedKeys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      activeByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      tick();
      return paused ? [] : Array.from(waiting, snapshot);
    },

    take(id, worker) {
      if (typeof worker !== 'string' || isBlank(worker)) {
        return refuse('worker name is required');
      }
      tick();
      if (paused) return refuse('queue is paused');
      const record = items.get(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, input) {
      const { text, outcome, key } = input ?? {};
      const time = tick();
      const record = items.get(id);
      if (!record) return refuse('item not found');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) {
        return refuse('item was taken by another worker');
      }

      // Checked before the contents, since a retry may differ or be empty.
      if (record.acceptedKeys.has(key)) return { ok: true };

      if (key !== undefined && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      if (text !== undefined && typeof text !== 'string') {
        return refuse('text must be a string');
      }
      if (outcome !== undefined && !OUTCOMES.has(outcome)) {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text === undefined && outcome === undefined) {
        return refuse('report needs text or an outcome');
      }

      if (text !== undefined) {
        record.messages.push({ text: redact(text), at: time });
      }
      // Only the first outcome counts; by then the task may belong to a new item.
      if (outcome !== undefined && record.status === 'taken') {
        close(record, outcome);
      }
      if (key !== undefined) record.acceptedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      tick();
      const record = items.get(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      close(record, 'cancelled');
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
      tick();
      const record = items.get(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

Where the definition left room, I chose the following:

- **Empty task:** it counts as a task like any other, so only one item with task `""` can be active at a time.
- **Repeated keys:** the worker check comes first, so a different worker reusing an accepted key is still refused.
- **Invalid fields:** a wrong type, including `null`, is refused rather than treated as absent.
- **Cut-off private keys:** if the `END` line is missing, everything from `BEGIN` to the end of the text is redacted. This can remove ordinary text after the key, but it won't leak part of the key.
- **Assigned values:** the rule applies to any value of 8 or more characters, so harmless text like `token: undefined` is redacted too. A full stop or colon after an unquoted value is kept and doesn't count towards the 8.
- **Stripe publishable keys:** `pk_` keys are redacted along with the secret ones.
- **AWS secret access keys:** these have no recognisable form, so they are only caught when assigned to a name such as `aws_secret_access_key`.
- **Memory:** finished items are kept for as long as the queue exists so that `get` can still return them.