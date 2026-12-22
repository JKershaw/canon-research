This is one file with no dependencies. I haven't run it. Save it as `errand-board.mjs` and start it with:

`PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs`

```js
// Errand board: hands work to AI agents and remembers what they said.
//
//   PORT=8080 TOKEN=secret TASKS=./tasks.json DATA=./data node errand-board.mjs
//
// TASKS is a hand-edited JSON list, read afresh on every dispatch, never written:
//   [{ "id": "a", "title": "...", "prompt": "...", "priority": 5, "after": ["b"] }]
//   A higher priority goes first (default 0); ties go in file order.
//   "after" is a task id or a list of them, all of which must be done first.
//
// DATA/items/N.json holds one queue item each, as readable JSON:
//   { format, version, checksum, item }
//   checksum is the SHA-256 of JSON.stringify(item).
//   item.state is waiting, taken, done, failed or cancelled.
//   What the agent said is in item.report.

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

const FORMAT = 'errand-board-item';
const VERSION = 1;
const STATES = new Set(['waiting', 'taken', 'done', 'failed', 'cancelled']);
const MAX_BODY = 10 * 1024 * 1024;

// The API leaves the words for "outcome" open. These count as success. Any other
// word is kept exactly as sent, but does not unlock the tasks that come after.
const SUCCESS = new Set([
  'done', 'ok', 'success', 'successful', 'succeeded',
  'complete', 'completed', 'finished', 'pass', 'passed',
]);

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const refuse = (message) => new ApiError(409, message);
const notFound = (message) => new ApiError(404, message);

const sha256 = (data) => createHash('sha256').update(data);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function die(message) {
  console.error(`errand-board: ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------- task list

function taskId(value) {
  if (typeof value === 'string' && value.trim() !== '') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readTasks(file) {
  let list;
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    throw refuse(`The task list cannot be read: ${err.message}`);
  }
  if (!Array.isArray(list)) throw refuse('The task list must be a JSON array');

  const tasks = new Map();
  list.forEach((raw, index) => {
    const bad = (why) => refuse(`Task list, entry ${index + 1}: ${why}`);
    if (!isObject(raw)) throw bad('must be an object');
    const id = taskId(raw.id);
    if (id === null) throw bad('needs an "id"');
    if (tasks.has(id)) throw bad(`the id "${id}" is used twice`);
    if (typeof raw.prompt !== 'string' || raw.prompt.trim() === '') {
      throw bad(`"${id}" needs a "prompt"`);
    }
    const title = raw.title ?? id;
    if (typeof title !== 'string') throw bad(`the "title" of "${id}" must be text`);
    const priority = raw.priority ?? 0;
    if (typeof priority !== 'number' || !Number.isFinite(priority)) {
      throw bad(`the "priority" of "${id}" must be a number`);
    }
    const listed = raw.after ?? [];
    const after = (Array.isArray(listed) ? listed : listed === '' ? [] : [listed]).map(taskId);
    if (after.includes(null)) throw bad(`"after" of "${id}" must be a task id or a list of them`);
    tasks.set(id, { id, title, prompt: raw.prompt, priority, after });
  });
  return tasks;
}

// ------------------------------------------------------------------ storage

function syncDir(dir) {
  if (process.platform === 'win32') return; // Windows cannot fsync a folder
  const fd = fs.openSync(dir, 'r');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

class Store {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'items');
    this.items = new Map(); // id -> item, in the order they were dispatched
    this.broken = false;
    this.#makeFolder();
    this.#load();
  }

  #makeFolder() {
    const first = fs.mkdirSync(this.dir, { recursive: true });
    syncDir(this.dir);
    if (!first) return;
    // Make every newly created folder itself durable, by syncing its parent.
    const top = path.dirname(path.resolve(first));
    let dir = path.resolve(this.dir);
    while (dir !== top && dir !== path.dirname(dir)) {
      dir = path.dirname(dir);
      syncDir(dir);
    }
  }

  #load() {
    // "N.json.tmp" is a save that never finished and was never acknowledged.
    const numbers = fs.readdirSync(this.dir)
      .map((name) => /^([1-9]\d*)\.json$/.exec(name))
      .filter(Boolean)
      .map((match) => Number(match[1]))
      .sort((a, b) => a - b);

    const problems = [];
    let expected = 1;
    for (const n of numbers) {
      if (n > expected) {
        const range = n - 1 === expected ? `${expected}.json` : `${expected}.json to ${n - 1}.json`;
        problems.push(`${path.join(this.dir, range)}: missing`);
      }
      expected = n + 1;
      const file = path.join(this.dir, `${n}.json`);
      try {
        this.items.set(String(n), this.#read(file, String(n)));
      } catch (err) {
        problems.push(`${file}: ${err.message}`);
      }
    }
    if (problems.length > 0) {
      throw new Error(
        `Saved data is damaged. Nothing has been changed.\n  ${problems.join('\n  ')}\n` +
        'Restore these files from a backup, then start again.',
      );
    }
  }

  #read(file, id) {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isObject(record) || record.format !== FORMAT) throw new Error('not an errand board item');
    if (record.version !== VERSION) {
      throw new Error(`version ${record.version} is not one this build can read (it reads ${VERSION})`);
    }
    const { item } = record;
    if (!isObject(item) || sha256(JSON.stringify(item)).digest('hex') !== record.checksum) {
      throw new Error('the contents do not match the checksum');
    }
    if (item.id !== id || typeof item.task !== 'string' || !STATES.has(item.state)) {
      throw new Error('the contents are not a valid item');
    }
    return item;
  }

  nextId() {
    return String(this.items.size + 1);
  }

  // Returns only once the item is on disk. Memory changes after the disk does,
  // so a failed save leaves both as they were.
  save(item) {
    if (this.broken) {
      throw new Error('An earlier save failed part way. Check the disk and restart the server');
    }
    const file = path.join(this.dir, `${item.id}.json`);
    const temp = `${file}.tmp`;
    const checksum = sha256(JSON.stringify(item)).digest('hex');
    const text = `${JSON.stringify({ format: FORMAT, version: VERSION, checksum, item }, null, 2)}\n`;

    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
    try {
      syncDir(this.dir);
    } catch (err) {
      // The new version is visible but may not last, so memory and disk could
      // disagree. Stop saving until a restart reads what is really there.
      this.broken = true;
      throw err;
    }
    this.items.set(item.id, item);
  }
}

// Two servers on one DATA folder could hand the same item out twice. A listening
// socket works as the lock, because the system releases it however the process ends.
// Expects the current directory to be DATA, which keeps the socket path short.
async function lockFolder() {
  const address = process.platform === 'win32'
    ? `\\\\.\\pipe\\errand-board-${sha256(process.cwd().toLowerCase()).digest('hex')}`
    : 'lock.sock';

  const listen = () => new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', reject);
    server.listen(address, () => {
      server.unref();
      resolve();
    });
  });
  const someoneAnswers = () => new Promise((resolve) => {
    const socket = net.connect(address);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', (err) => resolve(!['ECONNREFUSED', 'ENOENT'].includes(err.code)));
  });

  try {
    await listen();
  } catch (err) {
    if (err.code !== 'EADDRINUSE') {
      console.warn(`errand-board: cannot lock the DATA folder (${err.message}). ` +
        'Make sure only one server uses it.');
      return;
    }
    if (await someoneAnswers()) throw new Error('Another errand board is already using this DATA folder');
    fs.rmSync(address, { force: true }); // left behind by a server that has stopped
    await listen();
  }
}

// -------------------------------------------------------------------- board

class Board {
  constructor(store, tasksFile) {
    this.store = store;
    this.tasksFile = tasksFile;
  }

  // Where each task stands: "done" if it ever was, otherwise its latest state.
  #history() {
    const history = new Map();
    for (const item of this.store.items.values()) {
      if (history.get(item.task) !== 'done') history.set(item.task, item.state);
    }
    return history;
  }

  // Why a task cannot be dispatched, or null if it can.
  #obstacle(task, tasks, history) {
    const state = history.get(task.id);
    if (state === 'done') return `"${task.id}" is already done`;
    if (state === 'waiting') return `"${task.id}" is already in the queue`;
    if (state === 'taken') return `"${task.id}" is already with a worker`;
    const needs = task.after
      .filter((id) => history.get(id) !== 'done')
      .map((id) => `"${id}"${tasks.has(id) ? '' : ' (not in the task list)'}`);
    return needs.length > 0 ? `"${task.id}" has to wait for ${needs.join(', ')}` : null;
  }

  #choose(tasks, history) {
    const ready = [];
    const reasons = [];
    for (const task of tasks.values()) {
      const obstacle = this.#obstacle(task, tasks, history);
      const state = history.get(task.id);
      if (obstacle) {
        if (state !== 'done') reasons.push(obstacle);
      } else if (state) {
        // Retrying automatically could loop forever on a task that always fails.
        reasons.push(`"${task.id}" was ${state === 'failed' ? 'not successful' : state}, dispatch it by name to try again`);
      } else {
        ready.push(task);
      }
    }
    if (ready.length === 0) {
      const more = reasons.length > 5 ? `; and ${reasons.length - 5} more` : '';
      const detail = reasons.length > 0 ? `: ${reasons.slice(0, 5).join('; ')}${more}` : '';
      throw refuse(`No task is ready${detail}`);
    }
    return ready.sort((a, b) => b.priority - a.priority)[0]; // stable: ties keep file order
  }

  dispatch(body) {
    let wanted = null;
    if (Object.hasOwn(body, 'task')) {
      wanted = taskId(body.task);
      if (wanted === null) throw refuse('"task" must be a task id. Leave it out to get the best ready task');
    }
    const tasks = readTasks(this.tasksFile);
    const history = this.#history();

    let task;
    if (wanted === null) {
      task = this.#choose(tasks, history);
    } else {
      task = tasks.get(wanted);
      if (!task) throw notFound(`There is no task "${wanted}"`);
      const obstacle = this.#obstacle(task, tasks, history);
      if (obstacle) throw refuse(obstacle);
    }

    // The prompt is copied, so later edits to the list do not change queued work.
    const item = {
      id: this.store.nextId(),
      task: task.id,
      title: task.title,
      prompt: task.prompt,
      priority: task.priority,
      state: 'waiting',
      queuedAt: new Date().toISOString(),
    };
    this.store.save(item);
    return { id: item.id, task: item.task };
  }

  queue() {
    const items = [...this.store.items.values()]
      .filter((item) => item.state === 'waiting')
      .sort((a, b) => b.priority - a.priority)
      .map(publicItem);
    return { items };
  }

  take(id, body) {
    const item = this.#find(id);
    const worker = requireName(body, 'worker');
    // A worker whose answer got lost may ask again. It is still the only one.
    if (item.state === 'taken' && item.worker === worker) return { item: publicItem(item) };
    if (item.state === 'taken') throw refuse('Another worker already has this item');
    if (item.state !== 'waiting') throw refuse(`This item is over (${item.state})`);
    const taken = { ...item, state: 'taken', worker, takenAt: new Date().toISOString() };
    this.store.save(taken);
    return { item: publicItem(taken) };
  }

  report(id, body) {
    const item = this.#find(id);
    const worker = requireName(body, 'worker');
    const key = requireName(body, 'key');
    const outcome = requireName(body, 'outcome');
    if (typeof body.text !== 'string') throw refuse('"text" must be a string');

    if (item.state === 'waiting') throw refuse('Take this item before reporting on it');
    if (item.worker !== worker) throw refuse('This item does not belong to this worker');
    if (item.report?.key === key) return { ok: true };
    if (item.state === 'cancelled') throw refuse('This item was cancelled');
    if (item.state !== 'taken') throw refuse('This item already has a report');

    const succeeded = SUCCESS.has(outcome.trim().toLowerCase());
    this.store.save({
      ...item,
      state: succeeded ? 'done' : 'failed',
      report: { key, outcome, text: body.text, at: new Date().toISOString() },
    });
    if (!succeeded) {
      console.warn(`errand-board: item ${id} (task ${JSON.stringify(item.task)}) ended with outcome ` +
        `${JSON.stringify(outcome)}, which does not count as success`);
    }
    return { ok: true };
  }

  cancel(id) {
    const item = this.#find(id);
    if (item.state === 'cancelled') return { ok: true };
    if (item.state !== 'waiting' && item.state !== 'taken') {
      throw refuse('This item already has a report');
    }
    this.store.save({ ...item, state: 'cancelled', cancelledAt: new Date().toISOString() });
    return { ok: true };
  }

  #find(id) {
    const item = this.store.items.get(id);
    if (!item) throw notFound(`There is no item "${id}"`);
    return item;
  }
}

function publicItem({ id, task, title, prompt, priority, queuedAt, worker, takenAt }) {
  return { id, task, title, prompt, priority, queuedAt, worker, takenAt };
}

function requireName(body, field) {
  const value = body[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw refuse(`"${field}" must be a string that is not empty`);
  }
  return value;
}

// --------------------------------------------------------------------- http

function findRoute(board, method, pathname) {
  if (method === 'GET' && pathname === '/api/queue') return () => board.queue();
  if (method !== 'POST') return null;
  if (pathname === '/api/dispatch') return (body) => board.dispatch(body);
  const match = /^\/api\/queue\/([^/]+)\/(take|report|cancel)$/.exec(pathname);
  return match ? (body) => board[match[2]](match[1], body) : null;
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY) chunks.push(chunk);
    else chunks.length = 0; // keep reading so the client gets to see the answer
  }
  if (size > MAX_BODY) throw refuse(`The body is larger than ${MAX_BODY} bytes`);
  if (size === 0) return {}; // no body at all, as is natural for cancel
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new ApiError(400, 'The body is not valid JSON');
  }
  if (!isObject(body)) throw new ApiError(400, 'The body must be a JSON object');
  return body;
}

function createApp(board, token) {
  const expected = sha256(token).digest();
  const authorized = (header = '') => {
    const match = /^Bearer +(.+)$/i.exec(header);
    // Node decodes headers as latin1; turn them back into the bytes that were sent.
    const given = sha256(Buffer.from(match ? match[1] : '', 'latin1')).digest();
    return timingSafeEqual(given, expected) && match !== null;
  };

  const answer = async (req) => {
    if (!authorized(req.headers.authorization)) throw new ApiError(401, 'Missing or wrong token');
    const run = findRoute(board, req.method, req.url.split('?')[0]);
    if (!run) throw notFound('There is nothing at this path');
    const body = req.method === 'POST' ? await readBody(req) : {};
    // From here on everything is synchronous, so requests cannot interleave.
    return run(body);
  };

  return http.createServer(async (req, res) => {
    let status = 200;
    let result;
    try {
      result = await answer(req);
    } catch (err) {
      if (req.destroyed && !req.complete) return; // the client went away
      status = err instanceof ApiError ? err.status : 500;
      if (status === 500) console.error('errand-board:', err);
      result = { error: status === 500 ? 'The server could not do this. Its log says why' : err.message };
    }
    const text = JSON.stringify(result);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store',
    };
    if (status === 401) headers['WWW-Authenticate'] = 'Bearer';
    res.writeHead(status, headers);
    res.end(text);
  });
}

// -------------------------------------------------------------------- start

async function main() {
  const { PORT, TOKEN, TASKS, DATA } = process.env;
  const missing = Object.entries({ PORT, TOKEN, TASKS, DATA })
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  if (missing.length > 0) die(`set ${missing.join(', ')} in the environment`);
  if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) die('PORT must be a number from 0 to 65535');

  const tasksFile = path.resolve(TASKS);
  const dataDir = path.resolve(DATA);

  let store;
  try {
    // The first Store call below makes these folders durable; the lock needs them now.
    const created = fs.mkdirSync(dataDir, { recursive: true });
    if (created) {
      const top = path.dirname(path.resolve(created));
      for (let dir = dataDir; dir !== top;) {
        dir = path.dirname(dir);
        syncDir(dir);
      }
    }
    process.chdir(fs.realpathSync(dataDir));
    await lockFolder();
    store = new Store(dataDir);
  } catch (err) {
    die(err.message);
  }

  try {
    readTasks(tasksFile);
  } catch (err) {
    console.warn(`errand-board: ${err.message}. Dispatching is refused until this is fixed.`);
  }

  const server = createApp(new Board(store, tasksFile), TOKEN);
  server.on('error', (err) => die(err.message));
  server.listen(Number(PORT), '127.0.0.1', () => {
    console.log(`errand-board: listening on http://127.0.0.1:${server.address().port}`);
  });
}

await main();
```

The pages left these points open, and I chose:

- **Priority:** a higher number goes first, and ties go in file order. `after` can be one ID or a list of IDs.
- **Outcome:** `done`, `ok`, `success`, `completed` and similar words count as success. Any other word is saved as sent, but it doesn't unlock the tasks that depend on it. One report closes the item.
- **Retries:** a failed or cancelled task is only sent out again when you dispatch it by name. That stops a task that always fails from looping. A task that is done can't be dispatched again, so give it a new ID to repeat it.
- **Lost answers:** if the same worker takes the same item twice, it gets the item again. Every agent therefore needs its own `worker` name.
- **Stuck workers:** nothing times out. If an agent dies while holding an item, cancel the item and dispatch the task by name.
- **Reading reports:** the API has no request for this, so I didn't add one. Each item is a readable file, `DATA/items/N.json`, with the agent's words under `item.report`.
- **Damaged or missing records:** the server lists the affected files, changes nothing and won't start until you restore them. Don't edit or delete those files by hand, because each one carries a checksum. It can't detect that the newest files were deleted.
- **Errors outside the table:** a failed save answers 500, and the item stays as it was. If the failure comes at the very last step, the server refuses further saves until you restart it.