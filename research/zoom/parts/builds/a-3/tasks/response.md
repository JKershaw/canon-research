```js
// tasks.mjs: holds the work to be done as a tree.

const STORE_NAME = 'tasks';
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority', 'link'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];

// What a field becomes when it is absent, or cleared with null.
// Title and status have no such value.
const DEFAULTS = {
  description: () => '',
  parent: () => null,
  needs: () => [],
  priority: () => 3,
  link: () => null,
};

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';

function isWebAddress(link) {
  return typeof link === 'string' && /^https?:\/\/\S+$/i.test(link) && URL.canParse(link);
}

/**
 * Checks the fields given and fills in cleared ones.
 * Returns { ok: true, fields } or a refusal. Undefined values count as not given.
 */
function readFields(input, allowed, tasks) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('The task details must be an object.');
  }

  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set here.`);
    fields[name] = value === null && Object.hasOwn(DEFAULTS, name) ? DEFAULTS[name]() : value;
  }

  const has = (name) => Object.hasOwn(fields, name);

  if (has('title') && (typeof fields.title !== 'string' || fields.title.trim() === '')) {
    return refuse('A task needs a title.');
  }
  if (has('description') && typeof fields.description !== 'string') {
    return refuse('The description must be text.');
  }
  if (
    has('priority') &&
    !(Number.isInteger(fields.priority) && fields.priority >= 1 && fields.priority <= 4)
  ) {
    return refuse('The priority must be a whole number from 1 to 4.');
  }
  if (has('status') && !STATUSES.includes(fields.status)) {
    return refuse(`The status must be one of ${STATUSES.join(', ')}.`);
  }
  if (has('link') && fields.link !== null && !isWebAddress(fields.link)) {
    return refuse('The link must be an http or https address.');
  }
  if (has('parent') && fields.parent !== null && !tasks.has(fields.parent)) {
    return refuse(`The parent ${String(fields.parent)} does not exist.`);
  }
  if (has('needs')) {
    if (!Array.isArray(fields.needs)) return refuse('Needs must be a list of task IDs.');
    for (const need of fields.needs) {
      if (!tasks.has(need)) return refuse(`The needed task ${String(need)} does not exist.`);
    }
    fields.needs = [...new Set(fields.needs)];
  }

  return { ok: true, fields };
}

function groupChildren(tasks) {
  const children = new Map();
  for (const task of tasks.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task);
  }
  return children;
}

function isOwnAncestor(id, tasks) {
  let current = tasks.get(id).parent;
  while (current !== null) {
    if (current === id) return true;
    current = tasks.get(current).parent;
  }
  return false;
}

/**
 * Whether the task would wait on itself, directly or through others.
 *
 * Each task has two moments, and each waits on others:
 *   start:  the finish of everything it needs, and whatever holds back its parent's start
 *   finish: its own start, and the finish of its children
 *
 * So a parent cannot need its own descendant, nor a child its ancestor, nor can
 * either happen in a roundabout way. Status is ignored on purpose, so reopening
 * a finished task can never create a deadlock.
 */
function waitsOnItself(id, tasks) {
  const children = groupChildren(tasks);

  const waitsFor = (moment) => {
    const [kind, taskId] = moment.split(' ');
    const task = tasks.get(taskId);
    if (kind === 'start') {
      const next = task.needs.map((need) => `finish ${need}`);
      if (task.parent !== null) next.push(`start ${task.parent}`);
      return next;
    }
    return [
      `start ${taskId}`,
      ...(children.get(taskId) ?? []).map((child) => `finish ${child.id}`),
    ];
  };

  const returnsTo = (origin) => {
    const seen = new Set();
    const pending = [origin];
    while (pending.length > 0) {
      for (const next of waitsFor(pending.pop())) {
        if (next === origin) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        pending.push(next);
      }
    }
    return false;
  };

  // The tree was sound before the change, so any new loop passes through this task.
  return returnsTo(`start ${id}`) || returnsTo(`finish ${id}`);
}

function checkShape(id, tasks) {
  if (isOwnAncestor(id, tasks)) return refuse(`${id} cannot be its own ancestor.`);
  if (waitsOnItself(id, tasks)) return refuse(`${id} would end up waiting on itself.`);
  return null;
}

export function createTasks({ store, now = Date.now }) {
  const saved = structuredClone(store.get(STORE_NAME)) ?? { next: 1, tasks: [] };

  // Tasks are kept in the order they were added. Neither the map nor the tasks in
  // it are changed in place: each change builds a new map, which takes over only
  // once it is on disk.
  let next = saved.next;
  let tasks = new Map(saved.tasks.map((task) => [task.id, task]));

  function commit(newTasks, newNext) {
    store.set(STORE_NAME, { next: newNext, tasks: [...newTasks.values()] });
    tasks = newTasks;
    next = newNext;
  }

  function add(input = {}) {
    const read = readFields(input, ADD_FIELDS, tasks);
    if (!read.ok) return read;
    const { fields } = read;
    if (!Object.hasOwn(fields, 'title')) return refuse('A task needs a title.');

    const id = `T-${next}`;
    const task = {
      id,
      title: fields.title,
      description: fields.description ?? DEFAULTS.description(),
      parent: fields.parent ?? DEFAULTS.parent(),
      needs: fields.needs ?? DEFAULTS.needs(),
      priority: fields.priority ?? DEFAULTS.priority(),
      link: fields.link ?? DEFAULTS.link(),
      status: 'todo',
      created: now(),
    };

    const changed = new Map(tasks).set(id, task);
    // Even a new task can close a loop: its parent waits on it, and it may need
    // something that waits on its parent.
    const problem = checkShape(id, changed);
    if (problem) return problem;

    commit(changed, next + 1);
    return { ok: true, id };
  }

  function update(id, changes = {}) {
    const before = tasks.get(id);
    if (!before) return refuse(`There is no task ${String(id)}.`);

    const read = readFields(changes, UPDATE_FIELDS, tasks);
    if (!read.ok) return read;
    const { fields } = read;
    if (Object.keys(fields).length === 0) return { ok: true };

    const after = { ...before, ...fields };
    const changed = new Map(tasks).set(id, after);

    if (Object.hasOwn(fields, 'parent') || Object.hasOwn(fields, 'needs')) {
      const problem = checkShape(id, changed);
      if (problem) return problem;
    }

    if (after.status === 'done' && before.status !== 'done') {
      const open = [...changed.values()].filter((task) => task.parent === id && isOpen(task));
      if (open.length > 0) {
        const names = open.map((task) => task.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    commit(changed, next);
    return { ok: true };
  }

  function get(id) {
    const task = tasks.get(id);
    return task ? structuredClone(task) : null;
  }

  function all() {
    return [...tasks.values()].map((task) => structuredClone(task));
  }

  function ready() {
    const hasOpenChild = new Set();
    const neededBy = new Map(); // task ID -> how many unfinished tasks need it directly
    for (const task of tasks.values()) {
      if (!isOpen(task)) continue;
      if (task.parent !== null) hasOpenChild.add(task.parent);
      for (const need of task.needs) neededBy.set(need, (neededBy.get(need) ?? 0) + 1);
    }

    const needsMet = (task) => task.needs.every((need) => !isOpen(tasks.get(need)));

    const canStart = (task) => {
      if (task.status !== 'todo' || hasOpenChild.has(task.id)) return false;
      for (let at = task; at; at = tasks.get(at.parent)) {
        if (!needsMet(at)) return false;
      }
      return true;
    };

    // The sort is stable and tasks are in the order they were added, so ties
    // stay oldest first even if the clock has moved backwards.
    return [...tasks.values()]
      .filter(canStart)
      .sort(
        (a, b) =>
          a.priority - b.priority || (neededBy.get(b.id) ?? 0) - (neededBy.get(a.id) ?? 0),
      )
      .map((task) => structuredClone(task));
  }

  return { add, update, get, all, ready };
}
```

I haven't run this. Where the page left something open, I chose the following:

- **Waiting on itself:** this covers the tree as well as `needs`. A parent can't need its own descendant and a child can't need its ancestor, even through other tasks, because neither could ever finish. The check ignores status, so reopening a finished task can't create a deadlock.
- **Finished parents:** you can still add or reopen a child under a `done` or `dropped` parent, since the page only refuses finishing the parent. The parent's status doesn't change.
- **Clearing fields:** `null` resets `description`, `parent`, `needs`, `priority` or `link` to its default. `undefined` counts as not given.
- **Unknown fields:** these are refused, not ignored. That includes `status` in `add`, and `id` or `created` in `update`.
- **Failed writes:** if the store throws while saving, the error reaches the caller and the tasks in memory stay as they were.