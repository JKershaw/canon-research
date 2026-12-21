```js
// queue.mjs
// Holds prompts until a worker takes them, and keeps what each worker reported.

import { randomUUID } from 'node:crypto';

const STORE_NAME = 'queue';
const EXPIRES_AFTER = 24 * 60 * 60 * 1000;
const OUTCOMES = ['done', 'failed'];
const HIDDEN = '[hidden]';

// Each entry is [pattern, replacement]. Patterns that need a label to recognise
// a credential keep the label, so the message still makes sense.
const SECRETS = [
  // Private key blocks, including ones cut off before the END line.
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
    HIDDEN,
  ],
  // GitHub
  [/github_pat_[A-Za-z0-9_]+/g, HIDDEN],
  [/gh[pousr]_[A-Za-z0-9_]+(?:\.[A-Za-z0-9_-]{10,})*/g, HIDDEN],
  // GitLab, npm, Slack
  [/glpat-[A-Za-z0-9_-]{10,}/g, HIDDEN],
  [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{20,}/g, HIDDEN],
  [/(?<![A-Za-z0-9])xox[a-z]-[A-Za-z0-9-]{10,}/g, HIDDEN],
  // OpenAI, Anthropic, Stripe
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, HIDDEN],
  [/(?<![A-Za-z0-9])[sr]k_(?:live|test)_[A-Za-z0-9]{10,}/g, HIDDEN],
  // AWS access key IDs, Google API keys
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, HIDDEN],
  [/(?<![A-Za-z0-9])AIza[A-Za-z0-9_-]{30,}/g, HIDDEN],
  // JSON Web Tokens
  [/(?<![A-Za-z0-9])eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*/g, HIDDEN],
  // Authorization headers
  [/\b((?:Bearer|Basic)\s+)(?=[A-Za-z._~+\/-]*\d)[A-Za-z0-9._~+\/-]{16,}=*/gi, `$1${HIDDEN}`],
  // Passwords inside URLs: scheme://user:password@host
  [/(:\/\/[^\s:@\/]*:)[^\s@\/]+(?=@)/g, `$1${HIDDEN}`],
  // Labelled values: PASSWORD="...", api_key: abc123
  [
    /((?:password|passwd|secret|token|(?:api|access|secret|private)[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]{4,}"|'[^'\n]{4,}'|(?=[^\s"',;]*\d)[^\s"',;]{6,})/gi,
    `$1${HIDDEN}`,
  ],
];

function hideSecrets(text) {
  return SECRETS.reduce(
    (result, [pattern, replacement]) => result.replace(pattern, replacement),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isName = (value) => typeof value === 'string' && value.trim() !== '';

// What callers see: a copy, without the report keys kept for our own use.
function publicItem({ id, task, prompt, status, worker, messages, created }) {
  return {
    id,
    task,
    prompt,
    status,
    worker,
    messages: messages.map(({ text, at }) => ({ text, at })),
    created,
  };
}

function load(store) {
  const saved = store.get(STORE_NAME);
  if (saved === null || saved === undefined) return [];
  // Stop rather than start empty and overwrite something we cannot read.
  if (!Array.isArray(saved.items)) {
    throw new Error('The stored queue is not in a form this version understands.');
  }
  return structuredClone(saved.items);
}

export function createQueue({ store, now = Date.now }) {
  // Kept in the order added. Stored items are replaced, never edited, so memory
  // only changes once the store has accepted the change.
  let items = load(store);

  // Marks overdue items as expired. The result follows from `created`, so it
  // needs no write of its own; it is saved along with the next change.
  function refresh(time) {
    items = items.map((item) =>
      item.status === 'waiting' && time - item.created >= EXPIRES_AFTER
        ? { ...item, status: 'expired' }
        : item,
    );
  }

  // If the store throws, so does this, and the queue is left as it was.
  function commit(next) {
    store.set(STORE_NAME, { items: structuredClone(next) });
    items = next;
  }

  const find = (id) => items.find((item) => item.id === id);
  const replace = (changed) =>
    commit(items.map((item) => (item.id === changed.id ? changed : item)));

  function add({ task, prompt } = {}) {
    if (!isName(task)) return refuse('A task ID is needed.');
    if (!isName(prompt)) return refuse('A prompt is needed.');

    const time = now();
    refresh(time);
    const open = items.find(
      (item) =>
        item.task === task && (item.status === 'waiting' || item.status === 'taken'),
    );
    if (open) return refuse(`This task already has an item that is ${open.status}.`);

    const id = randomUUID();
    commit([
      ...items,
      {
        id,
        task,
        prompt,
        status: 'waiting',
        worker: null,
        messages: [],
        created: time,
        keys: [],
      },
    ]);
    return { ok: true, id };
  }

  function poll() {
    refresh(now());
    return items.filter((item) => item.status === 'waiting').map(publicItem);
  }

  function take(id, worker) {
    if (!isName(worker)) return refuse('A worker name is needed.');

    refresh(now());
    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.status === 'expired') {
      return refuse('This item expired before anyone took it.');
    }
    if (item.status === 'cancelled') return refuse('This item was cancelled.');
    if (item.status !== 'waiting') return refuse('This item has already been taken.');

    const taken = { ...item, status: 'taken', worker };
    replace(taken);
    return { ok: true, item: publicItem(taken) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    const time = now();
    refresh(time);
    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.worker === null) return refuse('Nobody has taken this item.');
    if (item.worker !== worker) return refuse('This item was taken by another worker.');

    const hasKey = key !== undefined && key !== null;
    if (hasKey && !isName(key)) return refuse('A key must be a non-empty string.');
    if (hasKey && item.keys.includes(key)) return { ok: true, first: false };

    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && !OUTCOMES.includes(outcome)) {
      return refuse('An outcome must be "done" or "failed".');
    }
    const hasText = text !== undefined && text !== null;
    if (hasText && typeof text !== 'string') {
      return refuse('The text of a report must be a string.');
    }
    if (!text && !hasOutcome) return refuse('A report needs some text or an outcome.');

    replace({
      ...item,
      // Only a taken item can be finished, so the first outcome stands.
      status: hasOutcome && item.status === 'taken' ? outcome : item.status,
      messages: text
        ? [...item.messages, { text: hideSecrets(text), at: time }]
        : item.messages,
      keys: hasKey ? [...item.keys, key] : item.keys,
    });
    return { ok: true, first: true };
  }

  function cancel(id) {
    refresh(now());
    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.status !== 'waiting') {
      return refuse(`Only a waiting item can be cancelled, and this one is ${item.status}.`);
    }
    replace({ ...item, status: 'cancelled' });
    return { ok: true };
  }

  function all() {
    refresh(now());
    return items.map(publicItem);
  }

  return { add, poll, take, report, cancel, all };
}
```

I haven't run this. Where the page left something open, I chose:

- **`now`**: it is a function returning milliseconds, and defaults to `Date.now`.
- **Disk failures**: if `store.set` throws, the error reaches the caller and the queue stays as it was. Nothing gets an `ok` before it is on disk.
- **Late outcomes**: a second outcome on a finished item is accepted, and its text is kept, but the status doesn't change. `first` is still `true`, because it only signals a repeated `key`.
- **Reports without text**: these are fine if they carry an outcome, and add no message. A report with neither is refused.
- **Repeats**: the worker is checked before the key, so another worker reusing a key is refused.
- **Secrets**: common token formats, private keys, URL passwords and labelled values such as `password=...` are hidden. This is pattern matching, so an unusual credential could get through. Prompts are stored exactly as given, because the rule covers only messages.
- **Growth**: finished items are never removed, and each change rewrites the whole queue. That suits one machine, but would slow down with a very long history.