I haven't run this: there were no tools for executing code here. Save it as `errand-board.mjs` and start it with the command in the header comment.

```js
// Errand board: hands work to AI agents and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
//
// Run one server per DATA folder.
//
// What is kept: DATA/items/N.json, one file per dispatched item, numbered from
// 1 with no gaps and never deleted. Each holds
//   { "format": 1, "item": { id, task, title, prompt, status, worker,
//                            created, taken, ended, messages } }
// where status is waiting | taken | done | failed | cancelled, and a message is
//   { at, worker, text, outcome?, key? }
// If this shape ever changes, raise "format" and keep reading the old one.
// A leftover N.json.tmp is a save that never finished and was never confirmed.

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import {
  closeSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync,
  renameSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const FORMAT = 1;
const MAX_BODY = 1024 * 1024; // bytes; longer reports are refused, never cut short
const STATUSES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const OUTCOMES = new Set(['done', 'failed']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (message) => new HttpError(409, message);
const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';
const now = () => new Date().toISOString();

// Rejects bytes that are not UTF-8 instead of quietly replacing them, and
// drops a byte order mark if an editor left one.
const decode = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

// ---------------------------------------------------------------- settings

function readSettings(env) {
  const missing = ['PORT', 'TOKEN', 'TASKS', 'DATA'].filter((name) => !isText(env[name]));
  if (missing.length) die(`please set ${missing.join(', ')} in the environment`);
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    die(`PORT must be a port number, not "${env.PORT}"`);
  }
  return {
    port,
    token: env.TOKEN.trim(),
    tasksFile: resolve(env.TASKS),
    itemsDir: join(resolve(env.DATA), 'items'),
  };
}

const settings = readSettings(process.env);

// ----------------------------------------------------------------- storage

const items = new Map(); // id -> item, oldest first
const latest = new Map(); // task id -> its most recent item

function remember(item) {
  items.set(item.id, item);
  const known = latest.get(item.task);
  if (!known || Number(item.id) >= Number(known.id)) latest.set(item.task, item);
}

function syncDir(dir) {
  if (process.platform === 'win32') return; // folders cannot be synced there
  const fd = openSync(dir, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// Saves an item durably, and only then lets the rest of the server see it.
// It is synchronous on purpose: no other request can run between a check and
// the save that depends on it, so two workers can never take the same item.
function commit(item) {
  const file = join(settings.itemsDir, `${item.id}.json`);
  const temp = `${file}.tmp`;
  const fd = openSync(temp, 'w', 0o600);
  try {
    writeFileSync(fd, `${JSON.stringify({ format: FORMAT, item }, null, 2)}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, file);
  try {
    syncDir(settings.itemsDir);
  } catch (err) {
    // The new version is in place but may not survive a power cut. Memory and
    // disk can no longer be trusted to agree, so stop; a restart rereads disk.
    die(`could not confirm the save of ${file}: ${err.message}`);
  }
  remember(item);
}

function checkSaved(saved, id) {
  if (!isObject(saved)) return 'is not a JSON object';
  if (saved.format !== FORMAT) {
    return `has format ${JSON.stringify(saved.format)}, and this build reads ${FORMAT}`;
  }
  const { item } = saved;
  if (!isObject(item)) return 'has no item';
  if (item.id !== id) return 'has an id that does not match its file name';
  if (!isText(item.task)) return 'has no task';
  if (typeof item.prompt !== 'string') return 'has no prompt';
  if (!STATUSES.has(item.status)) return 'has an unknown status';
  if (item.worker !== null && !isText(item.worker)) return 'has a bad worker';
  if (item.worker === null && !['waiting', 'cancelled'].includes(item.status)) {
    return `is ${item.status} but names no worker`;
  }
  if (item.status === 'waiting' && item.worker !== null) return 'is waiting but names a worker';
  const messageOk = (m) => isObject(m) && typeof m.text === 'string'
    && (m.outcome === undefined || OUTCOMES.has(m.outcome))
    && (m.key === undefined || typeof m.key === 'string');
  if (!Array.isArray(item.messages) || !item.messages.every(messageOk)) {
    return 'has damaged messages';
  }
  return null;
}

function openStorage() {
  const dir = settings.itemsDir;
  const firstCreated = mkdirSync(dir, { recursive: true });
  if (firstCreated) {
    // Make the new folders themselves survive a power cut.
    const top = dirname(resolve(firstCreated));
    for (let d = dirname(dir); ; d = dirname(d)) {
      syncDir(d);
      if (d === top || d === dirname(d)) break;
    }
  }
  // A previous run may have stopped just before syncing its last rename.
  syncDir(dir);

  const ids = readdirSync(dir)
    .map((name) => /^([1-9]\d*)\.json$/.exec(name)?.[1])
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b));

  const problems = [];
  let expected = 1;
  for (const id of ids) {
    const number = Number(id);
    if (number > expected) {
      const last = number - 1;
      problems.push(expected === last
        ? `${join(dir, `${last}.json`)} is missing`
        : `${join(dir, `${expected}.json`)} to ${last}.json are missing`);
    }
    expected = number + 1;

    const file = join(dir, `${id}.json`);
    try {
      const saved = JSON.parse(decode(readFileSync(file)));
      const problem = checkSaved(saved, id);
      if (problem) problems.push(`${file} ${problem}`);
      else remember(saved.item);
    } catch (err) {
      problems.push(`${file} cannot be read: ${err.message}`);
    }
  }
  if (problems.length) {
    die(`saved data is damaged. Nothing was changed, and the server will not start `
      + `until it is repaired or restored:\n  ${problems.join('\n  ')}`);
  }
}

// ----------------------------------------------------------- list of tasks

// Read afresh for every dispatch, so hand edits count straight away.
// Forgiven: ids and priorities written as the wrong one of number and string,
// a missing title, priority or after, and a single id for after. Anything that
// would mean guessing what to run refuses the list and says where the slip is.
function readTasks() {
  let list;
  try {
    list = JSON.parse(decode(readFileSync(settings.tasksFile)));
  } catch (err) {
    throw refuse(`The list of tasks cannot be read: ${err.message}`);
  }
  if (!Array.isArray(list)) throw refuse('The list of tasks cannot be read: it is not a list');

  const tasks = new Map();
  list.forEach((entry, index) => {
    const slip = (what) => refuse(`The list of tasks cannot be read: entry ${index + 1} ${what}`);
    if (!isObject(entry)) throw slip('is not an object');

    const id = toId(entry.id);
    if (id === null) throw slip('has no usable id');
    if (tasks.has(id)) throw slip(`repeats the id "${id}"`);
    if (!isText(entry.prompt)) throw slip(`("${id}") has no prompt`);

    let priority = entry.priority ?? 0;
    if (isText(priority)) priority = Number(priority);
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw slip(`("${id}") has a priority that is not a number`);
    }

    const afterList = Array.isArray(entry.after) ? entry.after : [entry.after ?? []].flat();
    const after = afterList.map(toId);
    if (after.includes(null)) throw slip(`("${id}") has an "after" that is not a list of ids`);

    const title = isText(entry.title) ? entry.title : id;
    tasks.set(id, { id, title, prompt: entry.prompt, priority, after });
  });
  return tasks;
}

function toId(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return isText(value) ? value : null;
}

// A task's state is that of its latest run. Finished tasks may be removed from
// the list: what comes after them still counts them as done.
const unfinished = (task) => task.after.filter((id) => latest.get(id)?.status !== 'done');

// ----------------------------------------------------------------- actions

function dispatch(body) {
  let wanted;
  if (body.task !== undefined) {
    wanted = toId(body.task);
    if (wanted === null) throw badRequest('"task" must be the id of a task');
  }

  const tasks = readTasks();
  const task = wanted === undefined ? pickBest(tasks) : pickNamed(tasks, wanted);
  const item = {
    id: String(items.size + 1),
    task: task.id,
    title: task.title,
    prompt: task.prompt,
    status: 'waiting',
    worker: null,
    created: now(),
    taken: null,
    ended: null,
    messages: [],
  };
  commit(item);
  return { id: item.id, task: item.task };
}

function pickBest(tasks) {
  let best = null;
  for (const task of tasks.values()) {
    if (latest.has(task.id) || unfinished(task).length) continue;
    if (!best || task.priority > best.priority) best = task; // ties: first in the list
  }
  if (!best) throw refuse('No task is ready');
  return best;
}

function pickNamed(tasks, id) {
  const task = tasks.get(id);
  if (!task) throw notFound(`There is no task "${id}"`);
  const run = latest.get(id);
  if (run && (run.status === 'waiting' || run.status === 'taken')) {
    throw refuse(`Task "${id}" is already ${run.status}, as item ${run.id}`);
  }
  const blockers = unfinished(task);
  if (blockers.length) {
    const names = blockers.map((b) => (
      tasks.has(b) || latest.has(b) ? `"${b}"` : `"${b}" (not in the list)`
    ));
    throw refuse(`Task "${id}" comes after work that is not done: ${names.join(', ')}`);
  }
  return task;
}

function needWorker(body) {
  if (!isText(body.worker)) throw badRequest('"worker" is needed, as a non-empty string');
  return body.worker;
}

function take(id, body) {
  const worker = needWorker(body);
  const item = items.get(id);
  if (item.status !== 'waiting') {
    throw refuse(item.status === 'taken'
      ? `Item ${id} has already been taken`
      : `Item ${id} is ${item.status}`);
  }
  const taken = { ...item, status: 'taken', worker, taken: now() };
  commit(taken);
  return { item: taken };
}

function report(id, body) {
  const worker = needWorker(body);
  if (!isText(body.text)) throw badRequest('"text" is needed, as a non-empty string');
  const outcome = body.outcome ?? undefined;
  if (outcome !== undefined && !OUTCOMES.has(outcome)) {
    throw badRequest('"outcome" must be "done" or "failed", or left out');
  }
  const key = body.key ?? undefined;
  if (key !== undefined && !isText(key)) {
    throw badRequest('"key" must be a non-empty string, or left out');
  }

  const item = items.get(id);
  if (item.worker === null) throw refuse(`Nobody has taken item ${id}`);
  if (item.worker !== worker) throw refuse(`Item ${id} was taken by another worker`);
  if (key !== undefined && item.messages.some((m) => m.key === key)) return { ok: true };

  const at = now();
  const message = { at, worker, text: body.text, outcome, key };
  const next = { ...item, messages: [...item.messages, message] };
  // Only running work can end, so the first outcome, or a cancel, stands.
  if (outcome !== undefined && item.status === 'taken') {
    next.status = outcome;
    next.ended = at;
  }
  commit(next);
  return { ok: true };
}

function cancel(id) {
  const item = items.get(id);
  if (item.status === 'cancelled') return { ok: true }; // already as asked
  if (item.status === 'done' || item.status === 'failed') {
    throw refuse(`Item ${id} has already ended: ${item.status}`);
  }
  commit({ ...item, status: 'cancelled', ended: now() });
  return { ok: true };
}

// -------------------------------------------------------------------- http

const digest = (text) => createHash('sha256').update(text).digest();
const tokenDigest = digest(settings.token);

function authorized(req) {
  const match = /^Bearer +(.+)$/i.exec(req.headers.authorization ?? '');
  return match !== null && timingSafeEqual(digest(match[1].trim()), tokenDigest);
}

// No body at all counts as {}; any other body has to be a JSON object.
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Past the limit, keep reading but drop it, so the sender hears the answer.
    if (size <= MAX_BODY) chunks.push(chunk);
  }
  if (size > MAX_BODY) throw new HttpError(413, `A body may be at most ${MAX_BODY} bytes`);
  if (size === 0) return {};
  let body;
  try {
    body = JSON.parse(decode(Buffer.concat(chunks)));
  } catch {
    throw badRequest('The body is not valid JSON');
  }
  if (!isObject(body)) throw badRequest('The body must be a JSON object');
  return body;
}

const itemActions = { take, report, cancel };

async function answer(req) {
  if (!authorized(req)) throw new HttpError(401, 'A valid token is needed');

  const path = req.url.split('?')[0];
  const route = `${req.method} ${path}`;

  if (route === 'POST /api/dispatch') return dispatch(await readBody(req));
  if (route === 'GET /api/queue') {
    return { items: [...items.values()].filter((item) => item.status === 'waiting') };
  }

  const match = /^(?:GET \/api\/queue\/([^/]+)|POST \/api\/queue\/([^/]+)\/(take|report|cancel))$/
    .exec(route);
  if (!match) throw notFound(`There is nothing at ${route}`);
  const id = match[1] ?? match[2];
  if (!items.has(id)) throw notFound(`There is no item "${id}"`);
  if (!match[3]) return { item: items.get(id) };
  return itemActions[match[3]](id, await readBody(req));
}

function send(res, status, body) {
  if (res.destroyed) return; // the caller has gone
  const bytes = Buffer.from(JSON.stringify(body));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
  };
  if (status === 401) headers['WWW-Authenticate'] = 'Bearer';
  res.writeHead(status, headers);
  res.end(bytes);
}

const server = createServer(async (req, res) => {
  try {
    send(res, 200, await answer(req));
  } catch (err) {
    if (err instanceof HttpError) {
      send(res, err.status, { error: err.message });
    } else if (!req.destroyed || req.complete) {
      console.error(`errand-board: ${req.method} ${req.url} failed:`, err);
      send(res, 500, { error: 'The server could not do that; nothing was changed' });
    }
  }
});

server.on('error', (err) => die(`cannot listen on port ${settings.port}: ${err.message}`));

// Take the port before reading the data, so that a server being replaced has
// let go of it first. Loading is synchronous: no request is seen until it ends.
server.listen(settings.port, '127.0.0.1', () => {
  try {
    openStorage();
  } catch (err) {
    die(`cannot open ${settings.itemsDir}: ${err.message}`);
  }
  console.log(`Errand board on http://127.0.0.1:${server.address().port}, ${items.size} items kept`);
});
```

Where the pages left something open, I chose:

- **Report length:** a request body can be up to 1 MiB. Anything longer gets a 413 and is never cut short.
- **Slips in the task list:**
  - It accepts a missing title, priority or `after`, a single ID for `after`, and numbers written as strings.
  - Invalid JSON, a missing or repeated `id`, or a missing prompt refuses the whole list with a 409 that says what is wrong.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling something already done or failed is a 409.
- **Repeat runs:** a task's state is that of its latest run. If you dispatch a finished task again, tasks after it wait until it is done again.
- **Finished tasks:** you can delete a finished task from the list, and tasks after it still count it as done.
- **Unknown task name:** naming a task that isn't in the list gets a 404.
- **Damaged data:** the server names the damaged or missing files, leaves everything untouched and won't start until they are repaired. Carrying on could hand out the same work twice.

Run only one server per `DATA` folder. Two servers on different ports sharing a folder are not protected from each other.