This is one file, `errand-board.mjs`, for Node 24 or later with nothing to install. I couldn't run code here, so it is untested.

```bash
PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
```

```js
#!/usr/bin/env node
// Errand board: hands work to AI agents over HTTP and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, linkSync, mkdirSync,
  openSync, readFileSync, rmSync, statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MAX_BODY = 1024 * 1024; // bytes; this is what limits the length of a report
const APP_ID = 0x45524e44;    // marks the database as ours
const FORMAT = 1;             // later builds must read this, or migrate from it

class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (message) => new Refusal(409, message);
const notFound = (message = 'not found') => new Refusal(404, message);
const badRequest = (message) => new Refusal(400, message);

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

// Configuration

const { PORT, TOKEN, TASKS, DATA } = process.env;
for (const [name, value] of Object.entries({ PORT, TOKEN, TASKS, DATA })) {
  if (!value) die(`the environment variable ${name} is required`);
}
if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) die('PORT must be a number from 0 to 65535');

// Storage
//
// SQLite gives all-or-nothing saves. synchronous=EXTRA means a commit is on disk
// before we answer. The exclusive lock keeps a second server off the same folder.
// Free text is stored as JSON strings, so any character survives the round trip.

const enc = JSON.stringify;
function dec(stored) {
  const value = JSON.parse(stored);
  if (typeof value !== 'string') throw new Error('a stored value is not a string');
  return value;
}

function syncPath(path) {
  if (process.platform === 'win32') return; // Windows cannot fsync these handles
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function makeFolder(folder) {
  const first = mkdirSync(folder, { recursive: true });
  if (!first) return;
  // A new folder is only durable once its parent has been synced.
  for (let path = folder; path !== dirname(first); path = dirname(path)) syncPath(dirname(path));
}

// The database is built under another name and then linked into place, so that
// board.db is never half made. An empty or unmarked board.db is therefore damage.
function createDatabase(file) {
  const temp = `${file}.${process.pid}.new`;
  rmSync(temp, { force: true });
  const fresh = new DatabaseSync(temp);
  fresh.exec(`
    PRAGMA synchronous = EXTRA;
    BEGIN;
    CREATE TABLE items (
      id      INTEGER PRIMARY KEY AUTOINCREMENT,
      task    TEXT NOT NULL,
      title   TEXT NOT NULL,
      prompt  TEXT NOT NULL,
      status  TEXT NOT NULL CHECK (status IN ('waiting','taken','done','failed','cancelled')),
      worker  TEXT,
      created TEXT NOT NULL
    ) STRICT;
    CREATE TABLE messages (
      seq     INTEGER PRIMARY KEY,
      item    INTEGER NOT NULL REFERENCES items(id),
      worker  TEXT NOT NULL,
      text    TEXT NOT NULL,
      outcome TEXT CHECK (outcome IN ('done','failed')),
      key     TEXT,
      at      TEXT NOT NULL,
      UNIQUE (item, key)
    ) STRICT;
    PRAGMA application_id = ${APP_ID};
    PRAGMA user_version = ${FORMAT};
    COMMIT;
    PRAGMA journal_mode = WAL;
  `);
  fresh.close();
  syncPath(temp);
  try {
    linkSync(temp, file); // unlike rename, this never replaces an existing file
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  rmSync(temp);
  syncPath(dirname(file));
}

function openDatabase(folder) {
  const file = join(folder, 'board.db');
  try {
    makeFolder(folder);
    if (!existsSync(file)) {
      if (existsSync(`${file}-wal`) || existsSync(`${file}-journal`)) {
        throw new Error('board.db is missing but its journal is still there');
      }
      createDatabase(file);
    }
    if (statSync(file).size === 0) throw new Error('board.db is empty');

    const db = new DatabaseSync(file);
    db.exec('PRAGMA locking_mode = EXCLUSIVE; PRAGMA synchronous = EXTRA; PRAGMA foreign_keys = ON');
    const pragma = (name) => Object.values(db.prepare(`PRAGMA ${name}`).get())[0];
    if (pragma('application_id') !== APP_ID) throw new Error('board.db was not made by this program');
    if (pragma('user_version') !== FORMAT) {
      throw new Error(`board.db has format ${pragma('user_version')}; this build reads ${FORMAT}`);
    }
    if (pragma('integrity_check') !== 'ok') throw new Error('board.db fails its integrity check');
    if (db.prepare('PRAGMA foreign_key_check').all().length) {
      throw new Error('board.db has messages that belong to no item');
    }
    for (const row of db.prepare('SELECT task, title, prompt, worker FROM items').iterate()) {
      dec(row.task);
      dec(row.title);
      dec(row.prompt);
      if (row.worker !== null) dec(row.worker);
    }
    for (const row of db.prepare('SELECT worker, text, key FROM messages').iterate()) {
      dec(row.worker);
      dec(row.text);
      if (row.key !== null) dec(row.key);
    }
    db.exec('BEGIN EXCLUSIVE; COMMIT'); // take the lock now
    return db;
  } catch (error) {
    const why = /locked|busy/i.test(error.message)
      ? 'another process is using it'
      : error.message;
    return die(`cannot use the data in ${file}: ${why}. Nothing has been reset.`);
  }
}

const db = openDatabase(resolve(DATA));

function transaction(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

const sql = {
  item: db.prepare('SELECT * FROM items WHERE id = ?'),
  waiting: db.prepare("SELECT * FROM items WHERE status = 'waiting' ORDER BY id"),
  history: db.prepare('SELECT task, status FROM items ORDER BY id'),
  add: db.prepare(
    "INSERT INTO items (task, title, prompt, status, created) VALUES (?, ?, ?, 'waiting', ?)"),
  take: db.prepare("UPDATE items SET status = 'taken', worker = ? WHERE id = ?"),
  setStatus: db.prepare('UPDATE items SET status = ? WHERE id = ?'),
  messages: db.prepare('SELECT * FROM messages WHERE item = ? ORDER BY seq'),
  seenKey: db.prepare('SELECT 1 FROM messages WHERE item = ? AND key = ?'),
  addMessage: db.prepare(
    'INSERT INTO messages (item, worker, text, outcome, key, at) VALUES (?, ?, ?, ?, ?, ?)'),
};

const toItem = (row) => ({
  id: String(row.id),
  task: dec(row.task),
  title: dec(row.title),
  prompt: dec(row.prompt),
  status: row.status,
  worker: row.worker === null ? null : dec(row.worker),
  created: row.created,
});

const toMessage = (row) => ({
  worker: dec(row.worker),
  text: dec(row.text),
  outcome: row.outcome,
  key: row.key === null ? null : dec(row.key),
  at: row.at,
});

function findItem(id) {
  const row = /^[1-9]\d{0,14}$/.test(id) ? sql.item.get(Number(id)) : undefined;
  if (!row) throw notFound('no such item');
  return row;
}

const fullItem = (row) => ({ ...toItem(row), messages: sql.messages.all(row.id).map(toMessage) });

// The task list. People edit it by hand, so it is read afresh each time.
// Forgiven: a byte order mark, trailing commas, capitals in field names, numbers
// for ids, a lone string for `after`, a missing title, priority or after.
// Not forgiven: anything that would make us guess what was meant.

const FIELDS = new Set(['id', 'title', 'prompt', 'priority', 'after']);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const asId = (value) =>
  typeof value === 'string' || Number.isFinite(value) ? String(value).trim() : '';

function parseLenient(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    // Match whole strings first, so commas inside them are never touched.
    const trimmed = text.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/g, (_, string) => string ?? '');
    try {
      return JSON.parse(trimmed);
    } catch {
      throw error;
    }
  }
}

function toTask(entry, index) {
  const where = `entry ${index + 1}`;
  if (!isObject(entry)) throw new Error(`${where} is not an object`);
  const fields = {};
  for (const [name, value] of Object.entries(entry)) {
    const field = name.trim().toLowerCase();
    if (name.startsWith('_')) continue; // room for people's own notes
    if (!FIELDS.has(field)) throw new Error(`${where} has an unknown field "${name}"`);
    if (field in fields) throw new Error(`${where} has "${field}" twice`);
    fields[field] = value;
  }

  const id = asId(fields.id);
  if (!id) throw new Error(`${where} has no id`);
  const { prompt } = fields;
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error(`task "${id}" has no prompt`);

  let priority = Number.MAX_VALUE;
  const given = fields.priority;
  if (given !== undefined && given !== null && given !== '') {
    priority = typeof given === 'string' || typeof given === 'number' ? Number(given) : NaN;
    if (!Number.isFinite(priority)) throw new Error(`task "${id}" has a priority that is not a number`);
  }

  const after = [fields.after ?? []].flat()
    .filter((value) => value !== '')
    .map((value) => {
      const dependency = asId(value);
      if (!dependency) throw new Error(`task "${id}" has an "after" that is not a list of ids`);
      return dependency;
    });

  const title = typeof fields.title === 'string' && fields.title.trim() ? fields.title : id;
  return { id, title, prompt, priority, after };
}

function readTasks() {
  try {
    const list = parseLenient(readFileSync(TASKS, 'utf8').replace(/^\uFEFF/, ''));
    if (!Array.isArray(list)) throw new Error('it is not a JSON list');
    const tasks = new Map();
    list.forEach((entry, index) => {
      const task = toTask(entry, index);
      if (tasks.has(task.id)) throw new Error(`the id "${task.id}" is used twice`);
      tasks.set(task.id, task);
    });
    return tasks;
  } catch (error) {
    throw refuse(`the list of tasks cannot be read: ${error.message}`);
  }
}

// The most recent dispatch of a task says where that task stands.
const taskStates = () =>
  new Map(sql.history.all().map((row) => [dec(row.task), row.status]));

// Lower priority numbers are more important (1 comes first); ties go in file order.
function bestTask(tasks, states) {
  let best;
  for (const task of tasks.values()) {
    if (states.has(task.id)) continue;
    if (!task.after.every((id) => states.get(id) === 'done')) continue;
    if (!best || task.priority < best.priority) best = task;
  }
  if (best) return best;

  const unknown = [...new Set([...tasks.values()].flatMap((task) => task.after))]
    .filter((id) => !tasks.has(id) && states.get(id) !== 'done');
  throw refuse('no task is ready' +
    (unknown.length ? ` (some come after ids that are not in the list: ${unknown.join(', ')})` : ''));
}

// Requests

function requireString(body, name, { empty = false } = {}) {
  const value = body[name];
  if (typeof value !== 'string' || (!empty && !value) || !value.isWellFormed()) {
    throw badRequest(`"${name}" must be a ${empty ? '' : 'non-empty '}string`);
  }
  return value;
}

function parseBody(raw) {
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  } catch {
    throw badRequest('the body is not valid JSON');
  }
  if (!isObject(body)) throw badRequest('the body must be a JSON object');
  return body;
}

function dispatch(raw) {
  const body = parseBody(raw);
  const named = Object.hasOwn(body, 'task') ? requireString(body, 'task') : null;
  const tasks = readTasks();
  const states = taskStates();

  let task;
  if (named === null) {
    task = bestTask(tasks, states);
  } else {
    task = tasks.get(named.trim());
    if (!task) throw notFound('no such task');
    const state = states.get(task.id);
    if (state === 'waiting' || state === 'taken') throw refuse(`that task is already ${state}`);
  }

  const { lastInsertRowid } = sql.add.run(
    enc(task.id), enc(task.title), enc(task.prompt), new Date().toISOString());
  return { id: String(lastInsertRowid), task: task.id };
}

function take(id, raw) {
  const row = findItem(id);
  const worker = requireString(parseBody(raw), 'worker');
  if (row.status !== 'waiting') throw refuse(`the item is ${row.status}, not waiting`);
  sql.take.run(enc(worker), row.id);
  return { item: fullItem(sql.item.get(row.id)) };
}

function report(id, raw) {
  const row = findItem(id);
  const body = parseBody(raw);
  const worker = requireString(body, 'worker');
  const text = requireString(body, 'text', { empty: true });
  const outcome = body.outcome ?? null;
  if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
    throw badRequest('"outcome" must be "done" or "failed"');
  }
  const key = (body.key ?? null) === null ? null : enc(requireString(body, 'key'));
  if (row.worker !== enc(worker)) throw refuse('only the worker who took this item can report on it');

  transaction(() => {
    if (key !== null && sql.seenKey.get(row.id, key)) return;
    sql.addMessage.run(row.id, enc(worker), enc(text), outcome, key, new Date().toISOString());
    // Only a taken item can finish: the first outcome stands, and cancelled stays cancelled.
    if (outcome !== null && row.status === 'taken') sql.setStatus.run(outcome, row.id);
  });
  return { ok: true };
}

function cancel(id, raw) {
  const row = findItem(id);
  if (raw.length) parseBody(raw); // no body is needed, but one that is sent must be an object
  if (row.status === 'done' || row.status === 'failed') {
    throw refuse(`the item is already ${row.status}`);
  }
  // Cancelling twice succeeds, so a retry after a lost answer is harmless.
  if (row.status !== 'cancelled') sql.setStatus.run('cancelled', row.id);
  return { ok: true };
}

const actions = { take, report, cancel };

function route(method, path) {
  if (method === 'POST' && path === '/api/dispatch') return dispatch;
  if (method === 'GET' && path === '/api/queue') {
    return () => ({ items: sql.waiting.all().map(toItem) });
  }
  const match = /^\/api\/queue\/([^/]+)(?:\/(take|report|cancel))?$/.exec(path);
  if (match) {
    const [, id, action] = match;
    if (method === 'GET' && !action) return () => ({ item: fullItem(findItem(id)) });
    if (method === 'POST' && action) return (raw) => actions[action](id, raw);
  }
  throw notFound();
}

// HTTP

const digest = (buffer) => createHash('sha256').update(buffer).digest();
const expected = digest(Buffer.from(TOKEN, 'utf8'));

function authorised(header = '') {
  const match = /^Bearer +(.+)$/i.exec(header);
  // Node decodes headers as latin1; this recovers the bytes that were sent.
  return match !== null && timingSafeEqual(digest(Buffer.from(match[1], 'latin1')), expected);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  // An oversized body is read to the end but not kept, so the refusal gets through.
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw refuse(`the body is larger than ${MAX_BODY} bytes`);
  return Buffer.concat(chunks);
}

function send(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

const server = createServer(async (request, response) => {
  try {
    if (!authorised(request.headers.authorization)) {
      throw new Refusal(401, 'missing or wrong token');
    }
    const handle = route(request.method, request.url.split('?')[0]);
    const raw = await readBody(request);
    // Everything from here is synchronous, so no two requests can interleave.
    send(response, 200, handle(raw));
  } catch (error) {
    if (request.destroyed && !request.complete) return; // the client went away
    if (error instanceof Refusal) {
      send(response, error.status, { error: error.message });
    } else {
      console.error('errand-board:', error);
      send(response, 500, { error: 'the server could not complete the request; see its log' });
    }
  } finally {
    request.resume(); // discard whatever was not read
  }
});

server.on('error', (error) => die(`cannot listen: ${error.message}`));
server.listen(Number(PORT), '127.0.0.1', () => {
  console.log(`errand-board: listening on http://127.0.0.1:${server.address().port}`);
  try {
    readTasks();
  } catch (error) {
    console.warn(`errand-board: warning: ${error.message}`);
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    db.close();
    process.exit(0);
  });
}
```

**Choices I made where the pages left things open**

- **Priority:** lower numbers are more important, so 1 comes first. Ties go in file order, and tasks with no priority go last. If your list uses "higher is more important", flip the comparison in `bestTask`.
- **Done:** a task counts as done only if its latest dispatch is done. Redoing a task by name therefore holds back the tasks that come after it until the redo finishes.
- **Report length:** a request body can be up to 1 MiB. Anything larger is refused with 409.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling work that is already done or failed is refused.
- **Slips in the task list:** trailing commas, numeric ids and a single string in `after` are accepted. Unknown fields are refused, so a typo like `aftr` can't silently drop a dependency. Fields starting with `_` are ignored, so you can use them for notes.
- **Storage:** everything is kept in `DATA/board.db`, using Node's built-in SQLite. If the database is damaged, the server says so and won't start.