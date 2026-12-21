// queue.mjs
const LIFETIME = 24 * 60 * 60 * 1000;
const OUTCOMES = ['done', 'failed'];

// Things that look like credentials. Where a pattern has a group, the group is
// the harmless lead-in and is kept. Hiding too much is better than too little.
const SECRETS = [
  /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]{0,40}PRIVATE KEY-----|$)/g,
  /gh[pousr]_[A-Za-z0-9_]+/g,
  /github_pat_[A-Za-z0-9_]+/g,
  /glpat-[\w-]{10,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bsk-[\w-]{16,}/g,
  /\b[rs]k_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bxox[a-z]-[\w-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[\w-]{30,}/g,
  /\beyJ[\w-]{8,}\.[\w-]+\.[\w-]*/g,
  /(\bauthorization["']?\s*[:=]\s*["']?(?:(?:basic|bearer|token)\s+)?)[^\s"']+/gi,
  /(\bbearer\s+)[\w.~+/=-]{16,}/gi,
  /(\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s:@/]{0,200}:)[^\s@/]+(?=@)/gi,
  /((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)["']?\s*[:=]\s*)(?:"[^"\n]+"|'[^'\n]+'|[^\s"',;]{6,})/gi,
];

function hideSecrets(text) {
  return SECRETS.reduce(
    (safe, pattern) => safe.replace(pattern, (match, lead) => `${typeof lead === 'string' ? lead : ''}[hidden]`),
    text,
  );
}

const refuse = (reason) => ({ ok: false, reason });
const isBlank = (value) => typeof value !== 'string' || value.trim() === '';

// The keys already used are private bookkeeping, not part of an item.
function present({ keys, ...item }) {
  return structuredClone(item);
}

export function createQueue({ store, now = Date.now }) {
  let state = store.get('queue') ?? { last: 0, items: [] };

  // Memory changes only after the disk has, so a failed write alters nothing.
  function save(next) {
    store.set('queue', next);
    state = next;
  }

  function replace(item) {
    save({ ...state, items: state.items.map((old) => (old.id === item.id ? item : old)) });
  }

  function expireOld() {
    const cutoff = now() - LIFETIME;
    const isDue = (item) => item.status === 'waiting' && item.created <= cutoff;
    if (!state.items.some(isDue)) return;
    save({
      ...state,
      items: state.items.map((item) => (isDue(item) ? { ...item, status: 'expired' } : item)),
    });
  }

  function find(id) {
    expireOld();
    return state.items.find((item) => item.id === id);
  }

  function add({ task, prompt } = {}) {
    if (isBlank(task)) return refuse('A queued item needs the ID of its task.');
    if (isBlank(prompt)) return refuse('A queued item needs a prompt.');
    expireOld();
    const active = state.items.find(
      (item) => item.task === task && (item.status === 'waiting' || item.status === 'taken'),
    );
    if (active) return refuse(`${task} already has an item that is ${active.status}: ${active.id}.`);

    const number = state.last + 1;
    const item = {
      id: `Q-${number}`,
      task,
      prompt,
      status: 'waiting',
      worker: null,
      messages: [],
      created: now(),
      keys: [],
    };
    save({ last: number, items: [...state.items, item] });
    return { ok: true, id: item.id };
  }

  function poll() {
    expireOld();
    return state.items.filter((item) => item.status === 'waiting').map(present);
  }

  function take(id, worker) {
    if (isBlank(worker)) return refuse('A worker needs a name to take an item.');
    const item = find(id);
    if (!item) return refuse(`There is no item ${id}.`);
    if (item.status !== 'waiting') return refuse(`${id} cannot be taken: it is ${item.status}.`);
    const taken = { ...item, status: 'taken', worker };
    replace(taken);
    return { ok: true, item: present(taken) };
  }

  function report(id, worker, details) {
    const text = details?.text ?? undefined;
    const outcome = details?.outcome ?? undefined;
    const key = details?.key ?? undefined;

    const item = find(id);
    if (!item) return refuse(`There is no item ${id}.`);
    if (item.worker === null) return refuse(`${id} has not been taken: it is ${item.status}.`);
    if (item.worker !== worker) return refuse(`${id} belongs to another worker.`);
    if (key !== undefined && typeof key !== 'string') return refuse('A report key must be text.');
    if (key !== undefined && item.keys.includes(key)) return { ok: true, first: false };
    if (text !== undefined && typeof text !== 'string') return refuse('The text of a report must be text.');
    if (outcome !== undefined && !OUTCOMES.includes(outcome)) {
      return refuse('An outcome must be "done" or "failed".');
    }
    if (text === undefined && outcome === undefined) return refuse('A report needs a text or an outcome.');

    replace({
      ...item,
      status: item.status === 'taken' && outcome ? outcome : item.status,
      messages: text === undefined
        ? item.messages
        : [...item.messages, { text: hideSecrets(text), at: now() }],
      keys: key === undefined ? item.keys : [...item.keys, key],
    });
    return { ok: true, first: true };
  }

  function cancel(id) {
    const item = find(id);
    if (!item) return refuse(`There is no item ${id}.`);
    if (item.status !== 'waiting') return refuse(`${id} cannot be cancelled: it is ${item.status}.`);
    replace({ ...item, status: 'cancelled' });
    return { ok: true };
  }

  function all() {
    expireOld();
    return state.items.map(present);
  }

  return { add, poll, take, report, cancel, all };
}
