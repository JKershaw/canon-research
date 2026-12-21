```js
// server.mjs: joins the parts and serves them over HTTP on this machine.

import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';

import { openStore } from './store.mjs';
import { createTasks } from './tasks.mjs';
import { createQueue } from './queue.mjs';
import { writePrompt } from './prompts.mjs';
import { renderPage } from './page.mjs';

const ADDRESS = '127.0.0.1';
const MAX_BODY = 1024 * 1024;
const CLOSE_GRACE = 1000;

const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority', 'link'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];

// An answer other than 200 that the caller is meant to see.
class Answer extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The client went away before its request was complete.
class Gone extends Error {}

const refuse = (reason) => new Answer(409, reason);
const notFound = (what) => new Answer(404, `There is no such ${what}.`);

// Turns a part's refusal into a 409 and passes anything else through.
function accepted(result) {
  if (!result.ok) throw refuse(result.reason);
  return result;
}

export async function start({ dir, port = 0, token, now = Date.now }) {
  if (typeof token !== 'string' || token === '') {
    throw new Error('A token is needed to start the server.');
  }

  const store = openStore(dir);
  const tasks = createTasks({ store, now });
  const queue = createQueue({ store, now });
  const api = createApi({ store, tasks, queue });
  const tokenHash = sha256(token);

  async function handle(req, res) {
    if (!isLocalHost(req.headers.host)) {
      throw new Answer(403, 'This server only answers to this machine.');
    }

    const path = req.url.split('?', 1)[0];

    if (path === '/' && (req.method === 'GET' || req.method === 'HEAD')) {
      const html = renderPage({ tasks: tasks.all(), items: queue.all(), now: now() });
      send(res, 200, 'text/html; charset=utf-8', html);
      return;
    }

    if (!path.startsWith('/api/')) throw notFound('path');
    if (!hasToken(req.headers.authorization, tokenHash)) {
      throw new Answer(401, 'The token is missing or wrong.');
    }

    const route = api.find(req.method, path);
    if (!route) throw notFound('path');

    const body = route.body ? parseBody(await readBody(req), route.body) : undefined;

    // From here on everything is synchronous, so requests never interleave.
    api.settle();
    sendJson(res, 200, route.run({ id: route.id, body }));
  }

  // A missing Host is let through by Node so that it gets our own 403.
  const server = createServer({ requireHostHeader: false }, (req, res) => {
    handle(req, res).catch((error) => {
      if (error instanceof Gone) {
        res.destroy();
        return;
      }
      const known = error instanceof Answer;
      if (!known) console.error(error);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (known && error.status === 401) res.setHeader('WWW-Authenticate', 'Bearer');
      sendJson(res, known ? error.status : 500, {
        error: known ? error.message : 'Something went wrong.',
      });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, ADDRESS, () => {
      server.off('error', reject);
      server.on('error', (error) => console.error(error));
      resolve();
    });
  });

  let closing = null;
  function close() {
    closing ??= new Promise((resolve, reject) => {
      // Let requests under way finish, but do not wait on a stalled client.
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

  return { url: `http://${ADDRESS}:${server.address().port}`, close };
}

function createApi({ store, tasks, queue }) {
  // Taking or reporting changes the queue and then the tree. What is about to
  // happen is noted on disk first, so that if we stop between the two, the
  // tree still catches up. A retried report could not do that, being a repeat.
  let pending = store.get('follow');

  function clearPending() {
    store.set('follow', null);
    pending = null;
  }

  // Finishes a change to the tree that was interrupted.
  function settle() {
    if (!pending) return;
    const item = findItem(pending.item);
    if (item && item.status === pending.became) moveTask(pending);
    clearPending();
  }

  // Runs `act` on an item and, if it is accepted and counts, moves its task.
  function follow(item, { became, to }, act, counts = () => true) {
    const note = { item: item.id, task: item.task, became, to };
    pending = note;
    store.set('follow', note);
    const result = act();
    if (result.ok && counts(result)) moveTask(note);
    clearPending();
    return result;
  }

  function moveTask({ item, task: id, to }) {
    const task = tasks.get(id);
    if (!task || task.status === to) return;
    if (to === 'todo') {
      // Do not reopen a task a person has settled, or one that another
      // worker is still busy with.
      if (task.status !== 'doing') return;
      const busy = queue
        .all()
        .some((other) => other.task === id && other.id !== item && other.status === 'taken');
      if (busy) return;
    }
    // The queue has already said yes, so a refusal here is not the caller's.
    const result = tasks.update(id, { status: to });
    if (!result.ok) console.error(`Task ${id} could not become ${to}: ${result.reason}`);
  }

  function findItem(id) {
    return queue.all().find((item) => item.id === id) ?? null;
  }

  function needItem(id) {
    const item = findItem(id);
    if (!item) throw notFound('item');
    return item;
  }

  function needTask(id) {
    const task = typeof id === 'string' ? tasks.get(id) : null;
    if (!task) throw notFound('task');
    return task;
  }

  function ancestorsOf(task) {
    const found = [];
    const seen = new Set([task.id]);
    let id = task.parent;
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      const parent = tasks.get(id);
      if (!parent) break;
      found.unshift(parent);
      id = parent.parent;
    }
    return found;
  }

  function chooseTask(wanted) {
    const ready = tasks.ready();
    if (wanted !== undefined && wanted !== null) {
      const { id } = needTask(wanted);
      const task = ready.find((candidate) => candidate.id === id);
      if (!task) throw refuse('That task is not ready.');
      return task;
    }
    const waiting = new Set(queue.poll().map((item) => item.task));
    const task = ready.find((candidate) => !waiting.has(candidate.id));
    if (!task) {
      throw refuse(ready.length ? 'Every ready task is already waiting.' : 'Nothing is ready.');
    }
    return task;
  }

  function addTask({ body }) {
    checkFields(body, ADD_FIELDS);
    return { id: accepted(tasks.add(body)).id };
  }

  function updateTask({ id, body }) {
    needTask(id);
    checkFields(body, UPDATE_FIELDS);
    accepted(tasks.update(id, body));
    return { ok: true };
  }

  function dispatch({ body }) {
    const task = chooseTask(body.task);
    const needed = task.needs
      .map((id) => tasks.get(id))
      .filter((other) => other && other.status === 'done');
    const prompt = writePrompt({ task, ancestors: ancestorsOf(task), needed });
    const { id } = accepted(queue.add({ task: task.id, prompt }));
    return { id, task: task.id };
  }

  function take({ id, body }) {
    const item = needItem(id);
    const result = follow(item, { became: 'taken', to: 'doing' }, () =>
      queue.take(id, body.worker),
    );
    return { item: accepted(result).item };
  }

  function report({ id, body }) {
    const item = needItem(id);
    const { worker, text, outcome, key } = body;
    const act = () => queue.report(id, worker, { text, outcome, key });

    const settled = item.status === 'done' || item.status === 'failed';
    const ends = outcome === 'done' || outcome === 'failed';
    const result =
      ends && !settled
        ? follow(
            item,
            { became: outcome, to: outcome === 'done' ? 'done' : 'todo' },
            act,
            ({ first }) => first,
          )
        : act();

    accepted(result);
    return { ok: true };
  }

  function cancel({ id }) {
    const item = needItem(id);
    const act = () => queue.cancel(id);
    // If the queue lets a taken item be cancelled, nobody is on its task now.
    const result =
      item.status === 'taken' ? follow(item, { became: 'cancelled', to: 'todo' }, act) : act();
    accepted(result);
    return { ok: true };
  }

  // `body` is 'required', or 'optional' where sending nothing means `{}`.
  const routes = [
    ['GET', '/api/tasks', null, () => ({ tasks: tasks.all() })],
    ['POST', '/api/tasks', 'required', addTask],
    ['PATCH', '/api/tasks/:id', 'required', updateTask],
    ['GET', '/api/ready', null, () => ({ tasks: tasks.ready() })],
    ['POST', '/api/dispatch', 'optional', dispatch],
    ['GET', '/api/queue', null, () => ({ items: queue.poll() })],
    ['POST', '/api/queue/:id/take', 'required', take],
    ['POST', '/api/queue/:id/report', 'required', report],
    ['POST', '/api/queue/:id/cancel', 'optional', cancel],
  ].map(([method, pattern, body, run]) => ({ method, parts: pattern.split('/'), body, run }));

  function find(method, path) {
    const parts = path.split('/');
    for (const route of routes) {
      if (route.method !== method || route.parts.length !== parts.length) continue;
      let id;
      const matches = route.parts.every((part, i) => {
        if (part !== ':id') return part === parts[i];
        id = decode(parts[i]);
        return Boolean(id);
      });
      if (matches) return { body: route.body, run: route.run, id };
    }
    return null;
  }

  settle();
  return { find, settle };
}

// Saying yes to a misspelt field would quietly lose it.
function checkFields(body, allowed) {
  const unknown = Object.keys(body).find((name) => !allowed.includes(name));
  if (unknown !== undefined) {
    throw refuse(`A task has no field ${JSON.stringify(unknown)} that can be set here.`);
  }
}

function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

function isLocalHost(host) {
  return /^(?:127\.0\.0\.1|localhost)(?::\d*)?$/i.test(host ?? '');
}

function sha256(text) {
  return createHash('sha256').update(text).digest();
}

function hasToken(header, tokenHash) {
  const match = /^Bearer +(.+)$/i.exec(header ?? '');
  return match !== null && timingSafeEqual(sha256(match[1]), tokenHash);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    const tooLarge = () => {
      req.off('data', onData);
      // Discard the rest, so the client gets the answer and not a reset.
      req.resume();
      reject(new Answer(413, 'The body is over 1 MB.'));
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) tooLarge();
      else chunks.push(chunk);
    };

    req.on('error', () => reject(new Gone()));
    req.on('close', () => reject(new Gone())); // No effect once settled.
    req.on('end', () => resolve(Buffer.concat(chunks)));

    if (Number(req.headers['content-length']) > MAX_BODY) tooLarge();
    else req.on('data', onData);
  });
}

function parseBody(bytes, need) {
  if (bytes.length === 0 && need === 'optional') return {};
  let value;
  try {
    value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    value = null;
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Answer(400, 'The body must be a JSON object.');
  }
  return value;
}

function sendJson(res, status, value) {
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

function send(res, status, type, text) {
  const bytes = Buffer.from(text);
  res.writeHead(status, {
    'Content-Type': type,
    'Content-Length': bytes.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
  });
  res.end(bytes);
}
```

I haven't run this. These are the choices I made where the page was open:

- **Interrupted changes:** taking or reporting touches the queue and then the tree. The server first writes a note to the store under the name `follow`, so a crash between the two is repaired on the next start or API request. No other part should use that name.
- **Failed reports:** `failed` only reopens a task that is still `doing` and has no other worker on it. It won't undo a task someone has already marked done or dropped.
- **Cancelling a taken item:** if the queue allows it, the task goes back to `todo`.
- **Expired items:** the page doesn't say what happens to the task, so an item that expires after being taken leaves it `doing` until someone changes it.
- **Dispatching by name:** a ready task named explicitly is queued even if it already has an item waiting. It is only passed over when the server picks.
- **Unknown fields:** adding or changing a task with a field that can't be set gets a 409, so a typo isn't silently dropped.
- **Empty bodies:** these are accepted for `dispatch` and `cancel`, and get a 400 elsewhere.
- **Wrong method:** a known path with the wrong method gets a 404.
- **Missing token:** `start` rejects if `token` is missing or empty.