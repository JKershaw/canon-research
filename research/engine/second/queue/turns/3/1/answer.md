```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

const REDACTED = '[REDACTED]';

// Runs to the END line, or to the end of the text if the block was cut off.
const PRIVATE_KEY =
  /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/g;

// The first alternative is a normal password, up to the last "@" of the
// authority. The second catches passwords with an unescaped "/", "?" or "#",
// without mistaking "host:8080/@path" for a password.
const URL_PASSWORD =
  /(:\/\/[^\s\/?#:@\[\]"'`<>]*:)(?:(?:[^\s\/?#"'`<>]|["'`](?=[A-Za-z0-9]))+|(?!\d{1,5}[\/?#])[^\s"'`<>]{1,256}?)(?=@)/g;

// These match everything up to the start of a value; readValue finds its end.
const BASIC_LEAD =
  /Authorization\\?["'`]?[ \t]*:[ \t]*\\?["'`]?[ \t]*Basic[ \t]+/gi;
const BEARER_LEAD =
  /(?<![A-Za-z0-9])Bearer(?:\\?["'`]?[ \t]*[:=][ \t]*|[ \t]+)/gi;
// The final lookahead skips a URL user name such as "token" in
// "https://token:[REDACTED]@host", so the host stays readable.
const ASSIGNMENT_LEAD =
  /(?:password|passwd|secret|token|(?:api|access|private|secret)[ _.-]?key)\\?["'`]?[ \t]*(?::=|=>|[:=])[ \t]*(?!\[REDACTED\]@)/gi;

const JWT = /eyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g;

const SERVICE_TOKEN = new RegExp(
  'ghp_\\w+|(?<![A-Za-z0-9])(?:' +
    [
      'gh[ousr]_\\w+',
      'github_pat_\\w+',
      'glpat-[\\w-]{10,}',
      'npm_[A-Za-z0-9]{20,}',
      'xox[a-z]-[\\w-]{10,}',
      'sk-[\\w-]{16,}',
      '[sr]k_(?:live|test)_\\w{10,}',
      'AIza[\\w-]{30,}',
      '(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])',
    ].join('|') +
    ')',
  'g',
);

const OPENING_QUOTE = /\\?["'`]/y;

// An unquoted value runs to whitespace or a closing quote. A comma, semicolon
// or ampersand ends it only when it separates it from something else, such as
// the next "name=value" pair; otherwise it is taken as part of the secret.
const BARE_VALUE =
  /(?:[^\s"'`,;&]+|["'`](?=[A-Za-z0-9])|[,;&](?!\s|$|\\?["']?[\w.-]{1,64}\\?["']?[ \t]*[=:]))+/y;

const BRACKETS = { ')': '(', ']': '[', '}': '{', '>': '<' };

function matchAt(regex, text, index) {
  regex.lastIndex = index;
  const match = regex.exec(text);
  return match ? match[0] : '';
}

/** Finds the bounds of the value starting at `index`, without its quotes. */
function readValue(text, index) {
  const quote = matchAt(OPENING_QUOTE, text, index);
  const start = index + quote.length;

  if (quote) {
    for (let i = start; i < text.length && text[i] !== '\n'; i++) {
      if (text.startsWith(quote, i)) return { start, end: i };
      if (text[i] === '\\') i++;
    }
    // No closing quote on this line: read it as an unquoted value.
  }

  const value = matchAt(BARE_VALUE, text, start);
  const unopened = Object.keys(BRACKETS).filter(
    (closer) => !value.includes(BRACKETS[closer]),
  );
  // Punctuation at the end belongs to the surrounding text.
  const trailing = '.,;:\\' + unopened.join('');
  let end = start + value.length;
  while (end > start && trailing.includes(text[end - 1])) end--;
  return { start, end };
}

/** Replaces each value of at least `minLength` characters following `lead`. */
function redactValues(text, lead, minLength) {
  let out = '';
  let copied = 0;
  lead.lastIndex = 0;
  while (lead.exec(text)) {
    const { start, end } = readValue(text, lead.lastIndex);
    // When too short, scanning resumes at the value, which may itself
    // introduce a secret.
    if (end - start < minLength) continue;
    out += text.slice(copied, start) + REDACTED;
    copied = end;
    lead.lastIndex = end;
  }
  return out + text.slice(copied);
}

function redact(text) {
  // Patterns that rely on context run before the bare token formats, so a
  // token inside a longer secret cannot cause the rest of it to be missed.
  let result = text.replace(PRIVATE_KEY, () => REDACTED);
  result = result.replace(URL_PASSWORD, (_, lead) => lead + REDACTED);
  result = redactValues(result, BASIC_LEAD, 1);
  result = redactValues(result, BEARER_LEAD, 16);
  result = redactValues(result, ASSIGNMENT_LEAD, 8);
  result = result.replace(JWT, () => REDACTED);
  return result.replace(SERVICE_TOKEN, () => REDACTED);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === '';
const isOptionalString = (value) => value === null || typeof value === 'string';

/** Copies a record so callers cannot change the queue's own state. */
function toItem({ id, task, prompt, status, worker, messages }) {
  return {
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map((message) => ({ ...message })),
  };
}

export function createQueue({ now }) {
  const records = new Map(); // id -> record, every item ever added
  const waiting = new Map(); // id -> record, oldest first
  const activeTasks = new Set(); // tasks with a waiting or taken item
  let paused = false;

  function close(record, status) {
    record.status = status;
    waiting.delete(record.id);
    activeTasks.delete(record.task);
  }

  // Called first by every method that reads or depends on item status.
  function expireOld(time) {
    for (const record of waiting.values()) {
      if (time - record.addedAt >= EXPIRY_MS) close(record, 'expired');
    }
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      expireOld(time);
      if (activeTasks.has(task)) {
        return refuse('task already has a waiting or taken item');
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
      expireOld(now());
      return paused ? [] : Array.from(waiting.values(), toItem);
    },

    take(id, worker) {
      if (typeof worker !== 'string') return refuse('worker must be a string');
      if (isBlank(worker)) return refuse('worker is empty');

      expireOld(now());
      if (paused) return refuse('queue is paused');
      const record = records.get(id);
      if (!record) return refuse('item not found');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'taken';
      record.worker = worker;
      waiting.delete(id);
      return { ok: true, item: toItem(record) };
    },

    report(id, worker, input) {
      const time = now();
      expireOld(time);
      const record = records.get(id);
      if (!record) return refuse('item not found');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) {
        return refuse('item was taken by another worker');
      }

      const report = input ?? {};
      const text = report.text ?? null;
      const outcome = report.outcome ?? null;
      const key = report.key ?? null;

      if (!isOptionalString(key)) return refuse('key must be a string');
      // Checked before the contents, which may differ in a repeated report.
      if (key !== null && record.usedKeys.has(key)) return { ok: true };

      if (!isOptionalString(text)) return refuse('text must be a string');
      if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
        return refuse('outcome must be "done" or "failed"');
      }
      if (text === null && outcome === null) {
        return refuse('report needs text or an outcome');
      }

      if (text !== null) record.messages.push({ text: redact(text), at: time });
      if (outcome !== null && record.status === 'taken') close(record, outcome);
      if (key !== null) record.usedKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      expireOld(now());
      const record = records.get(id);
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
      expireOld(now());
      const record = records.get(id);
      return record ? toItem(record) : null;
    },
  };
}
```

I haven't run this code. Where the definition left something open, I chose:

- **Expiry:** There is no timer. Overdue items expire on the next call that depends on their status, starting at exactly 24 hours.
- **Returned items:** These are copies, so changing one doesn't affect the queue.
- **Repeated keys:** The key is checked after the worker's identity but before the contents. A retry with a used key succeeds even if its contents would otherwise be refused. An empty string counts as a real key.
- **Cut-off private keys:** With no `END` line, everything from `BEGIN` to the end of the text is redacted. This can remove ordinary text after the key, but it avoids leaking part of it.
- **Where a value ends:**
  - Quoted values run to the closing quote, so passphrases with spaces are covered.
  - Unquoted values run to whitespace or to a separator before another `name=value` pair.
  - Trailing punctuation such as a full stop or an unmatched bracket is kept as surrounding text and doesn't count towards the minimum length.
- **Ordinary words:** The assignment rule goes by length alone, so `token: undefined` is redacted too.