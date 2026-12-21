```js
// queue.mjs
// Holds prompts until a worker takes them, and keeps what each worker reported.

import { randomUUID } from 'node:crypto';

const STORE_NAME = 'queue';
const EXPIRES_AFTER = 24 * 60 * 60 * 1000;
const HIDDEN = '[hidden]';

// Things that are credentials wherever they appear.
const SECRETS = [
  // Private key blocks, including ones cut off before their end marker.
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /gh[pousr]_[A-Za-z0-9]+/g, // GitHub
  /github_pat_[A-Za-z0-9_]+/g, // GitHub, fine-grained
  /glpat-[A-Za-z0-9_-]{10,}/g, // GitLab
  /npm_[A-Za-z0-9]{20,}/g, // npm
  /xox[a-z]-[A-Za-z0-9-]{8,}/g, // Slack
  /(?<![A-Za-z0-9])(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, // Stripe
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{16,}/g, // Anthropic, OpenAI and similar
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/g, // AWS key IDs
  /AIza[A-Za-z0-9_-]{30,}/g, // Google
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, // JSON Web Tokens
];

// Things that are credentials because of what comes before them. The first
// group is kept so that the message still makes sense.
const SECRETS_IN_CONTEXT = [
  /(\bbearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
  /(\bauthorization["']?\s*[:=]\s*["']?basic\s+)[A-Za-z0-9+/=_-]+/gi,
  // scheme://user:password@host
  /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]*:)[^\s/@]+(?=@)/gi,
  // password=..., "api_key": "...". A digit is required so that ordinary
  // prose and code such as "token: string" is left alone.
  /((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key)["']?\s*[:=]\s*["']?)(?=[^\s"',;&]*\d)[^\s"',;&]{6,}/gi,
];

function hideSecrets(text) {
  let result = text;
  for (const pattern of SECRETS) result = result.replace(pattern, HIDDEN);
  for (const pattern of SECRETS_IN_CONTEXT) {
    result = result.replace(pattern, (_match, before) => before + HIDDEN);
  }
  return result;
}

const refuse = (reason) => ({ ok: false, reason });
const isFilled = (value) => typeof value === 'string' && value.trim() !== '';

// What callers see: a copy, without the queue's own record of used keys.
function publicItem(item) {
  return {
    id: item.id,
    task: item.task,
    prompt: item.prompt,
    status: item.status,
    worker: item.worker,
    messages: item.messages.map(({ text, at }) => ({ text, at })),
    created: item.created,
  };
}

export function createQueue({ store, now = Date.now }) {
  // Kept in the order they were added, which stays right even if the clock
  // moves. Items are replaced and never modified.
  let items = store.get(STORE_NAME) ?? [];
  if (!Array.isArray(items)) {
    throw new Error('The stored queue is not in a form this version can read.');
  }

  // Memory changes only once the store has the new value, so a failed write
  // leaves the queue as it was.
  function commit(next) {
    store.set(STORE_NAME, next);
    items = next;
  }

  function replaceItem(changed) {
    commit(items.map((item) => (item.id === changed.id ? changed : item)));
  }

  // Marks overdue items as expired. This needs no write of its own: it can be
  // worked out again after a restart, and the next commit includes it.
  function expireOverdue(time) {
    const overdue = (item) =>
      item.status === 'waiting' && time - item.created >= EXPIRES_AFTER;
    if (items.some(overdue)) {
      items = items.map((item) =>
        overdue(item) ? { ...item, status: 'expired' } : item,
      );
    }
  }

  const find = (id) => items.find((item) => item.id === id);

  function add({ task, prompt } = {}) {
    if (!isFilled(task)) return refuse('An item needs a task.');
    if (!isFilled(prompt)) return refuse('An item needs a prompt.');

    const time = now();
    expireOverdue(time);

    const active = items.find(
      (item) =>
        item.task === task &&
        (item.status === 'waiting' || item.status === 'taken'),
    );
    if (active) {
      return refuse(
        active.status === 'waiting'
          ? 'This task already has an item waiting.'
          : 'This task already has an item taken by a worker.',
      );
    }

    const item = {
      id: randomUUID(),
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      created: time,
      keys: [],
    };
    commit([...items, item]);
    return { ok: true, id: item.id };
  }

  function poll() {
    expireOverdue(now());
    return items.filter((item) => item.status === 'waiting').map(publicItem);
  }

  function take(id, worker) {
    if (!isFilled(worker)) return refuse('A worker needs a name to take an item.');

    expireOverdue(now());
    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.status === 'expired') {
      return refuse('This item expired before it was taken.');
    }
    if (item.status === 'cancelled') return refuse('This item was cancelled.');
    if (item.status !== 'waiting') {
      return refuse('This item has already been taken.');
    }

    const taken = { ...item, status: 'taken', worker };
    replaceItem(taken);
    return { ok: true, item: publicItem(taken) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    const time = now();
    expireOverdue(time);

    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.worker === null) {
      return refuse(
        item.status === 'waiting'
          ? 'This item has not been taken yet.'
          : `This item was never taken and is now ${item.status}.`,
      );
    }
    if (item.worker !== worker) {
      return refuse('This item was taken by a different worker.');
    }

    // Checked before the rest of the report, because a repeat always succeeds.
    const hasKey = key !== undefined && key !== null;
    if (hasKey && !isFilled(key)) {
      return refuse('A key must be a string that is not empty.');
    }
    if (hasKey && item.keys.includes(key)) return { ok: true, first: false };

    const hasOutcome = outcome !== undefined && outcome !== null;
    if (hasOutcome && outcome !== 'done' && outcome !== 'failed') {
      return refuse('An outcome must be "done" or "failed".');
    }
    if (text !== undefined && text !== null && typeof text !== 'string') {
      return refuse('The text of a report must be a string.');
    }
    const hasText = isFilled(text);
    if (!hasText && !hasOutcome) {
      return refuse('A report needs some text or an outcome.');
    }

    replaceItem({
      ...item,
      // Only a taken item can still finish, so the first outcome stands.
      status: hasOutcome && item.status === 'taken' ? outcome : item.status,
      messages: hasText
        ? [...item.messages, { text: hideSecrets(text), at: time }]
        : item.messages,
      keys: hasKey ? [...item.keys, key] : item.keys,
    });
    return { ok: true, first: true };
  }

  function cancel(id) {
    expireOverdue(now());
    const item = find(id);
    if (!item) return refuse('There is no item with that ID.');
    if (item.status !== 'waiting') {
      return refuse(
        `Only a waiting item can be cancelled, and this one is ${item.status}.`,
      );
    }

    replaceItem({ ...item, status: 'cancelled' });
    return { ok: true };
  }

  function all() {
    expireOverdue(now());
    return items.map(publicItem);
  }

  return { add, poll, take, report, cancel, all };
}
```

I haven't run this. Where the page left things open, I chose the following:

- **Who can report:** only the worker that took the item, and that applies to repeats too. For that worker, a used `key` succeeds whatever else the report contains.
- **Reports without text:** a report can carry only an outcome, in which case no message is added. A report with neither text nor an outcome is refused.
- **Late outcomes:** if a finished item gets a second outcome, the message is kept and the outcome is ignored without an error.
- **Empty keys:** these are refused, because treating `""` as a real key would silently drop later reports.
- **Secrets:** besides GitHub tokens, it hides other common token formats, private keys, passwords in URLs and values like `password=...`. This is pattern matching, so it can miss unusual credentials or occasionally hide something harmless. Prompts are stored unchanged, because the rule only covers messages.
- **Failed writes:** if the store throws, the error reaches the caller and the queue stays as it was.