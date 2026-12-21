Here is `tasks.mjs`. I haven't run it.

```js
// tasks.mjs: holds the work to be done as a tree.

const STORE_NAME = 'tasks';
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];
const DEFAULT_PRIORITY = 3;

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const copy = (task) => ({ ...task, needs: [...task.needs] });

export function createTasks({ store, now = Date.now }) {
  // Tasks by ID, oldest first. Neither the map nor the tasks in it are ever
  // mutated: a change builds a new map, which replaces this one only once it
  // is on disk.
  const saved = store.get(STORE_NAME) ?? { last: 0, tasks: [] };
  let last = saved.last;
  let tasks = new Map(saved.tasks.map((task) => [task.id, copy(task)]));

  function commit(nextTasks, nextLast) {
    store.set(STORE_NAME, { last: nextLast, tasks: [...nextTasks.values()] });
    tasks = nextTasks;
    last = nextLast;
  }

  function add(input) {
    const read = readFields(input, ADD_FIELDS);
    if (!read.ok) return read;

    const { fields } = read;
    if (fields.title === undefined) return refuse('A task needs a title.');
    if (fields.priority === null) delete fields.priority;

    const number = last + 1;
    const task = {
      id: `T-${number}`,
      title: '',
      description: '',
      parent: null,
      needs: [],
      priority: DEFAULT_PRIORITY,
      status: 'todo',
      created: now(),
      ...fields,
    };

    const problem = checkValues(fields, tasks) ?? checkLinks(task, tasks);
    if (problem) return refuse(problem);

    commit(new Map(tasks).set(task.id, task), number);
    return { ok: true, id: task.id };
  }

  function update(id, changes) {
    const before = tasks.get(id);
    if (!before) return refuse(`There is no task ${String(id)}.`);

    const read = readFields(changes, UPDATE_FIELDS);
    if (!read.ok) return read;

    const { fields } = read;
    if (Object.keys(fields).length === 0) return { ok: true };

    const problem = checkValues(fields, tasks);
    if (problem) return refuse(problem);

    const after = { ...before, ...fields };

    if ('parent' in fields || 'needs' in fields) {
      const linkProblem = checkLinks(after, tasks);
      if (linkProblem) return refuse(linkProblem);
    }

    if (after.status === 'done' && before.status !== 'done') {
      const open = [...tasks.values()].filter((t) => t.parent === id && isOpen(t));
      if (open.length > 0) {
        const names = open.map((t) => t.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    commit(new Map(tasks).set(id, after), last);
    return { ok: true };
  }

  function get(id) {
    const task = tasks.get(id);
    return task ? copy(task) : null;
  }

  function all() {
    return [...tasks.values()].map(copy);
  }

  function ready() {
    const hasOpenChild = new Set();
    const neededBy = new Map(); // ID -> how many unfinished tasks need it
    const waiting = new Set(); // tasks with an unfinished need of their own

    for (const task of tasks.values()) {
      if (task.needs.some((need) => isOpen(tasks.get(need)))) waiting.add(task.id);
      if (!isOpen(task)) continue;
      if (task.parent !== null) hasOpenChild.add(task.parent);
      for (const need of task.needs) {
        neededBy.set(need, (neededBy.get(need) ?? 0) + 1);
      }
    }

    const startable = (task) => {
      if (task.status !== 'todo' || hasOpenChild.has(task.id)) return false;
      for (let t = task; t; t = tasks.get(t.parent)) {
        if (waiting.has(t.id)) return false;
      }
      return true;
    };

    // The sort is stable and the map is oldest first, so ties stay that way.
    return [...tasks.values()]
      .filter(startable)
      .sort(
        (a, b) =>
          a.priority - b.priority ||
          (neededBy.get(b.id) ?? 0) - (neededBy.get(a.id) ?? 0),
      )
      .map(copy);
  }

  return { add, update, get, all, ready };
}

// Picks out the fields that were given, treating undefined as not given and
// null as empty where a field can be empty. Unknown fields are refused rather
// than dropped, so that "ok" always means everything asked for was done.
function readFields(input, allowed) {
  if (input === undefined) input = {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('Task fields must be given as an object.');
  }

  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set here.`);
    fields[name] = value;
  }

  if (fields.description === null) fields.description = '';
  if (fields.needs === null) fields.needs = [];
  if (Array.isArray(fields.needs)) fields.needs = [...new Set(fields.needs)];
  return { ok: true, fields };
}

// Checks each given field by itself. Returns a reason, or null if all is well.
function checkValues(fields, tasks) {
  const { title, description, parent, needs, priority, status } = fields;

  if (title !== undefined && (typeof title !== 'string' || title.trim() === '')) {
    return 'The title must be text and cannot be blank.';
  }
  if (description !== undefined && typeof description !== 'string') {
    return 'The description must be text.';
  }
  if (priority !== undefined && !(Number.isInteger(priority) && priority >= 1 && priority <= 4)) {
    return 'The priority must be a whole number from 1 (urgent) to 4 (low).';
  }
  if (status !== undefined && !STATUSES.includes(status)) {
    return `The status must be one of ${STATUSES.join(', ')}.`;
  }
  if (parent !== undefined && parent !== null && !tasks.has(parent)) {
    return `The parent ${String(parent)} does not exist.`;
  }
  if (needs !== undefined) {
    if (!Array.isArray(needs)) return 'The needs must be a list of task IDs.';
    const missing = needs.findIndex((need) => !tasks.has(need));
    if (missing !== -1) return `The needed task ${String(needs[missing])} does not exist.`;
  }
  return null;
}

// Checks where a new or changed task would sit among the others.
function checkLinks(task, tasks) {
  const proposed = new Map(tasks).set(task.id, task);

  for (let id = task.parent; id !== null; id = proposed.get(id).parent) {
    if (id === task.id) return `${task.id} cannot be its own ancestor.`;
  }
  if (task.needs.includes(task.id)) return `${task.id} cannot need itself.`;
  if (hasWaitingLoop(task.id, proposed)) {
    return `That would leave ${task.id}, or a task under it, waiting on itself through others.`;
  }
  return null;
}

// Waiting runs through the tree as well as through needs: a parent cannot
// finish before its children, and a child cannot start before its ancestors'
// needs are met. So each task has two points in time:
//
//   start  waits for every need to finish, and for the parent's own start
//   finish waits for the task's start, and for every child to finish
//
// A loop among these is a set of tasks that could never be worked through.
// Any loop made by changing a task can be reached from that task's finish.
// Status is ignored, because a finished task can be reopened.
function hasWaitingLoop(id, tasks) {
  const children = new Map();
  for (const task of tasks.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  const start = (taskId) => `start ${taskId}`;
  const finish = (taskId) => `finish ${taskId}`;
  const waitsFor = (point) => {
    const [kind, taskId] = point.split(' ');
    if (kind === 'finish') {
      return [start(taskId), ...(children.get(taskId) ?? []).map(finish)];
    }
    const { needs, parent } = tasks.get(taskId);
    const points = needs.map(finish);
    if (parent !== null) points.push(start(parent));
    return points;
  };

  // Depth-first search with its own stack, so long chains cannot overflow.
  const root = finish(id);
  const onPath = new Set([root]);
  const cleared = new Set();
  const stack = [{ point: root, next: waitsFor(root) }];

  while (stack.length > 0) {
    const { point, next } = stack[stack.length - 1];
    if (next.length === 0) {
      stack.pop();
      onPath.delete(point);
      cleared.add(point);
      continue;
    }
    const target = next.pop();
    if (onPath.has(target)) return true;
    if (cleared.has(target)) continue;
    onPath.add(target);
    stack.push({ point: target, next: waitsFor(target) });
  }
  return false;
}
```

Where the page left something open, I chose the following:

- **Waiting on itself:** this check follows the tree as well as `needs`. A child can't need its own ancestor, a parent can't need its own descendant, and a task can't end up waiting on itself through a need inherited from an ancestor. Each of those would deadlock. The check ignores status, because finished tasks can be reopened.
- **Finished parents:** you can still add, move or reopen an unfinished child under a `done` parent. The page only refuses the act of finishing the parent.
- **Dropped parents:** dropping a parent leaves its children as they are, so its `todo` children can still be ready.
- **Unknown fields:** `add` and `update` refuse fields they don't recognise, including `status` on `add`, so `ok: true` never hides something that was ignored.
- **Empty values:** `undefined` means "not given". `null` clears `parent`, `description` or `needs`, and on `add` a `null` priority gives the default. Duplicate needs are collapsed.
- **Failed writes:** if `store.set` throws, the error reaches the caller and the tasks in memory stay unchanged.