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
