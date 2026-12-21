I haven't run any of this code, since I had no way to execute it here.

```js
// store.mjs
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const NAME = /^[a-z][a-z0-9]*([_-][a-z0-9]+)*$/;

// A rename or a new folder is only safe from a power cut once the folder
// holding it has been synced. Windows cannot open folders, so skip it there.
function syncFolder(path) {
  if (process.platform === 'win32') return;
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function makeFolder(path) {
  const made = mkdirSync(path, { recursive: true });
  if (!made) return;
  const first = resolve(made);
  for (let at = path; at !== dirname(at); at = dirname(at)) {
    syncFolder(dirname(at));
    if (at === first) break;
  }
}

export function openStore(dir) {
  const folder = resolve(dir);
  makeFolder(folder);

  function fileFor(name) {
    if (typeof name !== 'string' || !NAME.test(name)) {
      throw new TypeError(`A stored name must be lowercase words, not ${JSON.stringify(name)}.`);
    }
    return join(folder, `${name}.json`);
  }

  function get(name) {
    const file = fileFor(name);
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (cause) {
      throw new Error(`The stored file ${file} is damaged: it cannot be read as JSON.`, { cause });
    }
  }

  function set(name, value) {
    const file = fileFor(name);
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError(`The value for "${name}" cannot be stored as JSON.`);

    // Write beside the real file, then swap it in with one atomic rename.
    const draft = `${file}.tmp`;
    try {
      const fd = openSync(draft, 'w', 0o600);
      try {
        writeFileSync(fd, json);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(draft, file);
    } catch (error) {
      rmSync(draft, { force: true });
      throw error;
    }
    syncFolder(folder);
  }

  return { get, set };
}
```

```js
// tasks.mjs
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];

const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const refuse = (reason) => ({ ok: false, reason });

// Whether a task would wait on itself. Each task has two moments:
//   start  - waits for its needs to finish, and for all its ancestors wait for
//   finish - waits for its own start, and for its children to finish
// So a child that needs its parent, or a parent that needs its child, is a loop.
function waitsOnItself(id, byId) {
  const children = new Map();
  for (const task of byId.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  function waitsFor(node) {
    const [moment, taskId] = node.split(':');
    const task = byId.get(taskId);
    if (moment === 'start') {
      const nodes = task.needs.map((need) => `finish:${need}`);
      if (task.parent !== null) nodes.push(`start:${task.parent}`);
      return nodes;
    }
    return [`start:${taskId}`, ...(children.get(taskId) ?? []).map((child) => `finish:${child}`)];
  }

  function reachesItself(goal) {
    const seen = new Set();
    const left = waitsFor(goal);
    while (left.length > 0) {
      const node = left.pop();
      if (node === goal) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      left.push(...waitsFor(node));
    }
    return false;
  }

  return reachesItself(`start:${id}`) || reachesItself(`finish:${id}`);
}

// Copies the changes onto a task, turning null into the field's absent value.
function merge(task, changes, allowed) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    return refuse('The details of a task must be an object.');
  }
  const absent = { description: '', needs: [] };
  const next = { ...task };
  for (const [field, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if (!allowed.includes(field)) return refuse(`"${field}" is not something you can set here.`);
    next[field] = value ?? absent[field] ?? null;
  }
  return { ok: true, next };
}

// Says why `next` makes no sense, or returns null. `before` is null when adding.
function findProblem(next, before, byId) {
  if (typeof next.title !== 'string' || next.title.trim() === '') return 'A task needs a title.';
  if (typeof next.description !== 'string') return 'A description must be text.';
  if (!Number.isInteger(next.priority) || next.priority < 1 || next.priority > 4) {
    return 'Priority must be a whole number from 1 (urgent) to 4 (low).';
  }
  if (!STATUSES.includes(next.status)) return `Status must be one of ${STATUSES.join(', ')}.`;
  if (next.parent !== null && !byId.has(next.parent)) return `There is no task ${next.parent} to be the parent.`;
  if (!Array.isArray(next.needs)) return 'Needs must be a list of task IDs.';
  for (const need of next.needs) {
    if (!byId.has(need)) return `There is no task ${need} to need.`;
  }

  if (!before || next.parent !== before.parent || next.needs !== before.needs) {
    for (let at = next.parent; at !== null; at = byId.get(at).parent) {
      if (at === next.id) return 'A task cannot be its own ancestor.';
    }
    if (waitsOnItself(next.id, new Map(byId).set(next.id, next))) {
      return 'That would leave a task waiting on itself.';
    }
  }

  if (next.status === 'done' && before && before.status !== 'done') {
    const child = [...byId.values()].find((task) => task.parent === next.id && isOpen(task));
    if (child) return `${next.id} cannot be done while its child ${child.id} is ${child.status}.`;
  }
  return null;
}

export function createTasks({ store, now = Date.now }) {
  let state = store.get('tasks') ?? { last: 0, tasks: [] };
  let byId = new Map(state.tasks.map((task) => [task.id, task]));

  // Memory changes only after the disk has, so a failed write alters nothing.
  function save(next) {
    store.set('tasks', next);
    state = next;
    byId = new Map(next.tasks.map((task) => [task.id, task]));
  }

  function add(details) {
    const number = state.last + 1;
    const blank = {
      id: `T-${number}`,
      title: '',
      description: '',
      parent: null,
      needs: [],
      priority: 3,
      status: 'todo',
      created: now(),
    };
    const merged = merge(blank, details, ADD_FIELDS);
    if (!merged.ok) return merged;
    const problem = findProblem(merged.next, null, byId);
    if (problem) return refuse(problem);

    const task = { ...merged.next, needs: [...new Set(merged.next.needs)] };
    save({ last: number, tasks: [...state.tasks, task] });
    return { ok: true, id: task.id };
  }

  function update(id, changes) {
    const before = byId.get(id);
    if (!before) return refuse(`There is no task ${id}.`);
    const merged = merge(before, changes, UPDATE_FIELDS);
    if (!merged.ok) return merged;
    const problem = findProblem(merged.next, before, byId);
    if (problem) return refuse(problem);

    const task = { ...merged.next, needs: [...new Set(merged.next.needs)] };
    save({ ...state, tasks: state.tasks.map((old) => (old.id === id ? task : old)) });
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
    const withOpenChildren = new Set(state.tasks.filter(isOpen).map((task) => task.parent));

    function needsAreMet(task) {
      for (let at = task; at; at = byId.get(at.parent)) {
        if (at.needs.some((need) => isOpen(byId.get(need)))) return false;
      }
      return true;
    }

    // Tasks are held oldest first and the sort is stable, so age breaks ties.
    const startable = state.tasks
      .filter((task) => task.status === 'todo' && !withOpenChildren.has(task.id) && needsAreMet(task))
      .sort((a, b) => a.priority - b.priority);
    return structuredClone(startable);
  }

  return { add, update, get, all, ready };
}
```

```js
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
```

```js
// prompts.mjs
const CLOSING = 'When you finish, say in one line what changed.';

// Everything a reader might treat as the end of a line.
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// A title must stay on its line, or the rest of it could pose as the prompt.
function nameOf(task) {
  return `${task.id} ${task.title.replace(/[\s\u0085]+/g, ' ').trim()}`;
}

function quote(text) {
  return text
    .split(LINE_BREAK)
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

function section(heading, tasks) {
  return `## ${heading}\n\n${tasks.map((task) => `- ${nameOf(task)}`).join('\n')}`;
}

export function writePrompt({ task, ancestors = [], needed = [] }) {
  const done = needed.filter((other) => other.status === 'done');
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
const LONGEST_NOTE = 2000;

const STYLE = `
:root { color-scheme: light dark; --ink: #222; --quiet: #666; --paper: #fbfbf9; --bad: #a32020; }
@media (prefers-color-scheme: dark) {
  :root { --ink: #d6d6d0; --quiet: #96968f; --paper: #141513; --bad: #f08c80; }
}
body {
  margin: 0 auto; padding: 1rem; max-width: 60rem;
  color: var(--ink); background: var(--paper);
  font: 0.9375rem/1.5 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
}
h1 { margin: 0; font-size: 1em; }
header { margin-bottom: 1.5em; }
header p { margin: 0; color: var(--quiet); }
main { overflow-x: auto; }
.row { display: flex; }
.branch { flex: none; white-space: pre; color: var(--quiet); }
.body { flex: 1; min-width: 14ch; overflow-wrap: anywhere; unicode-bidi: isolate; }
.id, .note, .done .title, .dropped .title { color: var(--quiet); }
.dropped .title { text-decoration: line-through; }
.note { display: block; max-height: 4.5em; overflow-y: auto; white-space: pre-wrap; unicode-bidi: isolate; }
.failed { color: var(--bad); }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
`;

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ENTITIES[character]);
}

function age(from, to) {
  const minutes = Math.floor(Math.max(0, to - from) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function renderNote(item, time) {
  if (!item) return '';
  const failed = item.status === 'failed';
  const message = item.messages.findLast(({ text }) => text.trim() !== '');
  if (!message) return failed ? '<span class="note failed">failed</span>' : '';

  let text = message.text.trim();
  if (text.length > LONGEST_NOTE) text = `…${text.slice(-LONGEST_NOTE)}`;
  const when = age(message.at, time);
  return failed
    ? `<span class="note"><span class="failed">failed</span> ${when}: ${escape(text)}</span>`
    : `<span class="note">${when}: ${escape(text)}</span>`;
}

function renderTree(tasks, items, time) {
  const known = new Set(tasks.map((task) => task.id));
  const children = new Map();
  for (const task of tasks) {
    const parent = known.has(task.parent) ? task.parent : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(task);
  }
  // Items come oldest first, so the last one written for a task is the newest.
  const latest = new Map(items.map((item) => [item.task, item]));

  const rows = [];
  function addRow(task, branch, indent) {
    rows.push(
      `<div class="row ${escape(task.status)}">`
      + `<span class="branch">${branch}</span>`
      + '<span class="body">'
      + `<span class="mark" role="img" aria-label="${escape(task.status)}">${MARKS[task.status] ?? '?'}</span> `
      + `<span class="id">${escape(task.id)}</span> `
      + `<span class="title">${escape(task.title)}</span>`
      + renderNote(latest.get(task.id), time)
      + '</span></div>',
    );
    const below = children.get(task.id) ?? [];
    below.forEach((child, index) => {
      const last = index === below.length - 1;
      addRow(child, `${indent}${last ? '└─ ' : '├─ '}`, `${indent}${last ? '   ' : '│  '}`);
    });
  }
  for (const root of children.get(null) ?? []) addRow(root, '', '');
  return rows.join('\n');
}

const EMPTY = `<p>No tasks yet. Add one from a terminal:</p>
<pre>curl 127.0.0.1:PORT/api/tasks \\
  -H "Authorization: Bearer $HARBOUR_TOKEN" \\
  -d '{"title": "My first task"}'</pre>
<p>PORT is the number in this page’s address, and HARBOUR_TOKEN is the token Harbour was started with.</p>`;

function renderCounts(tasks) {
  return Object.entries(MARKS)
    .map(([status, mark]) => [mark, tasks.filter((task) => task.status === status).length, status])
    .filter(([, count]) => count > 0)
    .map(([mark, count, status]) => `${mark} ${count} ${status}`)
    .join(' · ');
}

export function renderPage({ tasks, items, now = Date.now }) {
  const time = typeof now === 'function' ? now() : now;
  const isEmpty = tasks.length === 0;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="10">
<title>Harbour</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Harbour</h1>
${isEmpty ? '' : `<p>${renderCounts(tasks)}</p>`}
</header>
<main>
${isEmpty ? EMPTY : renderTree(tasks, items, time)}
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

import { renderPage } from './page.mjs';
import { writePrompt } from './prompts.mjs';
import { createQueue } from './queue.mjs';
import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';

const MAX_BODY = 1024 * 1024;
// Read a little past the limit before answering, so that ordinary clients
// finish sending and get to see the 413 instead of a broken connection.
const MAX_DRAIN = 16 * MAX_BODY;
const CLOSE_GRACE = 2000;

const LOCAL_HOST = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;

// What a task becomes when its item reaches a status.
const TASK_STATUS = { taken: 'doing', done: 'done', failed: 'todo' };

const ok = (body) => ({ status: 200, body });
const refused = (reason) => ({ status: 409, body: { error: reason } });
const notFound = (what) => ({ status: 404, body: { error: `There is no ${what}.` } });
const badBody = { status: 400, body: { error: 'The body must be a JSON object.' } };

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else chunks.length = 0;
      if (size > MAX_DRAIN) resolve({ tooBig: true });
    });
    req.on('end', () => resolve(size > MAX_BODY ? { tooBig: true } : { bytes: Buffer.concat(chunks) }));
    req.on('error', () => resolve({ gone: true }));
    req.on('close', () => resolve({ gone: true }));
  });
}

function parseObject(bytes) {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function send(res, status, body, headers = {}) {
  const isPage = typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': isPage ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(isPage ? body : JSON.stringify(body));
}

function createHarbour({ dir, now }) {
  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });

  const findItem = (id) => queue.all().find((item) => item.id === id);

  // The queue and the tree are separate files, so a crash could land between
  // them. A note of the item about to change is stored first. Settling reads
  // the note and brings the task in line, now or when Harbour next starts.
  function settle() {
    const pending = store.get('pending');
    if (!pending) return;
    const item = findItem(pending.item);
    const status = item && item.status !== pending.was ? TASK_STATUS[item.status] : undefined;
    const task = status ? tasks.get(item.task) : null;
    if (task) {
      const putBack = () => {
        // If a person has since finished or dropped the task, that stands.
        if (task.status === 'doing') tasks.update(task.id, { status: 'todo' });
      };
      if (status === 'todo') putBack();
      // A task given new children meanwhile cannot be done yet. Put back, it
      // comes up again once they are finished.
      else if (!tasks.update(task.id, { status }).ok) putBack();
    }
    store.set('pending', null);
  }

  function changeItem(item, change) {
    store.set('pending', { item: item.id, was: item.status });
    const result = change();
    settle();
    return result;
  }

  function promptFor(task) {
    const ancestors = [];
    for (let at = tasks.get(task.parent); at; at = tasks.get(at.parent)) ancestors.unshift(at);
    const needs = new Set([task, ...ancestors].flatMap((each) => each.needs));
    return writePrompt({ task, ancestors, needed: [...needs].map((id) => tasks.get(id)) });
  }

  function addTask(body) {
    const result = tasks.add(body);
    return result.ok ? ok({ id: result.id }) : refused(result.reason);
  }

  function changeTask(body, id) {
    if (!tasks.get(id)) return notFound(`task ${id}`);
    const result = tasks.update(id, body);
    if (!result.ok) return refused(result.reason);
    // Nobody should pick up work that has just been called off or finished.
    if (body.status === 'done' || body.status === 'dropped') {
      for (const item of queue.poll()) {
        if (item.task === id) queue.cancel(item.id);
      }
    }
    return ok({ ok: true });
  }

  function dispatch(body) {
    const ready = tasks.ready();
    let task;
    if (body.task === undefined || body.task === null) {
      const busy = new Set(
        queue.all()
          .filter((item) => item.status === 'waiting' || item.status === 'taken')
          .map((item) => item.task),
      );
      task = ready.find(({ id }) => !busy.has(id));
      if (!task) return refused('Nothing is ready to dispatch.');
    } else {
      if (!tasks.get(body.task)) return notFound('such task');
      task = ready.find(({ id }) => id === body.task);
      if (!task) return refused(`${body.task} is not ready.`);
    }
    const result = queue.add({ task: task.id, prompt: promptFor(task) });
    return result.ok ? ok({ id: result.id, task: task.id }) : refused(result.reason);
  }

  function takeItem(body, id) {
    settle();
    const item = findItem(id);
    if (!item) return notFound(`item ${id}`);
    const result = changeItem(item, () => queue.take(id, body.worker));
    return result.ok ? ok({ item: result.item }) : refused(result.reason);
  }

  function reportItem(body, id) {
    settle();
    const item = findItem(id);
    if (!item) return notFound(`item ${id}`);
    const { worker, text, outcome, key } = body;
    const report = () => queue.report(id, worker, { text, outcome, key });
    // Only the first outcome of a taken item can move its task.
    const result = item.status === 'taken' && outcome ? changeItem(item, report) : report();
    return result.ok ? ok({ ok: true }) : refused(result.reason);
  }

  function cancelItem(body, id) {
    if (!findItem(id)) return notFound(`item ${id}`);
    const result = queue.cancel(id);
    return result.ok ? ok({ ok: true }) : refused(result.reason);
  }

  settle();

  return {
    page: () => renderPage({ tasks: tasks.all(), items: queue.all(), now: now() }),
    // `body` is "none", "optional" or "required".
    routes: [
      { method: 'GET', path: /^\/api\/tasks$/, body: 'none', run: () => ok({ tasks: tasks.all() }) },
      { method: 'POST', path: /^\/api\/tasks$/, body: 'required', run: addTask },
      { method: 'PATCH', path: /^\/api\/tasks\/([^/]+)$/, body: 'required', run: changeTask },
      { method: 'GET', path: /^\/api\/ready$/, body: 'none', run: () => ok({ tasks: tasks.ready() }) },
      { method: 'POST', path: /^\/api\/dispatch$/, body: 'optional', run: dispatch },
      { method: 'GET', path: /^\/api\/queue$/, body: 'none', run: () => ok({ items: queue.poll() }) },
      { method: 'POST', path: /^\/api\/queue\/([^/]+)\/take$/, body: 'required', run: takeItem },
      { method: 'POST', path: /^\/api\/queue\/([^/]+)\/report$/, body: 'required', run: reportItem },
      { method: 'POST', path: /^\/api\/queue\/([^/]+)\/cancel$/, body: 'optional', run: cancelItem },
    ],
  };
}

export async function start({ dir, port = 4000, token, now = Date.now }) {
  if (typeof token !== 'string' || token.trim() === '') throw new TypeError('Harbour needs a token to start.');

  const harbour = createHarbour({ dir, now });
  const digest = (text) => createHash('sha256').update(text).digest();
  const expected = digest(token);

  function isAllowed(req) {
    const given = /^Bearer +(.+)$/i.exec(req.headers.authorization ?? '');
    return given !== null && timingSafeEqual(digest(given[1]), expected);
  }

  async function handle(req, res) {
    if (!LOCAL_HOST.test(req.headers.host ?? '')) {
      return send(res, 403, { error: 'Harbour only answers to 127.0.0.1 or localhost.' });
    }

    const path = req.url.split('?')[0];
    if (path === '/' && req.method === 'GET') {
      return send(res, 200, harbour.page(), {
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      });
    }
    if (path.startsWith('/api/') && !isAllowed(req)) {
      return send(res, 401, { error: 'The token is missing or wrong.' }, { 'WWW-Authenticate': 'Bearer' });
    }

    const route = harbour.routes.find((each) => each.method === req.method && each.path.test(path));
    if (!route) return send(res, 404, { error: 'There is nothing at this address.' });

    let body = {};
    if (route.body !== 'none') {
      const read = await readBody(req);
      if (read.gone) return undefined;
      if (read.tooBig) {
        return send(res, 413, { error: 'The body is over 1 MB.' }, { Connection: 'close' });
      }
      if (read.bytes.length > 0 || route.body === 'required') body = parseObject(read.bytes);
      if (body === null) return send(res, badBody.status, badBody.body);
    }

    const answer = route.run(body, route.path.exec(path)[1]);
    return send(res, answer.status, answer.body);
  }

  // Without a Host header Node would answer 400 itself; Harbour answers 403.
  const server = createServer({ requireHostHeader: false }, (req, res) => {
    handle(req, res).catch((error) => {
      console.error(error);
      if (res.headersSent) res.destroy();
      else send(res, 500, { error: 'Something went wrong inside Harbour.' });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  function close() {
    return new Promise((resolve) => {
      // Let requests under way finish, but do not wait for ever.
      const timer = setTimeout(() => server.closeAllConnections(), CLOSE_GRACE);
      server.close(() => {
        clearTimeout(timer);
        resolve();
      });
      server.closeIdleConnections();
    });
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

const LONGEST_REPORT = 2000;
const RETRIES = 5;
const RETRY_PAUSE = 500;
const REQUEST_TIMEOUT = 30_000;

const explain = (error) => error?.cause?.message || error?.message || String(error);

// The end of the text, without half a character at the cut.
function tail(text) {
  return text.slice(-LONGEST_REPORT).replace(/^[\uDC00-\uDFFF]/, '');
}

async function perform(run, prompt) {
  try {
    const result = await run(prompt);
    return {
      outcome: result?.ok === true ? 'done' : 'failed',
      text: tail(String(result?.text ?? '')),
    };
  } catch (error) {
    return { outcome: 'failed', text: tail(String(error?.message ?? error)) };
  }
}

export async function work({ url, token, name, run, once = false, pause = 5000 }) {
  async function call(method, path, body) {
    const response = await fetch(new URL(path, url), {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
    const answer = await response.json().catch(() => ({}));
    return { status: response.status, answer };
  }

  function unexpected(action, { status, answer }) {
    const error = new Error(`Could not ${action}: ${answer.error ?? 'no reason given'} (${status})`);
    // A 4xx, such as a wrong token, will not get better by waiting.
    error.lasting = status < 500;
    return error;
  }

  async function deliver(item, result) {
    const body = { worker: name, ...result, key: randomUUID() };
    let problem;
    for (let attempt = 0; attempt <= RETRIES; attempt += 1) {
      if (attempt > 0) await sleep(RETRY_PAUSE);
      try {
        const { status, answer } = await call('POST', `/api/queue/${item.id}/report`, body);
        if (status === 200) return;
        problem = `${answer.error ?? 'no reason given'} (${status})`;
        if (status < 500) break;
      } catch (error) {
        problem = explain(error);
      }
    }
    console.error(`The report on ${item.id} (${result.outcome}) was not delivered: ${problem}`);
  }

  let count = 0;

  async function handleWaiting() {
    const waiting = await call('GET', '/api/queue');
    if (waiting.status !== 200) throw unexpected('read the queue', waiting);

    for (const { id } of waiting.answer.items) {
      const taken = await call('POST', `/api/queue/${id}/take`, { worker: name });
      // Someone else has it, or it was cancelled or expired meanwhile.
      if (taken.status === 409 || taken.status === 404) continue;
      if (taken.status !== 200) throw unexpected(`take ${id}`, taken);

      const { item } = taken.answer;
      await deliver(item, await perform(run, item.prompt));
      count += 1;
    }
  }

  for (;;) {
    try {
      await handleWaiting();
    } catch (error) {
      if (once || error.lasting) throw error;
      console.error(`Will try again: ${explain(error)}`);
    }
    if (once) return count;
    await sleep(pause);
  }
}

// Makes a `run` that gives each prompt to a command on standard input.
function commandRunner(command, args) {
  return (prompt) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const printed = { stdout: '', stderr: '' };
    for (const stream of ['stdout', 'stderr']) {
      child[stream].setEncoding('utf8');
      child[stream].on('data', (chunk) => {
        // Only the end is ever reported, so do not hold on to all of it.
        printed[stream] = (printed[stream] + chunk).slice(-2 * LONGEST_REPORT);
      });
    }
    child.on('error', reject);
    child.on('close', (code, signal) => {
      const ok = code === 0;
      const out = printed.stdout.trim();
      const err = printed.stderr.trim();
      // Errors are noise when all went well, and the point when it did not.
      let text = ok && out ? out : [out, err].filter(Boolean).join('\n');
      if (!ok && !text) {
        text = signal ? `The command was stopped by ${signal}.` : `The command exited with ${code}.`;
      }
      resolve({ ok, text });
    });
    // A command may exit without reading its prompt. Its exit code decides.
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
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
    console.error(explain(error));
    process.exitCode = 1;
  }
}

function isCommand() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isCommand()) await main();
```

The definition gives the server no command of its own. To start it from the folder with the parts:

```sh
HARBOUR_TOKEN=choose-one node --input-type=module -e '
  import { start } from "./server.mjs";
  const { url } = await start({ dir: "./data", port: 4000, token: process.env.HARBOUR_TOKEN });
  console.log(url);'
```

These are the choices I made where the definition was open:

- **Waiting on itself:** this counts the tree as well as `needs`. A child that needs its parent, or a parent that needs its child, is refused because neither could ever finish.
- **Unknown fields:** `add` and `update` refuse fields they don't know, so a typo isn't silently dropped.
- **Done with open children:** if a worker reports `done` but the task has gained open children, the item is `done` and the task goes back to `todo`. It comes up again once the children are finished.
- **Changes by a person:**
  - Marking a task `done` or `dropped` through the API cancels its waiting item.
  - A later `failed` report doesn't reopen that task.
- **Crash between the two files:** the server stores a small `pending` note before an item changes. After a crash, the task is brought back in line with its item at the next start.
- **Already done:** the prompt also lists finished tasks that the ancestors needed, since the task was waiting for those too.
- **Worker retries:** a report gets one attempt plus up to five more. If all fail, the worker logs it and moves on, and the item stays `taken`.

One gap remains with credentials. The worker cuts output to 2,000 characters before the queue hides secrets, so a token split exactly at the cut could lose its recognisable start and be stored in part.