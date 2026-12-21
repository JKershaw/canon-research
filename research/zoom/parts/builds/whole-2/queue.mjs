// queue.mjs
const LIFETIME = 24 * 60 * 60 * 1000;
const HIDDEN = '[hidden]';

const refuse = (reason) => ({ ok: false, reason });
const isText = (value) => typeof value === 'string' && value.trim() !== '';

// Things that look like credentials. Hiding a little too much beats leaking.
const SECRETS = [
  // Private keys, including ones cut off at either end.
  [/-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g, HIDDEN],
  [/^[\s\S]*?-----END [A-Z ]{0,40}PRIVATE KEY-----/, HIDDEN],
  // GitHub, GitLab, Slack, Stripe, npm, PyPI, Hugging Face.
  [/(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]+/g, HIDDEN],
  [/(?<![A-Za-z0-9])github_pat_\w+/g, HIDDEN],
  [/(?<![A-Za-z0-9])glpat-[\w-]+/g, HIDDEN],
  [/(?<![A-Za-z0-9])(?:xox[a-z]|xapp)-[\w-]+/g, HIDDEN],
  [/(?<![A-Za-z0-9])(?:[srp]k_(?:live|test)|whsec)_\w+/g, HIDDEN],
  [/(?<![A-Za-z0-9])(?:npm|hf)_[A-Za-z0-9]{20,}/g, HIDDEN],
  [/(?<![A-Za-z0-9])pypi-[\w-]{20,}/g, HIDDEN],
  // OpenAI, Anthropic and others that use the same prefix.
  [/(?<![A-Za-z0-9])sk-[\w-]{16,}/g, HIDDEN],
  // AWS and Google.
  [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}/g, HIDDEN],
  [/(?<![A-Za-z0-9])AIza[\w-]{30,}/g, HIDDEN],
  // JSON web tokens.
  [/(?<![\w-])eyJ[\w-]{5,}\.[\w-]{5,}(?:\.[\w-]*)?/g, HIDDEN],
  // Authorization headers and passwords inside URLs.
  [/\b(authorization["']?[ \t]*[:=][ \t]*["']?basic[ \t]+)[\w+/=-]+/gi, `$1${HIDDEN}`],
  [/\b(bearer[ \t]+)[\w.~+/=-]{16,}/gi, `$1${HIDDEN}`],
  [/(:\/\/[^\s/:@]*:)[^\s/@]+@/g, `$1${HIDDEN}@`],
  // Settings such as PASSWORD=... or "api_key": "...".
  [/((?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?[ \t]*[:=][ \t]*)(?:"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"',;]{6,})/gi, `$1${HIDDEN}`],
];

function hideSecrets(text) {
  return SECRETS.reduce((result, [pattern, put]) => result.replace(pattern, put), text);
}

// The keys of past reports are the queue's own business.
function show({ keys, ...item }) {
  return structuredClone(item);
}

export function createQueue({ store, now = Date.now }) {
  let state = store.get('queue') ?? { next: 1, items: [] };

  // The items as of this moment, with those that waited too long marked expired.
  function current() {
    const time = now();
    return state.items.map((item) => (
      item.status === 'waiting' && time - item.created >= LIFETIME
        ? { ...item, status: 'expired' }
        : item
    ));
  }

  // Disk first: if the write fails, memory still matches what is stored.
  function commit(items, next = state.next) {
    const changed = { next, items };
    store.set('queue', changed);
    state = changed;
  }

  function replace(items, old, item) {
    commit(items.map((each) => (each === old ? item : each)));
  }

  function add({ task, prompt } = {}) {
    if (!isText(task)) return refuse('An item needs the ID of its task.');
    if (!isText(prompt)) return refuse('An item needs a prompt.');
    const items = current();
    const busy = items.find((item) => (
      item.task === task && (item.status === 'waiting' || item.status === 'taken')
    ));
    if (busy) return refuse(`${task} already has an item that is ${busy.status}: ${busy.id}.`);

    const id = `Q-${state.next}`;
    const item = {
      id, task, prompt, status: 'waiting', worker: null, messages: [], created: now(), keys: [],
    };
    commit([...items, item], state.next + 1);
    return { ok: true, id };
  }

  function poll() {
    return current().filter((item) => item.status === 'waiting').map(show);
  }

  function take(id, worker) {
    if (!isText(worker)) return refuse('A worker needs a name.');
    const items = current();
    const old = items.find((item) => item.id === id);
    if (!old) return refuse(`There is no item ${id}.`);
    if (old.status !== 'waiting') {
      return refuse(`${id} cannot be taken because it is already ${old.status}.`);
    }
    const item = { ...old, status: 'taken', worker };
    replace(items, old, item);
    return { ok: true, item: show(item) };
  }

  function report(id, worker, { text, outcome, key } = {}) {
    const items = current();
    const old = items.find((item) => item.id === id);
    if (!old) return refuse(`There is no item ${id}.`);
    if (old.worker === null) return refuse(`${id} has not been taken by anyone.`);
    if (old.worker !== worker) return refuse(`${id} belongs to another worker.`);

    const keyed = key !== undefined && key !== null;
    if (keyed && (typeof key !== 'string' || key === '')) {
      return refuse('The key of a report must be text and not empty.');
    }
    if (keyed && old.keys.includes(key)) return { ok: true, first: false };

    const finishes = outcome !== undefined && outcome !== null;
    if (finishes && outcome !== 'done' && outcome !== 'failed') {
      return refuse('The outcome must be done or failed.');
    }
    if (text !== undefined && text !== null && typeof text !== 'string') {
      return refuse('The text of a report must be text.');
    }
    // A silent command may finish without a word, but a report must say something.
    if (!isText(text) && !finishes) return refuse('A report needs a text or an outcome.');

    replace(items, old, {
      ...old,
      status: finishes && old.status === 'taken' ? outcome : old.status,
      messages: isText(text)
        ? [...old.messages, { text: hideSecrets(text), at: now() }]
        : old.messages,
      keys: keyed ? [...old.keys, key] : old.keys,
    });
    return { ok: true, first: true };
  }

  function cancel(id) {
    const items = current();
    const old = items.find((item) => item.id === id);
    if (!old) return refuse(`There is no item ${id}.`);
    if (old.status !== 'waiting') {
      return refuse(`${id} cannot be cancelled because it is already ${old.status}.`);
    }
    replace(items, old, { ...old, status: 'cancelled' });
    return { ok: true };
  }

  function all() {
    return current().map(show);
  }

  return { add, poll, take, report, cancel, all };
}
