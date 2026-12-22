```js
const DAY_MS = 24 * 60 * 60 * 1000;
const MARK = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every detector reads the original text and reports [start, end) spans.
// Overlapping spans are merged afterwards, so no detector can hide a secret
// from another. Reports have no size limit, so the patterns are written to
// avoid rescanning long runs of text.
// ---------------------------------------------------------------------------

// Keys recognised by a prefix, when not directly following a letter or digit.
const PREFIXED_KEYS = [
  // GitLab, including the newer form with a dotted suffix
  /(?<![A-Za-z0-9])glpat-[A-Za-z0-9_-]{10,}(?:\.[a-z0-9]{2}\.[a-z0-9]{9})?/g,
  // npm
  /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g,
  // Slack
  /(?<![A-Za-z0-9])(?:xoxe\.)?xox[abcdeoprs]-[A-Za-z0-9_-]{10,}/g,
  // OpenAI and Anthropic
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g,
  // Stripe secret and restricted keys
  /(?<![A-Za-z0-9])(?:sk|rk)_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}/g,
  // AWS access key IDs
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g,
  // Google API keys
  /(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g,
];

const GITHUB = /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))[A-Za-z0-9_]+/g;
// The rest of a JSON Web Token embedded in a GitHub token.
const GITHUB_JWT_REST = /(?:-[A-Za-z0-9_-]*)?(?:\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?)?/y;

// The tail is optional so that a failed candidate is still consumed once.
const JWT = /eyJ[A-Za-z0-9_-]+(\.(?:[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*|\.[A-Za-z0-9_-]+)(?:\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)?)?/g;

const KEY_BEGIN = /-{4,5} ?BEGIN [A-Z0-9 ]{0,60}?PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;
const KEY_END = /-{4,5} ?END [A-Z0-9 ]{0,60}?PRIVATE KEY(?: BLOCK)? ?-{4,5}/g;

const BEARER = /(?<![A-Za-z0-9])bearer(?=(\s+)([A-Za-z0-9._~+/=|%:-]+))/gi;
const BASIC = /(?<![A-Za-z0-9])authorization(?:\\?["'`])?\s*:\s*(?:\\?["'`])?basic\s+([A-Za-z0-9+/=._~-]+)/gi;
const URL_PASSWORD = /:\/\/[^\s/:@"<>]*:([^\s/@"<>]+)@/g;

const SETTING = /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[=:]/gi;
const VALUE_LEAD = /\s*["'`]?/y;
const VALUE_BODY = /[^\s"'`,;()]*/y;

/** Length of a token once trailing sentence punctuation is dropped. */
function lengthWithoutPunctuation(token) {
  let length = token.length;
  while (length > 0 && (token[length - 1] === '.' || token[length - 1] === ':')) length--;
  return length;
}

function findPrivateKeys(text, spans) {
  let covered = 0;
  for (const begin of text.matchAll(KEY_BEGIN)) {
    if (begin.index < covered) continue;
    KEY_END.lastIndex = begin.index + begin[0].length;
    // A block with no end line runs to the end of the text.
    covered = KEY_END.exec(text) ? KEY_END.lastIndex : text.length;
    spans.push([begin.index, covered]);
  }
}

function findGitHubTokens(text, spans) {
  GITHUB.lastIndex = 0;
  let match;
  while ((match = GITHUB.exec(text)) !== null) {
    let end = GITHUB.lastIndex;
    if (match[0].includes('_eyJ')) {
      GITHUB_JWT_REST.lastIndex = end;
      GITHUB_JWT_REST.exec(text);
      end = GITHUB_JWT_REST.lastIndex;
      GITHUB.lastIndex = end;
    }
    spans.push([match.index, end]);
  }
}

function findAuthorization(text, spans) {
  for (const match of text.matchAll(BEARER)) {
    const start = match.index + 'bearer'.length + match[1].length;
    const length = lengthWithoutPunctuation(match[2]);
    if (length >= 16) spans.push([start, start + length]);
  }
  for (const match of text.matchAll(BASIC)) {
    const start = match.index + match[0].length - match[1].length;
    const length = lengthWithoutPunctuation(match[1]);
    if (length > 0) spans.push([start, start + length]);
  }
}

function findAssignments(text, spans) {
  let runEnd = 0;
  for (const match of text.matchAll(SETTING)) {
    VALUE_LEAD.lastIndex = match.index + match[0].length;
    VALUE_LEAD.exec(text);
    const start = VALUE_LEAD.lastIndex;
    // A value starting inside the previous one ends at the same place.
    if (start >= runEnd) {
      VALUE_BODY.lastIndex = start;
      VALUE_BODY.exec(text);
      runEnd = VALUE_BODY.lastIndex;
    }
    if (runEnd - start >= 8) spans.push([start, runEnd]);
  }
}

function redact(text) {
  const spans = [];

  findPrivateKeys(text, spans);
  findGitHubTokens(text, spans);
  findAuthorization(text, spans);
  findAssignments(text, spans);

  for (const pattern of PREFIXED_KEYS) {
    for (const match of text.matchAll(pattern)) {
      spans.push([match.index, match.index + match[0].length]);
    }
  }
  for (const match of text.matchAll(JWT)) {
    if (match[1] !== undefined) spans.push([match.index, match.index + match[0].length]);
  }
  for (const match of text.matchAll(URL_PASSWORD)) {
    const end = match.index + match[0].length - 1; // before the "@"
    spans.push([end - match[1].length, end]);
  }

  spans.sort((a, b) => a[0] - b[0]);

  let result = '';
  let copied = 0;
  let i = 0;
  while (i < spans.length) {
    let [start, end] = spans[i++];
    while (i < spans.length && spans[i][0] < end) end = Math.max(end, spans[i++][1]);
    result += text.slice(copied, start) + MARK;
    copied = end;
  }
  return result + text.slice(copied);
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const ok = (extra) => ({ ok: true, ...extra });
const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

export function createQueue({ now }) {
  const items = new Map();        // id -> record; never removed
  const waiting = new Set();      // records, oldest first
  const latestByTask = new Map(); // task -> most recently added record
  let lastId = 0;
  let paused = false;

  /** Applies expiry, which is evaluated whenever a record is looked at. */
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

  /** A copy, so callers cannot alter what the queue holds. */
  function view({ id, task, prompt, status, worker, messages }) {
    return { id, task, prompt, status, worker, messages: messages.map((m) => ({ ...m })) };
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const current = latestByTask.get(task);
      if (current) {
        const { status } = refresh(current);
        if (status === 'waiting' || status === 'taken') {
          return refuse('task already has an active item');
        }
      }

      const record = {
        id: String(++lastId),
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        addedAt: now(),
        reportKeys: new Set(),
      };
      items.set(record.id, record);
      waiting.add(record);
      latestByTask.set(task, record);
      return ok({ id: record.id });
    },

    /** Items available to take, oldest first. Empty while paused. */
    poll() {
      if (paused) return [];
      for (const record of waiting) refresh(record);
      return [...waiting].map(view);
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

    report(id, worker, update) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.worker === null) return refuse('item has not been taken');
      if (record.worker !== worker) return refuse('item belongs to another worker');

      const { text, outcome, key } = update ?? {};
      const hasKey = key !== undefined && key !== null;
      // A retry is accepted whatever else it carries.
      if (hasKey && record.reportKeys.has(key)) return ok();

      const hasText = text !== undefined && text !== null;
      const hasOutcome = outcome !== undefined && outcome !== null;
      if (hasKey && typeof key !== 'string') return refuse('key must be a string');
      if (hasText && typeof text !== 'string') return refuse('text must be a string');
      if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
        return refuse('unknown outcome');
      }
      if (!hasText && !hasOutcome) return refuse('report is empty');

      if (hasText) record.messages.push({ text: redact(text), at: now() });
      // The first outcome stands.
      if (hasOutcome && record.status === 'taken') record.status = outcome;
      if (hasKey) record.reportKeys.add(key);
      return ok();
    },

    cancel(id) {
      const record = find(id);
      if (!record) return refuse('unknown item');
      if (record.status !== 'waiting') return refuse(`item is ${record.status}`);

      record.status = 'cancelled';
      waiting.delete(record);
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

I haven't run or tested this code.

Choices I made where the definition was open:

- **Pause:** it stops work being handed out. `poll` returns `[]` and `take` is refused, while `add`, `report` and `cancel` still work. The 24-hour expiry keeps running.
- **Poll:** it returns only waiting, unexpired items, oldest first.
- **Redaction scope:** only report text is redacted. Prompts and task names are stored as given.
- **Truncated GitHub tokens:** if a GitHub token with an embedded JSON Web Token is cut off before the second dot, it is still redacted. I let the GitHub "redacted whole" rule take priority over the general JSON Web Token rule.
- **`:=`, `==` and `=>`:** the second symbol counts towards the 8-character minimum, so `password:=value` (6 characters) is left as it is.