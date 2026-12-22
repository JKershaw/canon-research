```javascript
const DAY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// An unterminated block is redacted to the end of the text.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

const AUTH_HEADER =
  /(authorization[\\"'`\]]{0,4}[ \t]*(?:=>|[:=,])[ \t]*[\\"'`]{0,3}(?:bearer|basic)[ \t]+)(?![$[{<])([^\s"'`,;<>\\]+)/gi;

// Without the header name, require something token-like so that prose survives.
const BARE_AUTH =
  /(\b(?:Bearer|Basic)[ \t]+)(?=[A-Za-z._~+/=-]*\d)([A-Za-z0-9._~+/=-]{16,})/g;

const URL_PASSWORD =
  /((?<=[a-z0-9+.-]):\/\/[^\s/?#:"'`<>]*:)[^\s/?#"'`<>]+(?=@)/gi;

const TOKEN_FORMS = [
  // GitHub
  /ghp_[\w-]*/g,
  /gh[ousr]_(?:\d+_eyJ[\w-]+(?:\.[\w-]+){2}|[A-Za-z0-9]{16,})/g,
  /github_pat_\w{20,}/g,
  // GitLab
  /(?:gl(?:pat|oas|dt|rt|cbt|ptt|ft|imt|agent|soat|ffct)-|GR1348941)[\w-]{20,}(?:\.[A-Za-z0-9]{2}\.[A-Za-z0-9]{9,})?/g,
  // npm
  /npm_[A-Za-z0-9]{30,}/g,
  // Slack
  /(?:xox[a-z]|xapp|xwfp)-[A-Za-z0-9%-]{10,}/g,
  // Stripe. The lookbehind skips words such as "task_test_...", but not "\nsk_...".
  /(?<!(?<!\\)[A-Za-z0-9])(?:(?:sk|rk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}|whsec_[A-Za-z0-9]{24,})/g,
  // OpenAI, Anthropic and similar
  /(?<!(?<!\\)[A-Za-z0-9])sk-[\w-]{16,}/g,
  // AWS access key ids
  /(?<![A-Z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // Google API keys
  /AIza[\w-]{35,}/g,
];

// Matches whole dot-separated runs, which keeps JWT detection linear.
const DOTTED_RUN = /[\w-]+(?:\.[\w-]*)*/g;

// Groups: name and operator, opening quote, quoted value, unquoted value.
const ASSIGNMENT =
  /((?:password|passwd|secret|token|(?:api|access|private|secret)[_. -]?key)(?:\\*["'`\]])*[ \t]*(?::=|=>|={1,3}|:(?!:))[ \t]*)(?:(\\*["'`])((?:(?!\2)(?:\\.|[^\\\r\n]))*)|((?:(?![&;,|][\w.-]{1,40}=)[^\s"'`])+))/gi;

const TRAILING_PUNCTUATION = ',;.)]}>';

/** Redacts an unquoted value, leaving any punctuation that follows it. */
function redactValue(value, minLength) {
  // Already redacted, possibly followed by the host part of a URL.
  if (value.startsWith(`${REDACTED}@`)) return value;
  if (
    value.startsWith(REDACTED) &&
    [...value.slice(REDACTED.length)].every((c) => TRAILING_PUNCTUATION.includes(c))
  ) {
    return value;
  }

  let end = value.length;
  while (end > 0 && TRAILING_PUNCTUATION.includes(value[end - 1])) end--;
  return end < minLength ? value : REDACTED + value.slice(end);
}

function redactJwts(run) {
  if (!run.includes('eyJ')) return run;

  const parts = run.split('.');
  const kept = [];
  for (let i = 0; i < parts.length; i++) {
    const start = parts[i].indexOf('eyJ');
    let extraParts = 0;
    if (start >= 0 && parts[i].length - start >= 10) {
      if (parts[i + 2] && parts[i + 3] && parts[i + 4]) {
        extraParts = 4; // encrypted token (JWE)
      } else if (parts[i + 1] && i + 2 < parts.length) {
        extraParts = 2; // signed or unsigned token
      }
    }
    if (extraParts) {
      kept.push(parts[i].slice(0, start) + REDACTED);
      i += extraParts;
    } else {
      kept.push(parts[i]);
    }
  }
  return kept.join('.');
}

function redact(text) {
  // Order matters: whole blocks and values go before the narrower patterns.
  let result = text
    .replace(PRIVATE_KEY, REDACTED)
    .replace(AUTH_HEADER, (_, prefix, value) => prefix + redactValue(value, 1))
    .replace(BARE_AUTH, (_, prefix, value) => prefix + redactValue(value, 1))
    .replace(URL_PASSWORD, `$1${REDACTED}`);

  for (const pattern of TOKEN_FORMS) {
    result = result.replace(pattern, REDACTED);
  }

  return result
    .replace(DOTTED_RUN, redactJwts)
    .replace(ASSIGNMENT, (match, prefix, quote, quoted, bare) => {
      if (quote === undefined) return prefix + redactValue(bare, 8);
      if (quoted.length < 8 || quoted === REDACTED) return match;
      return prefix + quote + REDACTED;
    });
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map(); // id -> record
  const waiting = new Set(); // waiting records, oldest first
  const latestByTask = new Map(); // task -> most recently added record
  let lastId = 0;
  let paused = false;

  // Expiry is applied lazily, whenever a record is looked at.
  function refresh(record) {
    if (record.status === 'waiting' && now() - record.addedAt >= DAY_MS) {
      record.status = 'expired';
      waiting.delete(record);
    }
    return record;
  }

  function find(id) {
    const record = items.get(id);
    return record ? refresh(record) : null;
  }

  // Callers get copies, so they cannot alter the queue's state.
  function snapshot({ id, task, prompt, status, worker, messages }) {
    return {
      id,
      task,
      prompt,
      status,
      worker,
      messages: messages.map((message) => ({ ...message })),
    };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is blank');

      const previous = latestByTask.get(task);
      if (previous && ['waiting', 'taken'].includes(refresh(previous).status)) {
        return refuse('task already has an active item');
      }

      const record = {
        id: String(++lastId),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        usedKeys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return { ok: true, id: record.id };
    },

    poll() {
      if (paused) return [];
      const result = [];
      for (const record of waiting) {
        if (refresh(record).status === 'waiting') result.push(snapshot(record));
      }
      return result;
    },

    take(id, worker) {
      if (paused) return refuse('queue is paused');
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);
      if (isBlank(worker)) return refuse('worker name is blank');

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(record);
      return { ok: true, item: snapshot(record) };
    },

    report(id, worker, details) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null || record.worker !== worker) {
        return refuse('item was not taken by this worker');
      }

      const { text, outcome, key } = details ?? {};
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      // A repeated key is a retry, so the rest of the report is ignored.
      if (key != null && record.usedKeys.has(key)) return { ok: true };

      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (text == null && outcome == null) return refuse('report is empty');

      if (text != null) record.messages.push({ text: redact(text), at: now() });
      if (outcome != null && record.status === 'taken') record.status = outcome;
      if (key != null) record.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
      waiting.delete(record);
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
      const record = find(id);
      return record ? snapshot(record) : null;
    },
  };
}
```

I haven't run or tested this code, and the redaction patterns are the part most worth testing.

Choices I made where the definition was open:

- **Expiry:** an item expires at exactly 24 hours.
- **Invalid input:** wrong types and unknown outcomes are refused. `null` report fields count as absent.
- **Repeated keys:** a retry from the item's own worker is accepted before its content is checked. Another worker using the same key is still refused.
- **Over-redaction:** I leaned towards hiding too much. A cut-off private key hides the rest of the message, and `token = process.env.TOKEN` is redacted because it fits the assignment rule.
- **Headerless credentials:** `Bearer` or `Basic` without an `Authorization` name is redacted only if the value has at least 16 characters, including a digit.
- **Limits of redaction:** matching on form can't catch every secret, such as a bare password mentioned in a sentence.