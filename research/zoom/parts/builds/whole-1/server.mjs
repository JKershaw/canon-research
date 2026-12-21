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
