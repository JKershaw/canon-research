```js
import { randomUUID } from 'node:crypto';

const EXPIRY_MS = 24 * 60 * 60 * 1000;
const REDACTED = '[REDACTED]';

// ---------------------------------------------------------------------------
// Redaction
//
// Every rule runs against the original text and yields [start, end) spans.
// Overlapping spans are merged before replacement, so rules cannot interfere
// with each other. Patterns avoid nested repetition so that scanning stays
// roughly linear: reports have no size limit.
// ---------------------------------------------------------------------------

// In each pattern the secret is capture group 1, which must sit at the very end
// of the match, or the whole match when there is no group.
const RULES = [
  // GitHub, any length. Only `ghp_` may directly follow a letter or digit.
  // An embedded JSON Web Token is covered by jwtSpans, whose span overlaps.
  { pattern: /(?:ghp_|(?<![A-Za-z0-9])(?:gh[ousr]_|github_pat_))\w+/g },

  // GitLab, including the longer form with a dotted suffix.
  {
    pattern:
      /(?<![A-Za-z0-9])glpat-(?:[\w-]{27,}(?:\.[0-9a-z]{2})?\.[0-9a-z]{9}(?![A-Za-z0-9])|[\w-]{10,})/g,
  },

  // npm
  { pattern: /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g },

  // Slack
  { pattern: /(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g },

  // OpenAI and Anthropic
  { pattern: /(?<![A-Za-z0-9])sk-[\w-]{16,}/g },

  // Stripe secret and restricted keys; publishable keys are not secret.
  { pattern: /(?<![A-Za-z0-9])[sr]k_(?:org_)?(?:live|test)_[A-Za-z0-9]{10,}/g },

  // AWS access key IDs
  { pattern: /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Z0-9])/g },

  // Google
  { pattern: /(?<![A-Za-z0-9])AIza[\w-]{30,}/g },

  // Bearer tokens. A trailing full stop or colon belongs to the sentence.
  { pattern: /(?<![A-Za-z0-9])bearer\s+([\w.~+/=|%:-]{15,}[\w~+/=|%-])/gi },

  // Basic credentials, only in an Authorization header.
  { pattern: /authorization["'\\]*\s*:[\s"'`\\[]*basic[ \t]+([\w+/=:-]+)/gi },

  // scheme://user:password@host
  {
    pattern: /:\/\/[^\s:@/"'`<>]*:([^\s@/]+)(?=@)/g,
    // A closing quote followed by punctuation means the URL already ended, as in
    // {"url":"http://localhost:3000","email":"me@example.com"}.
    skip: (secret) => /["'`>][\s,;:)\]}]/.test(secret),
  },

  // NAME=value, "name": "value" and similar.
  {
    pattern:
      /(?:password|passwd|secret|token|(?:api|access|private|secret)[_-]?key)["']?\s*[:=]\s*["'`]?([^\s"'`,;()]{8,})/gi,
    // The value may itself end in a setting's name, as in nested YAML:
    //   token:
    //     access_token: ...
    // Look again at its tail (longest name plus separator) to catch that one.
    rescan: 12,
  },
];

const KEY_BEGIN =
  /-{4,5} ?BEGIN [A-Z0-9 ]*(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/g;
const KEY_END =
  /-{4,5} ?END [A-Z0-9 ]*(?:PRIVATE|SECRET) KEY(?: BLOCK)? ?-{4,5}/g;

function ruleSpans(text, { pattern, skip, rescan = 0 }, spans) {
  pattern.lastIndex = 0;
  let match;
  while ((match = pattern.exec(text)) !== null) {
    const secret = match[1] ?? match[0];
    const end = match.index + match[0].length;
    const start = end - secret.length;
    if (!skip?.(secret)) spans.push([start, end]);
    if (rescan > 0) pattern.lastIndex = Math.max(start, end - rescan);
  }
}

function privateKeySpans(text, spans) {
  KEY_BEGIN.lastIndex = 0;
  let begin;
  while ((begin = KEY_BEGIN.exec(text)) !== null) {
    KEY_END.lastIndex = KEY_BEGIN.lastIndex;
    const end = KEY_END.exec(text);
    if (end === null) {
      spans.push([begin.index, text.length]);
      return;
    }
    const stop = end.index + end[0].length;
    spans.push([begin.index, stop]);
    KEY_BEGIN.lastIndex = stop;
  }
}

function jwtSpans(text, spans) {
  // A whole run of token characters followed by ".payload." and maybe a signature.
  const runs = /(?<![\w-])[\w-]+(?=\.([\w-]+)\.([\w-]*))/g;
  let match;
  while ((match = runs.exec(text)) !== null) {
    const [header, payload, signature] = match;
    // Tokens are found even in the middle of a word, but there the payload must
    // look like encoded JSON, so that code such as `keyJoin.left.id` survives.
    const offset = /^e[yw3]/.test(payload)
      ? header.indexOf('eyJ')
      : header.search(/(?<![A-Za-z0-9])eyJ/);
    if (offset === -1) continue;
    const end =
      match.index + header.length + 1 + payload.length + 1 + signature.length;
    spans.push([match.index + offset, end]);
    runs.lastIndex = end;
  }
}

function redact(text) {
  const spans = [];
  privateKeySpans(text, spans);
  jwtSpans(text, spans);
  for (const rule of RULES) ruleSpans(text, rule, spans);
  if (spans.length === 0) return text;

  spans.sort((a, b) => a[0] - b[0]);

  const parts = [];
  let position = 0;
  let [start, end] = spans[0];
  for (const [nextStart, nextEnd] of spans) {
    if (nextStart <= end) {
      end = Math.max(end, nextEnd);
      continue;
    }
    parts.push(text.slice(position, start), REDACTED);
    position = end;
    start = nextStart;
    end = nextEnd;
  }
  parts.push(text.slice(position, start), REDACTED, text.slice(end));
  return parts.join('');
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => value.trim() === '';

// Callers get copies, so they cannot alter the queue's own records.
function snapshot(item) {
  return {
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map(({ text, at }) => ({ text, at })),
  };
}

export function createQueue({ now }) {
  const items = new Map(); // id -> item, never removed
  const waiting = new Map(); // id -> item, oldest first
  const latestByTask = new Map(); // task -> most recently added item
  let paused = false;

  // Expiry is applied whenever an item is looked at, so no timers are needed.
  function refresh(item, time) {
    if (item.status === 'waiting' && time - item.addedAt >= EXPIRY_MS) {
      item.status = 'expired';
      waiting.delete(item.id);
    }
    return item;
  }

  function find(id, time) {
    const item = items.get(id);
    return item ? refresh(item, time) : null;
  }

  return {
    add(input) {
      const { task, prompt } = input ?? {};
      if (typeof task !== 'string') return refuse('task must be a string');
      if (typeof prompt !== 'string') return refuse('prompt must be a string');
      if (isBlank(prompt)) return refuse('prompt is empty');

      const time = now();
      const latest = latestByTask.get(task);
      if (latest) {
        const { status } = refresh(latest, time);
        if (status === 'waiting' || status === 'taken') {
          return refuse(`task already has an item ${status}`);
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
        reportKeys: new Set(),
      };
      items.set(item.id, item);
      waiting.set(item.id, item);
      latestByTask.set(task, item);
      return { ok: true, id: item.id };
    },

    // Items that can be taken right now, oldest first; none while paused.
    poll() {
      if (paused) return [];
      const time = now();
      const available = [];
      for (const item of waiting.values()) {
        if (refresh(item, time).status === 'waiting') {
          available.push(snapshot(item));
        }
      }
      return available;
    },

    take(id, worker) {
      if (typeof worker !== 'string') return refuse('worker must be a string');
      if (isBlank(worker)) return refuse('worker is empty');

      const item = find(id, now());
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);
      if (paused) return refuse('queue is paused');

      item.status = 'taken';
      item.worker = worker;
      waiting.delete(id);
      return { ok: true, item: snapshot(item) };
    },

    report(id, worker, details) {
      const time = now();
      const item = find(id, time);
      if (!item) return refuse('no such item');
      if (item.worker === null) return refuse('item has not been taken');
      if (item.worker !== worker) return refuse('item was taken by another worker');

      const { text, outcome, key } = details ?? {};
      if (key !== undefined && typeof key !== 'string') {
        return refuse('key must be a string');
      }
      // A retry succeeds whatever else it carries, so this precedes validation.
      if (key !== undefined && item.reportKeys.has(key)) return { ok: true };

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
      // The first outcome stands.
      if (outcome !== undefined && item.status === 'taken') {
        item.status = outcome;
      }
      if (key !== undefined) item.reportKeys.add(key);
      return { ok: true };
    },

    cancel(id) {
      const item = find(id, now());
      if (!item) return refuse('no such item');
      if (item.status !== 'waiting') return refuse(`item is ${item.status}`);

      item.status = 'cancelled';
      waiting.delete(id);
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
      const item = find(id, now());
      return item ? snapshot(item) : null;
    },
  };
}
```

I haven't run this. Where the definition was open, I chose the following:

- **Pausing:** while paused, `poll()` returns an empty array and `take` is refused. `add`, `report`, `cancel` and `get` still work, and the 24-hour clock keeps running.
- **Polling:** `poll()` returns only waiting items, oldest first, and does not claim them.
- **Returned items:** these are copies, so changing one does not affect the queue. `worker` is `null` until the item is taken.
- **IDs:** they are random UUIDs, so an ID left over from before a restart can't match a new item.
- **Prompts:** only report text is redacted. Prompts are stored exactly as given.
- **Bare GitHub prefix:** `ghp_` with nothing after it is left alone, but a single following character is enough to redact it.
- **JSON Web Tokens inside a word:** when one directly follows a letter or digit, its second part must also look like encoded JSON. This keeps code such as `keyJoin.left.id` readable.
- **Nested settings:** if `token:` is followed on the next line by `access_token: ...`, both the inner name and its value are redacted, so the real secret doesn't slip through.