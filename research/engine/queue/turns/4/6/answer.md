This module makes these choices where the definition was open:

- **Polling:** `poll()` returns the waiting, unexpired items, oldest first.
- **Pausing:** while paused, `poll()` returns `[]` and `take` is refused. `add`, `report` and `cancel` still work, so workers can finish what they already hold.
- **Reporting:** only the worker holding an item can report on it, including retries.
- **Redaction:** only report text is redacted. Prompts are stored as given, so workers receive exactly what was asked.
- **Copies:** returned items are copies, so a caller can't change the queue by editing one.

```js
const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MASK = '[REDACTED]';

// Not preceded by a letter or digit, unless that is the tail of an escaped \n, \r or \t.
const START = String.raw`(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))`;
const startsWord = (source) => new RegExp(START + source, 'g');

// Private key blocks. With no end line, everything to the end of the text goes.
const PEM = /-{4,5} ?BEGIN [^\r\n-]{0,80}?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [^\r\n-]{0,80}?(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}|$)/g;
const PUTTY = /PuTTY-User-Key-File-\d[\s\S]*?(?:Private-(?:MAC|Hash):[ \t]*[0-9a-fA-F]+|$)/g;

// ghp_ and github_pat_ match anywhere. The other prefixes occur inside words
// ("laughs_"), so they need a word start or a long unbroken body.
const GITHUB = new RegExp(
  '(?:ghp_|github_pat_|' +
    `${START}gh[ousr]_|gh[ousr]_(?=[A-Za-z0-9]{30}))` +
    '([A-Za-z0-9_-]+)' +
    String.raw`((?:\.(?!gh[pousr]_|github_pat_)[A-Za-z0-9_-]+)*)`,
  'g',
);

const KEY_PATTERNS = [
  // JSON Web Tokens (signed or encrypted)
  startsWord(String.raw`eyJ[A-Za-z0-9_-]{4,}(?:\.[A-Za-z0-9_-]*){2,4}`),
  // GitLab
  startsWord(String.raw`(?:glpat|gloas|gldt|glrtr?|glcbt|glptt|glft|glimt|glagent|glsoat|glffct)-[A-Za-z0-9_-]{20,}(?:\.[a-z0-9]{2}\.[a-z0-9]{7,})?`),
  startsWord('GR1348941[A-Za-z0-9_-]{20,}'),
  // npm
  startsWord('npm_[A-Za-z0-9]{30,}'),
  // Slack
  startsWord(String.raw`(?:xoxe\.)?xox[abeoprs]-[A-Za-z0-9-]{10,}`),
  startsWord('xapp-[0-9]-[A-Za-z0-9-]{10,}'),
  // Stripe secret, restricted and webhook keys (not pk_)
  startsWord('(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}'),
  startsWord('whsec_[A-Za-z0-9]{24,}'),
  // AWS access key ids
  /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // Google
  startsWord('AIza[A-Za-z0-9_-]{30,}'),
  startsWord('GOCSPX-[A-Za-z0-9_-]{20,}'),
  startsWord(String.raw`ya29\.[A-Za-z0-9_-]{20,}`),
];

// OpenAI and Anthropic. A digit or capital is required so long slugs survive.
const SK_KEY = startsWord('sk-[A-Za-z0-9_-]{20,}');

const SLACK_WEBHOOK = /(hooks\.slack\.com\/(?:services|workflows|triggers)\/)[A-Za-z0-9_/-]{20,}/g;
const BASIC = /(Authorization(?:\\?["'])?[ \t]*:[ \t]*(?:\\?["'])?Basic[ \t]+)[A-Za-z0-9+/_-]+={0,2}/gi;
const BEARER = /(\bBearer[ \t]+)[A-Za-z0-9._~+/=-]{15,}[A-Za-z0-9_~+/=-]/gi;
const URL_PASSWORD = /(:\/\/[^\s/?#:@"']*:)[^\s/?#"']+(?=@)/g;

// Matching only the end of the setting's name allows any prefix.
const ASSIGNMENT = /((?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)(?:\\?["'`])?\]?[ \t]*(?:=>|:=|===?|!==?|[:=])[ \t]*(?:\\?["'`])?)([^\s"'`,;()]{8,})/gi;

function redact(input) {
  let text = input.replace(PEM, MASK).replace(PUTTY, MASK);

  // Dotted parts belong to the token only when a JWT is embedded in it.
  text = text.replace(GITHUB, (_, body, tail) =>
    body.includes('eyJ') ? MASK : MASK + tail);

  for (const pattern of KEY_PATTERNS) text = text.replace(pattern, MASK);

  return text
    .replace(SK_KEY, (key) => (/[A-Z0-9]/.test(key) ? MASK : key))
    .replace(SLACK_WEBHOOK, `$1${MASK}`)
    .replace(BASIC, `$1${MASK}`)
    .replace(BEARER, `$1${MASK}`)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(ASSIGNMENT, (match, lead, value, offset, whole) => {
      // Keep the backslash of an escaped closing quote, as in JSON inside a string.
      const next = whole[offset + match.length];
      const escaped = value.endsWith('\\') && (next === '"' || next === "'");
      const secret = escaped ? value.slice(0, -1) : value;
      if (secret.length < 8) return match;
      return lead + MASK + (escaped ? '\\' : '');
    });
}

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map();      // id -> record, in order of addition
  const waiting = new Set();    // records that may still be taken or expire
  const activeTasks = new Map(); // task -> record that is waiting or taken
  let nextId = 1;
  let paused = false;

  function close(record, status) {
    record.status = status;
    waiting.delete(record);
    activeTasks.delete(record.task);
  }

  function expireIfDue(record, time) {
    if (record.status === 'waiting' && time - record.addedAt >= EXPIRY_MS) {
      close(record, 'expired');
    }
  }

  function find(id) {
    const record = items.get(id);
    if (record) expireIfDue(record, now());
    return record;
  }

  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add({ task, prompt } = {}) {
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const current = activeTasks.get(task);
      if (current) expireIfDue(current, time);
      if (activeTasks.has(task)) return refuse('task already queued');

      const record = {
        id: `item-${nextId++}`,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        keys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      activeTasks.set(task, record);
      return ok({ id: record.id });
    },

    poll() {
      const time = now();
      for (const record of waiting) expireIfDue(record, time);
      return paused ? [] : Array.from(waiting, view);
    },

    take(id, worker) {
      if (isBlank(worker)) return refuse('worker name is empty');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (paused) return refuse('queue is paused');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return ok({ item: view(record) });
    },

    report(id, worker, { text, outcome, key } = {}) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item not taken by this worker');
      }

      const hasKey = key !== undefined && key !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasKey && record.keys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('empty report');

      // Build the message first, so a failure leaves the item unchanged.
      if (hasText) record.messages.push({ text: redact(text), at: now() });
      if (hasOutcome && record.status === 'taken') close(record, outcome);
      if (hasKey) record.keys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      close(record, 'cancelled');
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

I haven't run this, as I have no way to execute code here. Before relying on it daily, test the redaction against sample credentials and some ordinary report text.

Keep these limits in mind:

- **Redaction is pattern matching.** It will miss unfamiliar key formats and secrets mentioned in plain prose.
- **It can over-redact.** Following your assignment rule, `password = os.getenv(...)` loses `os.getenv`.
- **A silent worker blocks its task.** A taken item never returns to the queue, so that task name stays unavailable until the worker reports an outcome.
- **Worker names are not authenticated.** Any caller who passes the holder's name can report as that worker.
- **Memory only grows.** Items are never removed and reports have no size limit.