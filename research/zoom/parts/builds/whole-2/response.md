Harbour is seven modules in one folder, using only Node.js built-ins. I had no way to run code here, so none of it has been run or tested.

```js
// store.mjs
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

// Makes a folder's own entries durable. Windows cannot sync a folder.
function syncFolder(path) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function openStore(dir) {
  const folder = resolve(dir);
  const firstMade = mkdirSync(folder, { recursive: true });
  if (firstMade) {
    // Every folder just created must itself survive a power cut.
    const top = dirname(resolve(firstMade));
    let path = folder;
    while (path !== top && path !== dirname(path)) {
      path = dirname(path);
      syncFolder(path);
    }
  }

  function fileFor(name) {
    if (typeof name !== 'string' || !/^[a-z]+$/.test(name)) {
      throw new TypeError(`A store name must be a lowercase word, not ${JSON.stringify(name)}.`);
    }
    return join(folder, `${name}.json`);
  }

  function get(name) {
    const file = fileFor(name);
    let text;
    try {
      text = readFileSync(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`The stored file ${file} is damaged: it is not valid JSON.`, { cause: error });
    }
  }

  function set(name, value) {
    const file = fileFor(name);
    const text = JSON.stringify(value);
    if (text === undefined) throw new TypeError(`The value for "${name}" cannot be held as JSON.`);

    // Write beside the old file, then swap: a reader sees all of one or all of the other.
    const draft = `${file}.tmp`;
    const fd = openSync(draft, 'w', 0o600);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(draft, file);
    syncFolder(folder);
  }

  return { get, set };
}
```

```js
// tasks.mjs
const FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const STATUSES = ['todo', 'doing', 'done', 'dropped'];

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const isOver = (task) => task.status === 'done' || task.status === 'dropped';

// Would this task have to wait for itself?
//
// Each task has two moments: "s:" when it may start and "f:" when it is finished.
// It may start once its needs are finished and its parent may start (a child
// inherits what its ancestors wait for). It is finished once it has started and
// its children are finished. A loop through either moment can never be resolved.
function waitsOnItself(tasks, id) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map();
  for (const task of tasks) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  function comesBefore(moment) {
    const task = byId.get(moment.slice(2));
    if (moment.startsWith('s:')) {
      const before = task.needs.map((need) => `f:${need}`);
      if (task.parent !== null) before.push(`s:${task.parent}`);
      return before;
    }
    return [`s:${task.id}`, ...(children.get(task.id) ?? []).map((child) => `f:${child}`)];
  }

  return [`s:${id}`, `f:${id}`].some((goal) => {
    const seen = new Set();
    const stack = comesBefore(goal);
    while (stack.length > 0) {
      const moment = stack.pop();
      if (moment === goal) return true;
      if (seen.has(moment)) continue;
      seen.add(moment);
      for (const earlier of comesBefore(moment)) stack.push(earlier);
    }
    return false;
  });
}

export function createTasks({ store, now = Date.now }) {
  let state = store.get('tasks') ?? { next: 1, tasks: [] };
  let byId = new Map(state.tasks.map((task) => [task.id, task]));

  // Disk first: if the write fails, memory still matches what is stored.
  function commit(next) {
    store.set('tasks', next);
    state = next;
    byId = new Map(state.tasks.map((task) => [task.id, task]));
  }

  // Checks each field by itself and fills in what null stands for.
  function check(fields, allowed) {
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
      return refuse('The fields of a task must be given as an object.');
    }
    const values = {};
    for (const [name, value] of Object.entries(fields)) {
      if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set.`);
      if (value === undefined) continue;

      if (name === 'title') {
        if (typeof value !== 'string' || value.trim() === '') {
          return refuse('The title must not be blank.');
        }
        values.title = value;
      } else if (name === 'description') {
        if (value !== null && typeof value !== 'string') {
          return refuse('The description must be text.');
        }
        values.description = value ?? '';
      } else if (name === 'parent') {
        if (value !== null && !byId.has(value)) return refuse(`The parent ${value} does not exist.`);
        values.parent = value;
      } else if (name === 'needs') {
        if (value !== null && !Array.isArray(value)) {
          return refuse('What a task needs must be a list of task IDs.');
        }
        const needs = [...new Set(value ?? [])];
        const missing = needs.findIndex((need) => !byId.has(need));
        if (missing !== -1) return refuse(`The needed task ${needs[missing]} does not exist.`);
        values.needs = needs;
      } else if (name === 'priority') {
        const priority = value ?? 3;
        if (!Number.isInteger(priority) || priority < 1 || priority > 4) {
          return refuse('The priority must be 1, 2, 3 or 4.');
        }
        values.priority = priority;
      } else if (name === 'status') {
        if (!STATUSES.includes(value)) {
          return refuse('The status must be todo, doing, done or dropped.');
        }
        values.status = value;
      }
    }
    return { ok: true, values };
  }

  function isOwnAncestor(id, parent) {
    for (let at = parent; at !== null; at = byId.get(at).parent) {
      if (at === id) return true;
    }
    return false;
  }

  function add(fields = {}) {
    const checked = check(fields, FIELDS);
    if (!checked.ok) return checked;
    if (checked.values.title === undefined) return refuse('A task needs a title.');

    const id = `T-${state.next}`;
    const { title, description = '', parent = null, needs = [], priority = 3 } = checked.values;
    const task = {
      id, title, description, parent, needs, priority, status: 'todo', created: now(),
    };
    const tasks = [...state.tasks, task];
    if (parent !== null && needs.length > 0 && waitsOnItself(tasks, id)) {
      return refuse('The new task would end up waiting on itself.');
    }
    commit({ next: state.next + 1, tasks });
    return { ok: true, id };
  }

  function update(id, changes = {}) {
    const old = byId.get(id);
    if (!old) return refuse(`There is no task ${id}.`);
    const checked = check(changes, [...FIELDS, 'status']);
    if (!checked.ok) return checked;
    const { values } = checked;
    if (Object.keys(values).length === 0) return { ok: true };

    if (values.parent !== undefined && isOwnAncestor(id, values.parent)) {
      return refuse(`${id} would become its own ancestor.`);
    }
    const tasks = state.tasks.map((task) => (task === old ? { ...old, ...values } : task));
    if ((values.parent !== undefined || values.needs !== undefined) && waitsOnItself(tasks, id)) {
      return refuse(`${id} would end up waiting on itself.`);
    }
    if (values.status === 'done' && old.status !== 'done') {
      const child = state.tasks.find((task) => task.parent === id && isOpen(task));
      if (child) return refuse(`${id} cannot be done while its child ${child.id} is unfinished.`);
    }
    commit({ ...state, tasks });
    return { ok: true };
  }

  function get(id) {
    const task = byId.get(id);
    return task ? structuredClone(task) : null;
  }

  function all() {
    return structuredClone(state.tasks);
  }

  function ready() {
    const haveOpenChildren = new Set(state.tasks.filter(isOpen).map((task) => task.parent));

    function canStart(task) {
      if (task.status !== 'todo' || haveOpenChildren.has(task.id)) return false;
      for (let at = task; at; at = byId.get(at.parent)) {
        if (!at.needs.every((need) => isOver(byId.get(need)))) return false;
      }
      return true;
    }

    // Tasks are held oldest first and the sort is stable, so age breaks ties.
    return structuredClone(
      state.tasks.filter(canStart).sort((a, b) => a.priority - b.priority),
    );
  }

  return { add, update, get, all, ready };
}
```

```js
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
```

```js
// prompts.mjs
const CLOSING = 'When you finish, say in one line what changed.';

// Everything a reader might treat as the end of a line.
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// A title stays on its own line, whatever was typed into it.
function nameOf(task) {
  return `${task.id} ${task.title.replace(/[\s\u0085]+/g, ' ').trim()}`;
}

function quote(text) {
  return text.split(LINE_BREAK).map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
}

function section(heading, tasks) {
  return `## ${heading}\n\n${tasks.map((task) => `- ${nameOf(task)}`).join('\n')}`;
}

export function writePrompt({ task, ancestors = [], needed = [] }) {
  const done = needed.filter((each) => each.status === 'done');
  const blocks = [`# ${nameOf(task)}`];
  if (task.description.trim() !== '') blocks.push(quote(task.description));
  if (ancestors.length > 0) blocks.push(section('Part of', ancestors));
  if (done.length > 0) blocks.push(section('Already done', done));
  blocks.push(CLOSING);
  return blocks.join('\n\n');
}
```

```js
// page.mjs
const MARKS = { todo: '○', doing: '◐', done: '✓', dropped: '✕' };

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text) => String(text).replace(/[&<>"']/g, (character) => ESCAPES[character]);

const STYLE = `
:root { color-scheme: light dark; }
body {
  margin: 0 auto; padding: 1rem; max-width: 60rem;
  font: 15px/1.5 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
  color: #222; background: #fbfbf9;
}
h1 { margin: 0; font-size: 1em; }
header { margin-bottom: 1.5rem; }
.quiet, .note, .tree { color: #6a6a66; }
.tasks { overflow-x: auto; }
.row { display: flex; }
.tree { flex: none; white-space: pre; }
.what { flex: 1; min-width: 14rem; overflow-wrap: anywhere; }
.title { unicode-bidi: isolate; }
.over .title { color: #6a6a66; }
.doing .mark { color: #9a6700; }
.done .mark { color: #2b7a3d; }
.note {
  display: block; max-height: 6em; overflow-y: auto;
  white-space: pre-wrap; unicode-bidi: isolate;
}
.bad { color: #b3261e; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (min-width: 45rem) {
  .what.noted { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
}
@media (prefers-color-scheme: dark) {
  body { color: #d8d8d2; background: #161615; }
  .quiet, .note, .tree, .over .title { color: #92928c; }
  .doing .mark { color: #e0b050; }
  .done .mark { color: #7cc08a; }
  .bad { color: #f08a80; }
}
`;

function age(milliseconds) {
  const minutes = Math.floor(milliseconds / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

// Tasks in the order they are drawn, each with the lines that lead to it.
function layOut(tasks) {
  const known = new Set(tasks.map((task) => task.id));
  const children = new Map();
  const roots = [];
  for (const task of tasks) {
    if (task.parent === null || !known.has(task.parent)) {
      roots.push(task);
    } else {
      if (!children.has(task.parent)) children.set(task.parent, []);
      children.get(task.parent).push(task);
    }
  }

  const rows = [];
  const stack = roots.map((task) => ({ task, lines: '', below: '' })).reverse();
  while (stack.length > 0) {
    const row = stack.pop();
    rows.push(row);
    const under = children.get(row.task.id) ?? [];
    for (let i = under.length - 1; i >= 0; i -= 1) {
      const last = i === under.length - 1;
      stack.push({
        task: under[i],
        lines: row.below + (last ? '└─ ' : '├─ '),
        below: row.below + (last ? '   ' : '│  '),
      });
    }
  }
  return rows;
}

// What the most recent item has to say, or where it stands if it is silent.
function noteFor(item, time) {
  if (!item) return '';
  const message = item.messages.at(-1);
  const failed = item.status === 'failed';
  let words = '';
  if (message) words = `${escape(message.text.trim())} <span class="quiet">(${age(time - message.at)})</span>`;
  else if (item.status === 'waiting') words = 'waiting for a worker';
  else if (item.status === 'taken') words = `with ${escape(item.worker)}`;
  else if (item.status === 'expired') words = 'expired before a worker took it';

  if (failed) words = `<span class="bad">failed${words ? ':' : ''}</span>${words ? ` ${words}` : ''}`;
  return words && `<span class="note">${words}</span>`;
}

function renderRow({ task, lines }, item, time) {
  const note = noteFor(item, time);
  const over = task.status === 'done' || task.status === 'dropped' ? ' over' : '';
  const tree = lines && `<span class="tree" aria-hidden="true">${lines}</span>`;
  const mark = `<span class="mark" role="img" aria-label="${escape(task.status)}">${MARKS[task.status]}</span>`;
  return `<div class="row ${escape(task.status)}${over}">${tree}`
    + `<div class="what${note ? ' noted' : ''}"><span>${mark} <span class="quiet">${escape(task.id)}</span> `
    + `<span class="title">${escape(task.title)}</span></span> ${note}</div></div>`;
}

const EMPTY = `<p>No tasks yet. Add one from a terminal, with your own port and token:</p>
<pre>curl 127.0.0.1:PORT/api/tasks \\
  -H 'Authorization: Bearer TOKEN' \\
  -d '{"title": "My first task"}'</pre>`;

export function renderPage({ tasks, items, now = Date.now }) {
  const time = typeof now === 'function' ? now() : now;

  // Items come oldest first, so the last one seen for a task is its latest.
  const latest = new Map(items.map((item) => [item.task, item]));
  const counts = Object.keys(MARKS)
    .map((status) => [tasks.filter((task) => task.status === status).length, status])
    .filter(([count]) => count > 0)
    .map(([count, status]) => `${count} ${status}`)
    .join(' · ');
  const body = tasks.length === 0
    ? EMPTY
    : `<div class="tasks">\n${layOut(tasks)
      .map((row) => renderRow(row, latest.get(row.task.id), time))
      .join('\n')}\n</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta http-equiv="refresh" content="10">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harbour</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Harbour</h1>
${counts && `<div class="quiet">${counts}</div>`}
</header>
<main>
${body}
</main>
</body>
</html>
`;
}
```

```js
// server.mjs
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { createQueue } from './queue.mjs';
import { writePrompt } from './prompts.mjs';
import { renderPage } from './page.mjs';

const MAX_BODY = 1024 * 1024;
const CLOSE_GRACE = 1000;

// An answer other than success, thrown from wherever it is discovered.
class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const digest = (text) => createHash('sha256').update(text).digest();

// Turns a part's refusal into an answer, and passes success through.
function accepted(result) {
  if (!result.ok) throw new Refusal(409, result.reason);
  return result;
}

async function readBody(req, { optional = false } = {}) {
  const chunks = [];
  let size = 0;
  // An oversized body is read to its end but not kept: answering sooner would
  // cut the connection before the client could see the 413.
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
    else chunks.length = 0;
  }
  if (size > MAX_BODY) throw new Refusal(413, 'The body is larger than 1 MB.');
  if (size === 0 && optional) return {};

  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Refusal(400, 'The body is not valid JSON.');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new Refusal(400, 'The body must be a JSON object.');
  }
  return body;
}

function send(res, status, type, text, headers = {}) {
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

const sendJson = (res, status, value) => send(res, status, 'application/json', JSON.stringify(value));

export async function start({ dir, port = 4000, token, now = Date.now }) {
  if (typeof token !== 'string' || token === '') throw new TypeError('Harbour needs a token to start.');

  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });
  const expected = digest(token);

  const findItem = (id) => queue.all().find((item) => item.id === id);

  function requireTask(id) {
    const task = tasks.get(id);
    if (!task) throw new Refusal(404, 'There is no such task.');
    return task;
  }

  function requireItem(id) {
    const item = findItem(id);
    if (!item) throw new Refusal(404, 'There is no such item.');
    return item;
  }

  // Moving an item and moving its task are two writes. A note is stored before
  // the first, so that a crash between them is made good at the next start.
  // Only a change in the item's status moves the task, which is why repeated
  // and late reports leave it alone.
  function settle() {
    const note = store.get('follow');
    if (!note) return;
    const item = findItem(note.id);
    if (item && item.status !== note.before) moveTask(item);
    store.set('follow', null);
  }

  function moveTask({ task: id, status }) {
    const task = tasks.get(id);
    if (!task) return;
    if (status === 'taken') {
      tasks.update(id, { status: 'doing' });
    } else if (status === 'done') {
      // Refused if children were added meanwhile. The task then goes back to
      // todo, to be picked up again once they are finished.
      if (!tasks.update(id, { status: 'done' }).ok) tasks.update(id, { status: 'todo' });
    } else if (status === 'failed' && task.status === 'doing') {
      tasks.update(id, { status: 'todo' });
    }
  }

  function moveItem(id, action) {
    settle();
    store.set('follow', { id, before: requireItem(id).status });
    const result = action();
    settle();
    return accepted(result);
  }

  function promptFor(task) {
    const ancestors = [];
    for (let at = tasks.get(task.parent); at; at = tasks.get(at.parent)) ancestors.unshift(at);
    // A task also waits for whatever its ancestors need.
    const needs = new Set([task, ...ancestors].flatMap((each) => each.needs));
    const needed = [...needs].map((id) => tasks.get(id)).filter((each) => each.status === 'done');
    return writePrompt({ task, ancestors, needed });
  }

  function chooseTask(wanted) {
    const ready = tasks.ready();
    if (wanted !== undefined && wanted !== null) {
      requireTask(wanted);
      const task = ready.find((each) => each.id === wanted);
      if (!task) throw new Refusal(409, `${wanted} is not ready to start.`);
      return task;
    }
    const busy = new Set(queue.all()
      .filter((item) => item.status === 'waiting' || item.status === 'taken')
      .map((item) => item.task));
    const task = ready.find((each) => !busy.has(each.id));
    if (!task) throw new Refusal(409, 'No task is ready to dispatch.');
    return task;
  }

  function changeTask(id, changes) {
    requireTask(id);
    accepted(tasks.update(id, changes));
    // Nobody should start on work that a person has just closed.
    if (changes.status === 'done' || changes.status === 'dropped') {
      const waiting = queue.poll().find((item) => item.task === id);
      if (waiting) queue.cancel(waiting.id);
    }
    return { ok: true };
  }

  const routes = [
    ['GET', /^\/api\/tasks$/, () => ({ tasks: tasks.all() })],
    ['POST', /^\/api\/tasks$/, async (req) => {
      const { id } = accepted(tasks.add(await readBody(req)));
      return { id };
    }],
    ['PATCH', /^\/api\/tasks\/([^/]+)$/, async (req, id) => changeTask(id, await readBody(req))],
    ['GET', /^\/api\/ready$/, () => ({ tasks: tasks.ready() })],
    ['POST', /^\/api\/dispatch$/, async (req) => {
      const body = await readBody(req, { optional: true });
      const task = chooseTask(body.task);
      const { id } = accepted(queue.add({ task: task.id, prompt: promptFor(task) }));
      return { id, task: task.id };
    }],
    ['GET', /^\/api\/queue$/, () => ({ items: queue.poll() })],
    ['POST', /^\/api\/queue\/([^/]+)\/take$/, async (req, id) => {
      const { worker } = await readBody(req);
      const { item } = moveItem(id, () => queue.take(id, worker));
      return { item };
    }],
    ['POST', /^\/api\/queue\/([^/]+)\/report$/, async (req, id) => {
      const { worker, text, outcome, key } = await readBody(req);
      moveItem(id, () => queue.report(id, worker, { text, outcome, key }));
      return { ok: true };
    }],
    ['POST', /^\/api\/queue\/([^/]+)\/cancel$/, async (req, id) => {
      await readBody(req, { optional: true });
      requireItem(id);
      accepted(queue.cancel(id));
      return { ok: true };
    }],
  ];

  function hasToken(req) {
    const given = /^Bearer +(.+)$/i.exec(req.headers.authorization ?? '');
    return given !== null && timingSafeEqual(digest(given[1]), expected);
  }

  async function answer(req, res) {
    // A web page elsewhere can point its own name at this machine; its Host gives it away.
    if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.headers.host ?? '')) {
      throw new Refusal(403, 'Harbour only answers to 127.0.0.1 and localhost.');
    }
    const path = req.url.split('?')[0];

    if (path === '/' && req.method === 'GET') {
      const html = renderPage({ tasks: tasks.all(), items: queue.all(), now: now() });
      send(res, 200, 'text/html', html, {
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      });
      return;
    }
    if (path.startsWith('/api/') && !hasToken(req)) {
      throw new Refusal(401, 'The token is missing or wrong.');
    }
    for (const [method, pattern, handle] of routes) {
      const match = method === req.method && pattern.exec(path);
      if (match) {
        sendJson(res, 200, await handle(req, match[1]));
        return;
      }
    }
    throw new Refusal(404, 'There is nothing at this address.');
  }

  settle();

  const server = createServer((req, res) => {
    answer(req, res).catch((error) => {
      if (res.headersSent || res.destroyed) {
        res.destroy();
      } else if (error instanceof Refusal) {
        sendJson(res, error.status, { error: error.message });
      } else {
        console.error(error);
        sendJson(res, 500, { error: 'Something went wrong.' });
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  let closing;
  function close() {
    closing ??= new Promise((resolve, reject) => {
      // Let requests in progress finish, but do not wait on them for ever.
      const timer = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE);
      server.close((error) => {
        clearTimeout(timer);
        if (error) reject(error);
        else resolve();
      });
      server.closeIdleConnections();
    });
    return closing;
  }

  return { url: `http://127.0.0.1:${server.address().port}`, close };
}
```

```js
// worker.mjs
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const MAX_TEXT = 2000;
const RETRIES = 5;
const RETRY_PAUSE = 500;
const REQUEST_TIMEOUT = 30000;
const KEPT_OUTPUT = 64 * 1024;

const SECRET_START = /gh[pousr]_|github_pat_|glpat-|xox|xapp-|[srp]k[-_]|whsec_|npm_|hf_|pypi-|AKIA|ASIA|AIza|eyJ|:\/\/|password|passwd|secret|token|key/i;

// The end of the text. Harbour hides credentials by how they begin, so if the
// cut falls inside something that looks like one, the rest of it goes too.
function lastPart(text) {
  if (text.length <= MAX_TEXT) return text;
  const cut = text.length - MAX_TEXT;
  let start = cut;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  let part = text.slice(cut);
  if (SECRET_START.test(text.slice(start, cut + 12).split(/\s/)[0]) && start < cut) {
    part = part.replace(/^\S+/, '');
  }
  return part.replace(/^[\uDC00-\uDFFF]/, ''); // half of a split character
}

export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  const base = url.replace(/\/+$/, '');

  async function call(method, path, body) {
    const response = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const text = await response.text();
    let data = {};
    try {
      data = JSON.parse(text) ?? {};
    } catch {
      // Not from Harbour; the status says enough.
    }
    return { status: response.status, data };
  }

  function unexpected(doing, { status, data }) {
    const error = new Error(`Could not ${doing}: ${data.error ?? 'no reason given'} (${status})`);
    // Trouble inside the server may pass. A wrong token or address will not.
    error.lasting = status < 500;
    return error;
  }

  async function take(id) {
    const answer = await call('POST', `/api/queue/${encodeURIComponent(id)}/take`, { worker: name });
    if (answer.status === 200) return answer.data.item;
    if (answer.status === 409 || answer.status === 404) return null; // someone else was first
    throw unexpected(`take ${id}`, answer);
  }

  async function perform(prompt) {
    try {
      const result = await run(prompt);
      return { outcome: result?.ok ? 'done' : 'failed', text: String(result?.text ?? '') };
    } catch (error) {
      return { outcome: 'failed', text: String(error?.message ?? error) };
    }
  }

  // Never throws: the work is done, and must not be done again.
  async function deliver(id, { outcome, text }) {
    const report = { worker: name, text: lastPart(text), outcome, key: randomUUID() };
    let problem;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(RETRY_PAUSE);
      try {
        const answer = await call('POST', `/api/queue/${encodeURIComponent(id)}/report`, report);
        if (answer.status === 200) return;
        problem = unexpected(`report on ${id}`, answer);
        if (problem.lasting) break;
      } catch (error) {
        problem = error;
      }
    }
    console.error(`The report on ${id} (${outcome}) was not delivered. ${problem.message}`);
  }

  async function handleWaiting() {
    const answer = await call('GET', '/api/queue');
    if (answer.status !== 200) throw unexpected('read the queue', answer);
    let count = 0;
    for (const { id } of answer.data.items) {
      const item = await take(id);
      if (!item) continue;
      await deliver(id, await perform(item.prompt));
      count += 1;
    }
    return count;
  }

  if (once) return handleWaiting();

  for (;;) {
    try {
      await handleWaiting();
    } catch (error) {
      if (error.lasting) throw error;
      console.error(`${error.message}. Trying again in ${pause} ms.`);
    }
    await sleep(pause);
  }
}

// Makes a `run` that hands the prompt to a command on standard input.
function commandRunner(command, args) {
  // The command does the work; it has no need for Harbour's token.
  const { HARBOUR_TOKEN, ...env } = process.env;

  return (prompt) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'pipe' });
    const printed = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8');
      child[stream].on('data', (chunk) => {
        printed[stream] = (printed[stream] + chunk).slice(-KEPT_OUTPUT);
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const ok = code === 0;
      const out = printed.stdout.trim();
      const err = printed.stderr.trim();
      // Standard error is mostly chatter, until something goes wrong.
      let text = ok ? out || err : [out, err].filter(Boolean).join('\n');
      if (!ok && !text) {
        text = signal ? `The command was stopped by ${signal}.` : `The command exited with code ${code}.`;
      }
      resolve({ ok, text });
    });
    child.stdin.on('error', () => {}); // a command may finish without reading its prompt
    child.stdin.end(prompt);
  });
}

function isCommand() {
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const once = args[0] === '--once';
  if (once) args.shift();
  const [url, name, command, ...rest] = args;
  const token = process.env.HARBOUR_TOKEN;

  if (!url || !name || !command) {
    console.error('Usage: node worker.mjs [--once] URL NAME COMMAND [ARGS...]');
    process.exitCode = 2;
    return;
  }
  if (!token) {
    console.error('Set HARBOUR_TOKEN to the token Harbour was started with.');
    process.exitCode = 2;
    return;
  }
  try {
    const count = await work({ url, token, name, once, run: commandRunner(command, rest) });
    console.log(`Handled ${count} ${count === 1 ? 'item' : 'items'}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (isCommand()) await main();
```

The definition gives the server no command of its own, so start it like this:

```sh
HARBOUR_TOKEN=choose-one node -e "import('./server.mjs').then(m => m.start({ dir: './data', port: 4000, token: process.env.HARBOUR_TOKEN })).then(h => console.log(h.url))"
```

These are the choices I made where the definition was open:

- **Waiting on itself:** a parent can't need its own child, and a child can't need its own parent. Either one would block both for good, so they are refused along with ordinary loops.
- **Closing a task by hand:** setting a task to `done` or `dropped` through the API also cancels its waiting item, so no worker starts on it.
- **Done with open children:** if a worker reports `done` but unfinished children were added meanwhile, the task goes back to `todo`. It becomes ready again once they finish.
- **Crash between two writes:** the server stores a small note before moving an item and its task, and finishes the move at the next start.
- **Unknown fields:** adding or changing a task with a field Harbour doesn't know is refused, so a typo isn't silently ignored.
- **Retries:** "try again up to 5 times" means one attempt plus five retries.
- **Token:** the worker doesn't pass `HARBOUR_TOKEN` to the command it runs.

One consequence of the rules as written is that if a worker dies after taking an item, that task can't be dispatched again. The item stays `taken`, and only a report under the same worker name releases it. You can send that by hand with outcome `failed`.