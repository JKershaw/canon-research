This is `tasks.mjs`. I haven't run it or tested it against a real `store.mjs`.

```js
// tasks.mjs: holds the work to be done as a tree.

const STORE_NAME = 'tasks';
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];
const DEFAULT_PRIORITY = 3;

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const isSettled = (task) => task.status === 'done' || task.status === 'dropped';
const copy = (task) => ({ ...task, needs: [...task.needs] });

/**
 * Checks the shape of the given fields, without looking at other tasks.
 * Fields that are undefined count as not given.
 */
function readFields(input, allowed) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('Task details must be given as an object.');
  }
  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`The field "${name}" cannot be set.`);
    fields[name] = value;
  }

  if ('title' in fields && (typeof fields.title !== 'string' || fields.title.trim() === '')) {
    return refuse('A task needs a title that is not blank.');
  }
  if ('description' in fields) {
    fields.description ??= '';
    if (typeof fields.description !== 'string') return refuse('The description must be text.');
  }
  if ('parent' in fields && fields.parent !== null && typeof fields.parent !== 'string') {
    return refuse('The parent must be a task ID.');
  }
  if ('needs' in fields) {
    fields.needs ??= [];
    if (!Array.isArray(fields.needs) || !fields.needs.every((id) => typeof id === 'string')) {
      return refuse('Needs must be a list of task IDs.');
    }
    fields.needs = [...new Set(fields.needs)];
  }
  if (
    'priority' in fields &&
    !(Number.isInteger(fields.priority) && fields.priority >= 1 && fields.priority <= 4)
  ) {
    return refuse('Priority must be a whole number from 1 (urgent) to 4 (low).');
  }
  if ('status' in fields && !STATUSES.includes(fields.status)) {
    return refuse(`Status must be one of ${STATUSES.join(', ')}.`);
  }
  return { ok: true, fields };
}

function isOwnAncestor(id, tasks) {
  const seen = new Set();
  let current = tasks.get(id).parent;
  while (current !== null && !seen.has(current)) {
    if (current === id) return true;
    seen.add(current);
    current = tasks.get(current).parent;
  }
  return false;
}

/**
 * Looks for a loop of waiting that passes through the given task.
 *
 * Needs are not the only way to wait. A task cannot start until its ancestors'
 * needs are settled, and cannot finish until its children have. So each task
 * has two moments, start and finish:
 *   start  waits on the finish of each need, and on whatever the parent's start waits on
 *   finish waits on the task's own start, and on the finish of each child
 * This catches, for example, a task that needs its own child or its own parent.
 * Status is ignored, because a settled task can be reopened.
 */
function waitsOnItself(id, tasks) {
  const children = new Map();
  for (const task of tasks.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  const waitsOn = (moment) => {
    const [kind, taskId] = moment.split(' ');
    if (kind === 'start') {
      const { parent, needs } = tasks.get(taskId);
      const next = needs.map((need) => `finish ${need}`);
      if (parent !== null) next.push(`start ${parent}`);
      return next;
    }
    return [`start ${taskId}`, ...(children.get(taskId) ?? []).map((child) => `finish ${child}`)];
  };

  const reachesItself = (origin) => {
    const seen = new Set();
    const pending = [origin];
    while (pending.length > 0) {
      for (const next of waitsOn(pending.pop())) {
        if (next === origin) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        pending.push(next);
      }
    }
    return false;
  };

  return reachesItself(`start ${id}`) || reachesItself(`finish ${id}`);
}

export function createTasks({ store, now = Date.now }) {
  const saved = store.get(STORE_NAME);
  let last = saved?.last ?? 0;
  // Insertion order is creation order, which stays right even if the clock moves back.
  // Task objects in this map are replaced, never modified.
  let tasks = new Map((saved?.tasks ?? []).map((task) => [task.id, copy(task)]));

  /** Checks the links of one new or changed task against the tasks as they would become. */
  function checkLinks(task, proposed) {
    if (task.parent !== null && !proposed.has(task.parent)) {
      return refuse(`The parent ${task.parent} does not exist.`);
    }
    const missing = task.needs.find((need) => !proposed.has(need));
    if (missing !== undefined) return refuse(`The needed task ${missing} does not exist.`);
    if (isOwnAncestor(task.id, proposed)) {
      return refuse(`${task.id} would become its own ancestor.`);
    }
    if (waitsOnItself(task.id, proposed)) {
      return refuse(
        `${task.id} would end up waiting on itself, through its needs, its parents or its children.`,
      );
    }
    return { ok: true };
  }

  /** Saves first and only then changes memory, so a failed write alters nothing here. */
  function commit(proposed, proposedLast) {
    const result = store.set(STORE_NAME, {
      last: proposedLast,
      tasks: [...proposed.values()].map(copy),
    });
    if (result?.ok === false) return result;
    tasks = proposed;
    last = proposedLast;
    return { ok: true };
  }

  function add(input) {
    // For a new task, null means the same as leaving the field out.
    const given =
      input !== null && typeof input === 'object' && !Array.isArray(input)
        ? Object.fromEntries(Object.entries(input).filter(([, value]) => value !== null))
        : input;
    const read = readFields(given, ADD_FIELDS);
    if (!read.ok) return read;
    if (!('title' in read.fields)) return refuse('A task needs a title that is not blank.');

    const number = last + 1;
    const id = `T-${number}`;
    const { title, description = '', parent = null, needs = [], priority = DEFAULT_PRIORITY } =
      read.fields;
    const task = {
      id,
      title,
      description,
      parent,
      needs,
      priority,
      status: 'todo',
      created: now(),
    };

    // Checked before the task joins the map, so it cannot name its own future ID.
    if (parent === id) return refuse(`The parent ${id} does not exist.`);
    if (needs.includes(id)) return refuse(`The needed task ${id} does not exist.`);

    const proposed = new Map(tasks).set(id, task);
    const links = checkLinks(task, proposed);
    if (!links.ok) return links;

    const result = commit(proposed, number);
    return result.ok ? { ok: true, id } : result;
  }

  function update(id, changes) {
    const before = tasks.get(id);
    if (!before) {
      return refuse(typeof id === 'string' ? `There is no task ${id}.` : 'There is no such task.');
    }
    const read = readFields(changes, UPDATE_FIELDS);
    if (!read.ok) return read;

    const after = { ...before, ...read.fields };
    const proposed = new Map(tasks).set(id, after);

    if ('parent' in read.fields || 'needs' in read.fields) {
      const links = checkLinks(after, proposed);
      if (!links.ok) return links;
    }

    if (after.status === 'done' && before.status !== 'done') {
      const open = [...proposed.values()].filter((task) => task.parent === id && isOpen(task));
      if (open.length > 0) {
        const names = open.map((task) => task.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    return commit(proposed, last);
  }

  function get(id) {
    const task = tasks.get(id);
    return task ? copy(task) : null;
  }

  function all() {
    return [...tasks.values()].map(copy);
  }

  function ready() {
    const haveOpenChildren = new Set();
    for (const task of tasks.values()) {
      if (task.parent !== null && isOpen(task)) haveOpenChildren.add(task.parent);
    }

    const needsSettled = (task) => task.needs.every((need) => isSettled(tasks.get(need)));
    const canStart = (task) => {
      if (task.status !== 'todo' || haveOpenChildren.has(task.id)) return false;
      for (let current = task; current; current = tasks.get(current.parent)) {
        if (!needsSettled(current)) return false;
      }
      return true;
    };

    // The sort is stable, so tasks of equal priority stay oldest first.
    return [...tasks.values()]
      .filter(canStart)
      .sort((a, b) => a.priority - b.priority)
      .map(copy);
  }

  return { add, update, get, all, ready };
}
```

Where the page left something open, I chose the following:

- **Waiting on itself:** This covers the tree as well as `needs`. A task can't need its own ancestor or descendant, because neither could ever finish. Longer loops through parents and children are refused too. The check ignores status, since a finished task can be reopened.
- **Late children:** You can add or reopen a child under a parent that is already `done`, and the parent stays `done`. The page only restricts the moment of finishing.
- **Dropped parents:** Dropping a parent does not drop its children, so they can still show up in `ready()`.
- **Unknown fields:** `add` and `update` refuse fields they don't recognise, including `status` on `add`, so a typo is never silently ignored.
- **Failed saves:** Changes are written to the store before memory is updated. If the store throws, the error reaches the caller and the tasks in memory stay as they were.