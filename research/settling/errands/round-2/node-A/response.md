Save this as `errand-board.mjs` and start it with `PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs`. I had no way to run code here, so it is untested.

```js
// Errand board: hands work to AI agents over HTTP and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
//
// TASKS is a hand-edited list, read afresh on every dispatch and never written:
//   [{ "id": "a", "title": "...", "prompt": "...", "priority": 5, "after": ["b"] }]
// A larger priority is more important (default 0); ties go to the earlier entry.
//
// DATA holds one file per dispatched item, item-N.json:
//   { "format": 1, "sum": sha256 of JSON.stringify(item), "item": { ... } }
// Later builds must keep reading format 1, or convert it.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

const FORMAT = 1;
const MAX_TEXT = 100_000; // characters in one report
const MAX_BODY = 1_000_000; // bytes; room for MAX_TEXT even when fully escaped
const STATUSES = ['waiting', 'taken', 'done', 'failed', 'cancelled'];

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (message) => new HttpError(409, message);
const badRequest = (message) => new HttpError(400, message);
const notFound = (message) => new HttpError(404, message);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha256 = (text) => createHash('sha256').update(text).digest();

function die(message) {
  console.error(message);
  process.exit(1);
}

// ---------------------------------------------------------------- settings

for (const name of ['PORT', 'TOKEN', 'TASKS', 'DATA']) {
  if (!process.env[name]) die(`Set ${name} in the environment.`);
}
const PORT = Number(process.env.PORT);
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) die('PORT must be a port number.');
const TOKEN_HASH = sha256(process.env.TOKEN);
const TASKS = path.resolve(process.env.TASKS);
const DATA = path.resolve(process.env.DATA);

// ----------------------------------------------------------------- storage

const items = new Map(); // item id -> item, oldest first
const latest = new Map(); // task id -> its most recent item

function syncDir(dir) {
  if (process.platform === 'win32') return; // folders cannot be synced there
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function remember(item) {
  items.set(item.id, item);
  latest.set(item.task, items.get(item.id));
}

// Writes the item durably, and only then lets the rest of the server see it.
function save(item) {
  const file = path.join(DATA, `item-${item.id}.json`);
  const temp = `${file}.tmp`; // a leftover is ignored on load and overwritten later
  const sum = sha256(JSON.stringify(item)).toString('hex');
  try {
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify({ format: FORMAT, sum, item }, null, 2) + '\n');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (err) {
    console.error(`Could not save item ${item.id}: ${err.message}`);
    throw new HttpError(500, 'Could not save, so nothing was changed.');
  }
  try {
    syncDir(DATA);
  } catch (err) {
    // The new version is in place but may not survive a power cut. Neither "saved"
    // nor "not saved" would be true, so stop; a restart reads what is really there.
    die(`Could not confirm the save of item ${item.id}: ${err.message}. Stopping.`);
  }
  items.set(item.id, item);
  // An older item of a re-dispatched task can still change; it must not become the latest.
  const current = latest.get(item.task);
  if (!current || Number(item.id) >= Number(current.id)) latest.set(item.task, item);
}

function readItem(name, id) {
  const stored = JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'));
  if (!isObject(stored)) throw new Error('not a stored item');
  if (stored.format !== FORMAT) {
    throw new Error(`format ${JSON.stringify(stored.format)} is not one this build can read`);
  }
  const { item, sum } = stored;
  if (!isObject(item) || sha256(JSON.stringify(item)).toString('hex') !== sum) {
    throw new Error('the contents do not match their checksum');
  }
  if (
    item.id !== id ||
    typeof item.task !== 'string' ||
    typeof item.prompt !== 'string' ||
    !STATUSES.includes(item.status) ||
    !Array.isArray(item.messages)
  ) {
    throw new Error('fields are missing or wrong');
  }
  return item;
}

function load() {
  const made = fs.mkdirSync(DATA, { recursive: true });
  if (made) {
    // Make the new folders themselves durable, up to the first one created.
    for (let dir = DATA; ; dir = path.dirname(dir)) {
      syncDir(path.dirname(dir));
      if (dir === made || dir === path.dirname(dir)) break;
    }
  }
  const ids = fs
    .readdirSync(DATA)
    .map((name) => /^item-([1-9]\d*)\.json$/.exec(name)?.[1])
    .filter(Boolean)
    .sort((a, b) => Number(a) - Number(b));

  const damage = [];
  let expected = 1;
  for (const id of ids) {
    // Ids are handed out without gaps, so a gap means a file has gone missing.
    for (; expected < Number(id) && damage.length < 20; expected++) {
      damage.push(`item-${expected}.json: missing`);
    }
    expected = Number(id) + 1;
    try {
      remember(readItem(`item-${id}.json`, id));
    } catch (err) {
      damage.push(`item-${id}.json: ${err.message}`);
    }
  }
  if (damage.length) {
    throw new Error(
      `Saved data in ${DATA} is damaged. Nothing was changed.\n  ${damage.join('\n  ')}\n` +
        'Restore these files from a backup, then start again.',
    );
  }
}

// ------------------------------------------------------------ list of tasks

function parseList(text) {
  try {
    return JSON.parse(text);
  } catch (err) {
    // The usual slip in hand-edited JSON is a comma before a closing bracket.
    // Strings are matched whole so that commas inside them are left alone.
    const tidied = text.replace(/"(?:\\.|[^"\\])*"|,(?=\s*[\]}])/g, (m) => (m === ',' ? '' : m));
    try {
      return JSON.parse(tidied);
    } catch {
      throw err;
    }
  }
}

function asId(value) {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function parseTask(entry, id) {
  if (typeof entry.prompt !== 'string' || !entry.prompt.trim()) {
    throw new Error('it needs a prompt');
  }

  const given = entry.priority ?? 0;
  const numeric = typeof given === 'number' || (typeof given === 'string' && given.trim() !== '');
  const priority = numeric ? Number(given) : NaN;
  if (!Number.isFinite(priority)) throw new Error('its priority must be a number');

  const after = [entry.after ?? []].flat().map(asId);
  if (after.includes(null)) throw new Error('its after must be a list of task ids');

  const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title : id;
  return { id, title, prompt: entry.prompt, priority, after };
}

// One bad entry does not stop the others: it is set aside with the reason.
function readTasks() {
  let list;
  try {
    list = parseList(fs.readFileSync(TASKS, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    console.error(`Cannot read ${TASKS}: ${err.message}`);
    throw refuse(`The list of tasks cannot be read: ${err.message}`);
  }
  if (!Array.isArray(list)) throw refuse('The list of tasks cannot be read: it is not a list.');

  const tasks = new Map();
  const broken = new Map(); // task id -> what is wrong with it
  const problems = [];
  list.forEach((entry, i) => {
    const id = isObject(entry) ? asId(entry.id) : null;
    if (id === null) {
      problems.push(`entry ${i + 1} has no usable id`);
    } else if (tasks.has(id) || broken.has(id)) {
      tasks.delete(id);
      broken.set(id, 'its id is used more than once');
    } else {
      try {
        tasks.set(id, parseTask(entry, id));
      } catch (err) {
        broken.set(id, err.message);
      }
    }
  });
  for (const [id, reason] of broken) problems.push(`task "${id}" was skipped: ${reason}`);
  if (problems.length) console.warn(`Problems in ${TASKS}: ${problems.join('; ')}`);
  return { tasks, broken, problems };
}

// A task's most recent dispatch decides whether it counts as done.
const isDone = (taskId) => latest.get(taskId)?.status === 'done';

function pickBest({ tasks, broken, problems }) {
  let best = null;
  const notes = [...problems];
  for (const task of tasks.values()) {
    if (latest.has(task.id)) continue;
    const missing = task.after.filter((id) => !isDone(id));
    if (missing.length === 0) {
      if (!best || task.priority > best.priority) best = task;
    }
    for (const id of missing) {
      if (!tasks.has(id) && !broken.has(id)) {
        notes.push(`task "${task.id}" comes after "${id}", which is not in the list`);
      }
    }
  }
  if (best) return best;
  throw refuse(['No task is ready.', ...notes.map((note) => `Note: ${note}.`)].join(' '));
}

// ----------------------------------------------------------------- actions
// Each of these runs from start to finish without yielding, so two requests can
// never both see an item as waiting.

function needString(body, name) {
  const value = body[name];
  if (typeof value !== 'string' || !value.trim()) {
    throw badRequest(`"${name}" is needed and must be a non-empty string.`);
  }
  return value;
}

function dispatch(body) {
  let wanted = null;
  if (body.task !== undefined) {
    wanted = asId(body.task);
    if (wanted === null) throw badRequest('"task" must be the id of a task.');
  }

  const list = readTasks();
  let task;
  if (wanted === null) {
    task = pickBest(list);
  } else {
    if (list.broken.has(wanted)) {
      throw refuse(`Task "${wanted}" cannot be used: ${list.broken.get(wanted)}.`);
    }
    task = list.tasks.get(wanted);
    if (!task) throw notFound(`There is no task "${wanted}".`);
    const current = latest.get(wanted);
    if (current && (current.status === 'waiting' || current.status === 'taken')) {
      throw refuse(`Task "${wanted}" is already ${current.status} as item ${current.id}.`);
    }
  }

  const item = {
    id: String(items.size + 1),
    task: task.id,
    title: task.title,
    prompt: task.prompt, // a copy: later edits to the list do not alter queued work
    status: 'waiting',
    worker: null,
    dispatchedAt: new Date().toISOString(),
    takenAt: null,
    endedAt: null,
    messages: [],
  };
  save(item);
  return { id: item.id, task: item.task };
}

function take(item, body) {
  const worker = needString(body, 'worker');
  if (item.status !== 'waiting') throw refuse(`Item ${item.id} is already ${item.status}.`);
  const next = { ...item, status: 'taken', worker, takenAt: new Date().toISOString() };
  save(next);
  return { item: next };
}

function report(item, body) {
  const worker = needString(body, 'worker');
  if (typeof body.text !== 'string') throw badRequest('"text" is needed and must be a string.');
  const outcome = body.outcome ?? null;
  if (outcome !== null && outcome !== 'done' && outcome !== 'failed') {
    throw badRequest('"outcome" must be "done" or "failed", or left out for progress.');
  }
  const key = body.key == null ? null : needString(body, 'key');

  if (item.worker === null) throw refuse(`Nobody has taken item ${item.id}.`);
  if (item.worker !== worker) throw refuse(`Item ${item.id} was taken by another worker.`);
  if (key !== null && item.messages.some((m) => m.key === key)) return { ok: true };
  if (body.text.length > MAX_TEXT) {
    throw refuse(`A report may be at most ${MAX_TEXT} characters; this one is ${body.text.length}.`);
  }

  const at = new Date().toISOString();
  const next = {
    ...item,
    messages: [...item.messages, { at, worker, text: body.text, outcome, key }],
  };
  // Only the first outcome counts, and a cancelled item stays cancelled.
  if (outcome !== null && item.status === 'taken') {
    next.status = outcome;
    next.endedAt = at;
  }
  save(next);
  return { ok: true };
}

function cancel(item) {
  if (item.status === 'cancelled') return { ok: true }; // a retry gets the same answer
  if (item.status === 'done' || item.status === 'failed') {
    throw refuse(`Item ${item.id} is already ${item.status}.`);
  }
  save({ ...item, status: 'cancelled', endedAt: new Date().toISOString() });
  return { ok: true };
}

// -------------------------------------------------------------------- http

function authorized(req) {
  const match = /^Bearer +(.+)$/i.exec(req.headers.authorization ?? '');
  return match !== null && timingSafeEqual(sha256(match[1]), TOKEN_HASH);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Keep reading past the limit, without storing, so the client sees the answer.
    if (size <= MAX_BODY) chunks.push(chunk);
    else chunks.length = 0;
  }
  if (size > MAX_BODY) throw refuse(`A request may be at most ${MAX_BODY} bytes.`);
  if (size === 0) return {}; // dispatch and cancel need nothing in the body

  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw badRequest('The body is not valid JSON.');
  }
  if (!isObject(body)) throw badRequest('The body must be a JSON object.');
  return body;
}

function findItem(id) {
  const item = items.get(id);
  if (!item) throw notFound(`There is no item "${id}".`);
  return item;
}

const itemActions = { take, report, cancel };

async function answer(req) {
  if (!authorized(req)) throw new HttpError(401, 'A valid bearer token is needed.');

  const route = `${req.method} ${req.url.split('?')[0]}`;
  if (route === 'POST /api/dispatch') return dispatch(await readBody(req));
  if (route === 'GET /api/queue') {
    return { items: [...items.values()].filter((item) => item.status === 'waiting') };
  }

  let match = /^GET \/api\/queue\/([^/]+)$/.exec(route);
  if (match) return { item: findItem(match[1]) };

  match = /^POST \/api\/queue\/([^/]+)\/(take|report|cancel)$/.exec(route);
  if (match) {
    const [, id, action] = match;
    findItem(id); // an unknown id is 404 whatever the body holds
    const body = await readBody(req);
    return itemActions[action](findItem(id), body); // looked up again: it may have changed
  }
  throw notFound('There is nothing at this path.');
}

const server = http.createServer(async (req, res) => {
  let status = 200;
  let result;
  try {
    result = await answer(req);
  } catch (err) {
    if (res.destroyed || (req.destroyed && !req.complete)) return; // the client went away
    if (err instanceof HttpError) {
      status = err.status;
      result = { error: err.message };
    } else {
      console.error(err);
      status = 500;
      result = { error: 'Something went wrong in the server.' };
    }
  }
  const payload = Buffer.from(JSON.stringify(result));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': payload.length,
    'Cache-Control': 'no-store',
    ...(status === 401 && { 'WWW-Authenticate': 'Bearer' }),
  });
  res.end(payload);
});

server.on('error', (err) => die(`Cannot listen on 127.0.0.1:${PORT}: ${err.message}`));

// Load only once the port is ours, so that during a restart the old process can no
// longer be writing. Loading is synchronous: no request is handled before it ends.
server.listen(PORT, '127.0.0.1', () => {
  try {
    load();
  } catch (err) {
    die(err.message);
  }
  console.log(`Errand board on http://127.0.0.1:${server.address().port} (${items.size} items)`);
});
```

Where the pages left something open, I chose:

- **Priority:** a larger number is more important, and a missing one counts as 0. Ties go to whichever task is earlier in the list. If your list uses 1 as the top priority, flip the `>` in `pickBest`.
- **Dispatching by name:** this works even if the tasks it comes after aren't done. A task name that isn't in the list gets 404.
- **Dispatching a finished task again:** its latest run decides whether it counts as done, so tasks that come after it wait for the new result.
- **Report length:** up to 100,000 characters. Anything longer is refused with 409, not cut short.
- **Slips in the list:** trailing commas, numeric ids, a single string for `after`, and a missing title are all accepted. An entry with a bigger problem, such as no prompt or a duplicate id, is skipped with a reason while the rest keep working.
- **Cancelling:** cancelling twice answers `{ ok: true }`. Cancelling something already done or failed is refused.
- **Damaged data:** the server won't start if a saved file is damaged or there is a gap in the item numbers. It names the files and leaves them alone, so don't delete old item files from `DATA`.

Run only one server per `DATA` folder. Nothing stops a second one on a different port from using the same files.