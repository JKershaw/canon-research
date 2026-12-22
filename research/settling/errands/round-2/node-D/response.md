```js
#!/usr/bin/env node
'use strict';

/*
 * Errand board: hands work to AI agents over HTTP and remembers what they said.
 *
 *   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.js
 *
 * TASKS is a hand-edited JSON list [{ id, title, prompt, priority, after }].
 * It is read afresh on every dispatch and never written.
 *   - A higher `priority` number is more important; ties go to the task listed first.
 *   - `after` names the task ids that must be done first (one id or a list).
 *
 * DATA/items holds one JSON file per queue item. Every change is written to a
 * temporary file, flushed to disk and renamed into place before the request is
 * answered. Run one process per DATA folder.
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BODY = 1024 * 1024; // bytes in a request body
const MAX_TEXT = 100000; // characters in one report
const MAX_NAME = 200; // characters in a worker name or a key
const FORMAT = 'errand-board/item';
const VERSION = 1;
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const OUTCOMES = new Set(['done', 'failed']);

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

const { PORT, TOKEN, TASKS, DATA } = process.env;
for (const [name, value] of Object.entries({ PORT, TOKEN, TASKS, DATA })) {
  if (!value) die(`${name} is not set`);
}
if (!/^\d{1,5}$/.test(PORT) || Number(PORT) > 65535) die('PORT must be a port number');

const ITEMS = path.resolve(DATA, 'items');
const sha = (text) => crypto.createHash('sha256').update(text).digest();
const TOKEN_HASH = sha(TOKEN);

class Refusal extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---------------------------------------------------------------- storage

const items = new Map(); // id -> item, oldest first
let nextId = 1;

function fsyncDir(dir) {
  if (process.platform === 'win32') return; // directories cannot be flushed there
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function validItem(it, id) {
  const str = (v) => typeof v === 'string';
  const strOrNull = (v) => v === null || str(v);
  return (
    it !== null && typeof it === 'object' && it.id === id &&
    str(it.task) && str(it.title) && str(it.prompt) && STATUSES.has(it.status) &&
    strOrNull(it.worker) && str(it.created) && strOrNull(it.taken) && strOrNull(it.finished) &&
    Array.isArray(it.messages) &&
    it.messages.every((m) =>
      m !== null && typeof m === 'object' && str(m.at) && str(m.text) &&
      (m.outcome === null || OUTCOMES.has(m.outcome)) && strOrNull(m.key))
  );
}

function loadItems() {
  const made = fs.mkdirSync(ITEMS, { recursive: true, mode: 0o700 });
  if (made) {
    // Make the new folders themselves survive a sudden stop.
    const stop = path.dirname(made);
    for (let dir = ITEMS; ; ) {
      dir = path.dirname(dir);
      fsyncDir(dir);
      if (dir === stop || dir === path.dirname(dir)) break;
    }
  }
  const found = [];
  for (const name of fs.readdirSync(ITEMS)) {
    const file = path.join(ITEMS, name);
    if (/^[1-9]\d*\.json\.tmp$/.test(name)) {
      fs.unlinkSync(file); // a save that never completed; the old version stands
      continue;
    }
    const match = /^([1-9]\d*)\.json$/.exec(name);
    if (!match) {
      console.error(`errand-board: ignoring unexpected file ${file}`);
      continue;
    }
    const damaged = (why) =>
      die(`${file} is damaged (${why}). It has been left untouched; repair or move it, then start again.`);
    let box;
    try {
      box = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      damaged(err.message);
    }
    if (!box || box.format !== FORMAT || !Number.isInteger(box.version)) damaged('not an errand board item');
    if (box.version > VERSION) {
      die(`${file} was written by a newer build (version ${box.version}). It has been left untouched.`);
    }
    if (!validItem(box.item, match[1])) damaged('unexpected contents');
    found.push(box.item);
  }
  found.sort((a, b) => Number(a.id) - Number(b.id));
  for (const item of found) items.set(item.id, item);
  if (found.length) nextId = Number(found[found.length - 1].id) + 1;
}

// Writes the item to disk, and only then lets the rest of the server see it.
function saveItem(item) {
  const file = path.join(ITEMS, `${item.id}.json`);
  const tmp = `${file}.tmp`;
  const text = JSON.stringify({ format: FORMAT, version: VERSION, item }, null, 1) + '\n';
  try {
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err; // the old version is still in place, on disk and in memory
  }
  try {
    fsyncDir(ITEMS);
  } catch (err) {
    // Disk and memory may now disagree. Stop without answering; a restart reads the truth.
    die(`could not flush ${ITEMS}: ${err.message}`);
  }
  items.set(item.id, item);
}

// ---------------------------------------------------------------- task list

// Reads and checks the hand-edited list. Throws an Error that says what is wrong.
function readTasks() {
  const list = JSON.parse(fs.readFileSync(TASKS, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(list)) throw new Error('it must be a JSON array of tasks');
  const name = (v) =>
    typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  const tasks = [];
  const ids = new Set();
  list.forEach((raw, index) => {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`entry ${index + 1} is not an object`);
    }
    const id = name(raw.id);
    if (!id) throw new Error(`entry ${index + 1} has no usable "id"`);
    if (ids.has(id)) throw new Error(`id "${id}" appears more than once`);
    ids.add(id);
    if (typeof raw.prompt !== 'string' || !raw.prompt.trim()) throw new Error(`task "${id}" has no prompt`);
    let priority = 0;
    if (raw.priority !== undefined && raw.priority !== null) {
      const numeric = typeof raw.priority === 'number' || (typeof raw.priority === 'string' && raw.priority.trim() !== '');
      priority = numeric ? Number(raw.priority) : NaN;
      if (!Number.isFinite(priority)) throw new Error(`task "${id}" has a priority that is not a number`);
    }
    const listed = raw.after === undefined || raw.after === null ? [] : Array.isArray(raw.after) ? raw.after : [raw.after];
    const after = [...new Set(listed.map(name))];
    if (after.includes('')) throw new Error(`task "${id}" has an "after" entry that is not a task id`);
    tasks.push({ id, title: typeof raw.title === 'string' ? raw.title : '', prompt: raw.prompt, priority, after });
  });
  for (const task of tasks) {
    for (const dep of task.after) {
      if (!ids.has(dep)) throw new Error(`task "${task.id}" comes after unknown task "${dep}"`);
    }
  }
  // A task caught in a loop of "after" could never become ready; say so instead.
  const settled = new Set();
  for (let moved = true; moved; ) {
    moved = false;
    for (const task of tasks) {
      if (!settled.has(task.id) && task.after.every((dep) => settled.has(dep))) {
        settled.add(task.id);
        moved = true;
      }
    }
  }
  const stuck = tasks.find((task) => !settled.has(task.id));
  if (stuck) throw new Error(`task "${stuck.id}" is part of a loop of "after"`);
  return tasks;
}

// ---------------------------------------------------------------- actions

const now = () => new Date().toISOString();

function shortString(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || !value.trim()) throw new Refusal(400, `"${field}" must be a non-empty string`);
  if (value.length > MAX_NAME) throw new Refusal(400, `"${field}" may be at most ${MAX_NAME} characters`);
  return value;
}

function dispatch(body) {
  let wanted = null;
  if (body.task !== undefined && body.task !== null) {
    const ok = typeof body.task === 'string' || (typeof body.task === 'number' && Number.isFinite(body.task));
    wanted = ok ? String(body.task).trim() : '';
    if (!wanted) throw new Refusal(400, '"task" must be a task id');
  }
  let tasks;
  try {
    tasks = readTasks();
  } catch (err) {
    throw new Refusal(409, `the task list cannot be read: ${err.message}`);
  }
  const latest = new Map(); // task id -> its most recent queue item
  for (const item of items.values()) latest.set(item.task, item);

  let task;
  if (wanted !== null) {
    task = tasks.find((t) => t.id === wanted);
    if (!task) throw new Refusal(404, 'no such task');
    const last = latest.get(task.id);
    if (last && (last.status === 'waiting' || last.status === 'taken')) {
      throw new Refusal(409, `that task is already ${last.status} as queue item ${last.id}`);
    }
  } else {
    const done = (id) => latest.has(id) && latest.get(id).status === 'done';
    for (const t of tasks) {
      if (!latest.has(t.id) && t.after.every(done) && (!task || t.priority > task.priority)) task = t;
    }
    if (!task) throw new Refusal(409, 'no task is ready');
  }

  const item = {
    id: String(nextId),
    task: task.id,
    title: task.title,
    prompt: task.prompt,
    status: 'waiting',
    worker: null,
    created: now(),
    taken: null,
    finished: null,
    messages: [],
  };
  saveItem(item);
  nextId += 1;
  return { id: item.id, task: item.task };
}

function take(item, body) {
  const worker = shortString(body, 'worker');
  if (item.status !== 'waiting') {
    const why = item.worker === null ? 'it was cancelled' : 'a worker has already been given it';
    throw new Refusal(409, `this item cannot be taken: ${why}`);
  }
  const next = { ...item, status: 'taken', worker, taken: now() };
  saveItem(next);
  return { item: next };
}

function report(item, body) {
  const worker = shortString(body, 'worker');
  if (typeof body.text !== 'string') throw new Refusal(400, '"text" must be a string');
  if (body.text.length > MAX_TEXT) throw new Refusal(400, `"text" may be at most ${MAX_TEXT} characters`);
  const outcome = body.outcome === undefined || body.outcome === null ? null : body.outcome;
  if (outcome !== null && !OUTCOMES.has(outcome)) throw new Refusal(400, '"outcome" must be "done" or "failed"');
  const key = body.key === undefined || body.key === null ? null : shortString(body, 'key');

  if (item.worker === null) throw new Refusal(409, 'nobody has taken this item');
  if (item.worker !== worker) throw new Refusal(409, 'only the worker who took this item can report on it');
  if (key !== null && item.messages.some((m) => m.key === key)) return { ok: true };

  const at = now();
  const next = { ...item, messages: [...item.messages, { at, text: body.text, outcome, key }] };
  if (outcome !== null && item.status === 'taken') {
    // The first outcome stands; a cancelled item stays cancelled.
    next.status = outcome;
    next.finished = at;
  }
  saveItem(next);
  return { ok: true };
}

function cancel(item) {
  if (item.status === 'cancelled') return { ok: true };
  if (item.status === 'done' || item.status === 'failed') {
    throw new Refusal(409, `this item has already finished (${item.status})`);
  }
  saveItem({ ...item, status: 'cancelled', finished: now() });
  return { ok: true };
}

// Everything in here is synchronous, so requests can never interleave.
function act(route, body) {
  if (route.name === 'dispatch') return dispatch(body);
  if (route.name === 'list') return { items: [...items.values()].filter((i) => i.status === 'waiting') };
  const item = items.get(route.id);
  if (!item) throw new Refusal(404, 'no such queue item');
  if (route.name === 'show') return { item };
  if (route.name === 'take') return take(item, body);
  if (route.name === 'report') return report(item, body);
  return cancel(item);
}

// ---------------------------------------------------------------- http

function authorised(req) {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
  return match !== null && crypto.timingSafeEqual(sha(match[1]), TOKEN_HASH);
}

function findRoute(method, url) {
  const p = url.split('?')[0].split('/'); // "/api/queue/3/take" -> ["", "api", "queue", "3", "take"]
  if (p[0] !== '' || p[1] !== 'api') return null;
  if (p.length === 3 && p[2] === 'dispatch' && method === 'POST') return { name: 'dispatch' };
  if (p[2] !== 'queue') return null;
  if (p.length === 3 && method === 'GET') return { name: 'list' };
  if (p.length === 4 && method === 'GET') return { name: 'show', id: p[3] };
  if (p.length === 5 && method === 'POST' && ['take', 'report', 'cancel'].includes(p[4])) {
    return { name: p[4], id: p[3] };
  }
  return null;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
      else reject(new Refusal(413, `the body may be at most ${MAX_BODY} bytes`));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('close', () => reject(new Error('the request was cut short')));
  });
}

function parseBody(buffer) {
  let value;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).trim();
    if (text === '') return {}; // nothing sent; whatever is required will be found missing
    value = JSON.parse(text);
  } catch {
    throw new Refusal(400, 'the body is not valid JSON');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Refusal(400, 'the body must be a JSON object');
  }
  return value;
}

function send(res, status, body) {
  if (res.headersSent || res.destroyed) return;
  const data = Buffer.from(JSON.stringify(body));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
  };
  if (status === 401) headers['WWW-Authenticate'] = 'Bearer';
  if (status === 413) headers['Connection'] = 'close';
  res.writeHead(status, headers);
  res.end(data);
}

async function handle(req, res) {
  try {
    if (!authorised(req)) throw new Refusal(401, 'missing or wrong token');
    const route = findRoute(req.method, req.url);
    if (!route) throw new Refusal(404, 'no such path');
    const body = req.method === 'POST' ? parseBody(await readBody(req)) : {};
    send(res, 200, act(route, body));
  } catch (err) {
    if (err instanceof Refusal) {
      if (err.status === 413) res.once('finish', () => req.destroy()); // stop reading the rest
      send(res, err.status, { error: err.message });
    } else {
      console.error('errand-board:', err);
      send(res, 500, { error: 'internal error' });
    }
  }
}

// ---------------------------------------------------------------- start

try {
  loadItems();
} catch (err) {
  die(`cannot use DATA folder ${DATA}: ${err.message}`);
}
try {
  readTasks();
} catch (err) {
  console.error(`errand-board: warning: the task list cannot be read yet: ${err.message}`);
}

const server = http.createServer(handle);
server.on('error', (err) => die(`cannot listen: ${err.message}`));
server.listen(Number(PORT), '127.0.0.1', () => {
  console.error(`errand-board: listening on http://127.0.0.1:${server.address().port} with ${items.size} remembered item(s)`);
});

// Every save finishes before its request is answered, so stopping at any moment is safe.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
```

The whole server is this one file, `errand-board.js`, started with `PORT=… TOKEN=… TASKS=… DATA=… node errand-board.js`. I had no way to run it here, so it is untested.

Where the pages left things open, or didn't quite say, I chose:

- **Priority:** a higher `priority` number is more important, and ties go to the task listed first. If your lists use 1 for the most important, flip the single `>` comparison in `dispatch`.
- **Dispatch by name:** it ignores `after`, since the page's only stated bar is "already waiting or taken". A task named that isn't in the list is 404.
- **Done:** a task counts as done when its most recent dispatch finished `done`. Re-dispatching a finished task therefore holds back the tasks after it until it is done again.
- **Slips in the list:** it forgives numeric ids, numeric strings as priority, a missing priority (0), a missing title and a single id in `after`. It refuses the whole list (409, saying which task and why) for duplicate ids, a missing prompt, a non-numeric priority, an unknown `after` or a loop, because skipping those quietly would dispatch the wrong thing.
- **Report length:** `text` may be up to 100,000 characters, and anything longer is 400. A request body over 1 MiB gets 413, which is not one of the page's listed codes.
- **Cancelling:** cancelling twice answers 200 `{ ok: true }`. Cancelling an item that already finished is 409.
- **Empty and null:** an empty body counts as `{}`, so cancel and a bare dispatch need no body. `null` for `task`, `outcome` or `key` is treated as absent.
- **Damaged data:** a damaged file in `DATA/items` stops the server at startup, naming the file and leaving it untouched. Carrying on would make its task look never dispatched.
- **One process per `DATA` folder:** two servers sharing a folder could each hand out the same item. I left out a lock file because a stale one after a crash could block the restart.