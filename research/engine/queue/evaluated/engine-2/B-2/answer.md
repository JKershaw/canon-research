```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const MIN_ASSIGNED_LENGTH = 8;

// Each pattern marks a secret: its `secret` group if it has one, otherwise the whole match.
const SECRET_PATTERNS = [
  // Private key blocks, running to the end of the text if cut off.
  /-{4,5} ?BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}[\s\S]*?(?:-{4,5} ?END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)? ?-{4,5}|$)/dg,
  // JSON Web Tokens. Matching starts at the beginning of a run so long input is not rescanned.
  /(?<![\w-])(?:(?!eyJ)[\w-])*(?<secret>eyJ[\w-]{8,}\.[\w-]+\.[\w-]*)/dg,
  // Service keys and tokens. Only ghp_ is replaced when it directly follows a letter or digit.
  /ghp_\w+/dg,
  /(?<![A-Za-z0-9])(?:(?:gh[ousr]_|github_pat_)\w+|glpat-[\w-]{10,}|npm_[A-Za-z0-9]{20,}|xox[a-z]-[\w-]{10,}|sk-[\w-]{16,}|[sr]k_(?:live|test)_\w{10,}|AIza[\w-]{30,})/dg,
  // AWS keys.
  /(?<![A-Za-z0-9])A[KS]IA[A-Z0-9]{16}(?![A-Za-z0-9])/dg,
  // Bearer values. A trailing full stop or colon is punctuation, not part of the value.
  /(?<![A-Za-z0-9])bearer\s+(?<secret>[\w.~+\/|:%-]{15,}[\w~+\/%-]=*)/dgi,
  // Basic authorization, including quoted header objects.
  /authorization(?:\\*["'`])?\]?\s*:\s*(?:\\*["'`])?basic\s+(?<secret>[\w+\/-]+=*)/dgi,
  // Passwords in URLs.
  /:\/\/[^\s\/?#:"<>`]*:(?<secret>[^\s\/?#"<>`]+)@/dg,
];

// A secret-like name and its assignment operator. The value is read separately.
const ASSIGNMENT = /(?:password|passwd|secret|token|(?:api|access|private|secret)[_.-]?key)(?:\\*["'`])?\]?[ \t]*(?::=|=>|=|:(?!:))[ \t]*/gi;

const ESCAPED_QUOTED_VALUE = /\\(["'`])(?<secret>(?:(?!\\\1)[^\r\n])*)\\\1/dy;
const QUOTED_VALUE = /(["'`])(?<secret>(?:\\.|(?!\1)[^\\\r\n])*)\1/dy;
// Ends at whitespace or a quote. `,` `;` and `&` end it only where they evidently
// separate fields, because passwords may contain them.
const BARE_VALUE = /(?:\\?["'`])?(?<secret>(?:(?!["'`\s]|<\/|\\[nrt"'`]|&&|[,;&](?:$|["'`{\s]|[\w.\[\]-]+["']?[=:]))[^])+)/dy;

const OPENERS = { ')': '(', ']': '[', '}': '{', '>': '<' };

/** Length of an unquoted value without trailing punctuation or unmatched closing brackets. */
function bareLength(value) {
  let length = value.length;
  while (length > 0) {
    const last = value[length - 1];
    if (!'.,;:'.includes(last)) {
      const opener = OPENERS[last];
      if (!opener) break;
      const head = value.slice(0, length);
      if (head.split(opener).length >= head.split(last).length) break;
    }
    length -= 1;
  }
  return length;
}

/** The span of the value assigned at `from`, if it is long enough to redact. */
function assignedSpan(text, from) {
  for (const reader of [ESCAPED_QUOTED_VALUE, QUOTED_VALUE, BARE_VALUE]) {
    reader.lastIndex = from;
    const match = reader.exec(text);
    if (!match) continue;
    const [start, end] = match.indices.groups.secret;
    const length = reader === BARE_VALUE ? bareLength(match.groups.secret) : end - start;
    return length >= MIN_ASSIGNED_LENGTH ? [start, start + length] : null;
  }
  return null;
}

/**
 * Replaces credentials with [REDACTED]. All rules read the original text and
 * overlapping finds are merged, so one rule cannot hide a secret from another.
 */
function redact(text) {
  const spans = [];
  for (const pattern of SECRET_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      spans.push(match.indices.groups?.secret ?? match.indices[0]);
    }
  }
  for (const match of text.matchAll(ASSIGNMENT)) {
    const span = assignedSpan(text, match.index + match[0].length);
    if (span) spans.push(span);
  }
  spans.sort((a, b) => a[0] - b[0]);

  let result = '';
  let copied = 0;
  for (const [start, end] of spans) {
    if (start >= copied) {
      result += `${text.slice(copied, start)}[REDACTED]`;
    }
    copied = Math.max(copied, end);
  }
  return result + text.slice(copied);
}

const accept = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

const view = ({ id, task, prompt, status, worker, messages }) => ({
  id,
  task,
  prompt,
  status,
  worker,
  messages: messages.map((message) => ({ ...message })),
});

export function createQueue({ now }) {
  const items = new Map(); // id -> item, including finished ones
  const waiting = new Set(); // waiting items, oldest first
  const activeTasks = new Set(); // tasks with a waiting or taken item
  let paused = false;

  function close(item, status) {
    item.status = status;
    waiting.delete(item);
    activeTasks.delete(item.task);
  }

  // Expiry is applied lazily, before anything reads or changes item state.
  function expire() {
    const time = now();
    for (const item of waiting) {
      if (time - item.addedAt >= EXPIRY_MS) close(item, 'expired');
    }
    return time;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      const time = expire();
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');
      if (activeTasks.has(task)) return refuse('task already has an active item');

      const item = {
        id: randomUUID(),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: time,
        keys: new Set(),
      };
      items.set(item.id, item);
      waiting.add(item);
      activeTasks.add(task);
      return accept({ id: item.id });
    },

    poll() {
      expire();
      return paused ? [] : Array.from(waiting, view);
    },

    take(id, worker) {
      expire();
      if (paused) return refuse('queue is paused');
      if (isBlank(worker)) return refuse('worker name is empty');
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(item);
      return accept({ item: view(item) });
    },

    report(id, worker, details) {
      const { text, outcome, key } = details ?? {};
      const time = expire();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.worker === null || item.worker !== worker) return refuse('item not taken by this worker');
      if (outcome != null && outcome !== 'done' && outcome !== 'failed') return refuse('invalid outcome');
      if (text != null && typeof text !== 'string') return refuse('text must be a string');
      if (key != null && typeof key !== 'string') return refuse('key must be a string');
      if (key != null && item.keys.has(key)) return accept();
      if (text == null && outcome == null) return refuse('report is empty');

      if (text != null) item.messages.push({ text: redact(text), at: time });
      if (outcome != null && item.status === 'taken') close(item, outcome);
      if (key != null) item.keys.add(key);
      return accept();
    },

    cancel(id) {
      expire();
      const item = items.get(id);
      if (!item) return refuse('unknown item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      close(item, 'cancelled');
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
      expire();
      const item = items.get(id);
      return item ? view(item) : null;
    },
  };
}
```

I haven't run or tested this, since I have no way to execute code here.

Choices I made where the definition left things open:

- **Expiry:** an item expires at exactly 24 hours.
- **Returned items:** they are copies, so changing one does not change the queue.
- **Bad input:** wrong argument types are refused rather than thrown.
- **Assigned values:** quoted values may contain spaces. Unquoted ones end at whitespace, a quote or an evident field separator, and trailing sentence punctuation is kept.
- **Names with spaces:** `api_key`, `apiKey` and `api.key` count as secret names, but `API key:` with a space does not.
- **URL passwords:** a password containing an unencoded `/`, `?` or `#` is not detected.
- **Over-redaction:** the assignment rule will also hide harmless values such as `token: undefined`, because they meet the 8-character rule.