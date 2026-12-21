```js
// tasks.mjs - holds the work to be done as a tree.

const STORE_NAME = 'tasks';
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];
const DEFAULT_PRIORITY = 3;

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const copy = (task) => ({ ...task, needs: [...task.needs] });

export function createTasks({ store, now = Date.now }) {
  // Map of id -> task, oldest first. Neither the map nor its tasks are ever
  // mutated: a change builds a new map, which is adopted only once it is on disk.
  let tasks = new Map((store.get(STORE_NAME) ?? []).map((task) => [task.id, copy(task)]));

  // Tasks are never removed, so the highest number seen is the last one issued.
  let lastNumber = 0;
  for (const id of tasks.keys()) {
    lastNumber = Math.max(lastNumber, Number(id.slice(2)));
  }

  function commit(task) {
    const next = new Map(tasks).set(task.id, task);
    store.set(STORE_NAME, [...next.values()].map(copy));
    tasks = next;
  }

  function add(input) {
    const read = readFields(input, ADD_FIELDS, tasks);
    if (!read.ok) return read;
    if (!('title' in read.fields)) return refuse('A task needs a title.');

    const number = lastNumber + 1;
    const task = {
      id: `T-${number}`,
      title: '',
      description: '',
      parent: null,
      needs: [],
      priority: DEFAULT_PRIORITY,
      status: 'todo',
      created: now(),
      ...read.fields,
    };

    const problem = findTangle(new Map(tasks).set(task.id, task), task.id);
    if (problem) return refuse(problem);

    commit(task);
    lastNumber = number;
    return { ok: true, id: task.id };
  }

  function update(id, changes) {
    const current = tasks.get(id);
    if (!current) return refuse(`There is no task ${String(id)}.`);

    const read = readFields(changes, UPDATE_FIELDS, tasks);
    if (!read.ok) return read;
    const { fields } = read;
    const task = { ...current, ...fields };

    if ('parent' in fields || 'needs' in fields) {
      const problem = findTangle(new Map(tasks).set(id, task), id);
      if (problem) return refuse(problem);
    }

    if (task.status === 'done' && current.status !== 'done') {
      const open = [...tasks.values()].filter((t) => t.parent === id && isOpen(t));
      if (open.length > 0) {
        const names = open.map((t) => t.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    commit(task);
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
    const withOpenChildren = new Set();
    for (const task of tasks.values()) {
      if (task.parent !== null && isOpen(task)) withOpenChildren.add(task.parent);
    }

    // True when everything the task and its ancestors need is out of the way.
    const unblocked = (task) => {
      for (let t = task; t; t = tasks.get(t.parent)) {
        if (t.needs.some((need) => isOpen(tasks.get(need)))) return false;
      }
      return true;
    };

    // The map is oldest first and the sort is stable, so ties stay oldest first.
    return [...tasks.values()]
      .filter((t) => t.status === 'todo' && !withOpenChildren.has(t.id) && unblocked(t))
      .sort((a, b) => a.priority - b.priority)
      .map(copy);
  }

  return { add, update, get, all, ready };
}

// Checks each given field on its own and returns { ok: true, fields } holding
// clean values. Fields that are undefined count as not given.
function readFields(input, allowed, tasks) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('Task details must be given as an object.');
  }

  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`The field "${name}" cannot be set here.`);

    switch (name) {
      case 'title':
        if (typeof value !== 'string' || value.trim() === '') {
          return refuse('The title must be text and cannot be blank.');
        }
        fields.title = value;
        break;

      case 'description':
        if (value !== null && typeof value !== 'string') {
          return refuse('The description must be text.');
        }
        fields.description = value ?? '';
        break;

      case 'parent':
        if (value !== null) {
          if (typeof value !== 'string') return refuse('The parent must be a task ID.');
          if (!tasks.has(value)) return refuse(`The parent "${value}" does not exist.`);
        }
        fields.parent = value;
        break;

      case 'needs': {
        const needs = value ?? [];
        if (!Array.isArray(needs) || !needs.every((need) => typeof need === 'string')) {
          return refuse('Needs must be a list of task IDs.');
        }
        const missing = needs.find((need) => !tasks.has(need));
        if (missing !== undefined) return refuse(`The needed task "${missing}" does not exist.`);
        fields.needs = [...new Set(needs)];
        break;
      }

      case 'priority':
        if (!Number.isInteger(value) || value < 1 || value > 4) {
          return refuse('The priority must be a whole number from 1 to 4.');
        }
        fields.priority = value;
        break;

      case 'status':
        if (!STATUSES.includes(value)) {
          return refuse(`The status must be one of ${STATUSES.join(', ')}.`);
        }
        fields.status = value;
        break;
    }
  }
  return { ok: true, fields };
}

// Looks for a loop that a change to the parent or needs of `id` has created.
// Returns a reason, or null when all is well.
//
// Waiting is not only about `needs`: a task also waits for its children, and
// for whatever its ancestors need. Each task therefore has two points:
//   start  - reached once its own needs, and its ancestors' needs, are finished
//   finish - reached once it can start and its children are finished
// A loop among these points is work that could never be completed. Status is
// ignored, so reopening a task can never bring a hidden loop to life.
function findTangle(tasks, id) {
  const seen = new Set([id]);
  for (let up = tasks.get(id).parent; up !== null; up = tasks.get(up).parent) {
    if (up === id) return 'A task cannot be its own ancestor.';
    if (seen.has(up)) break;
    seen.add(up);
  }

  const children = new Map();
  for (const task of tasks.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  const waitsFor = (point) => {
    const [kind, taskId] = point.split(' ');
    const task = tasks.get(taskId);
    if (kind === 'finish') {
      const kids = children.get(taskId) ?? [];
      return [`start ${taskId}`, ...kids.map((kid) => `finish ${kid}`)];
    }
    const points = task.needs.map((need) => `finish ${need}`);
    if (task.parent !== null) points.push(`start ${task.parent}`);
    return points;
  };

  // Depth-first search with its own stack, so long chains cannot overflow.
  // Everything the change can affect is reachable from the task's finish.
  const root = `finish ${id}`;
  const active = new Set([root]);
  const cleared = new Set();
  const stack = [{ point: root, rest: waitsFor(root) }];
  while (stack.length > 0) {
    const { point, rest } = stack[stack.length - 1];
    if (rest.length === 0) {
      active.delete(point);
      cleared.add(point);
      stack.pop();
      continue;
    }
    const next = rest.pop();
    if (active.has(next)) {
      return 'That would leave a task waiting on itself, directly or through others.';
    }
    if (cleared.has(next)) continue;
    active.add(next);
    stack.push({ point: next, rest: waitsFor(next) });
  }
  return null;
}
```

I haven't run this. These are the choices I made where the page was open:

- **Waiting on itself:** this covers the tree as well as `needs`. A parent waits for its children, and children inherit their ancestors' needs. So a child can't need its own ancestor, a parent can't need its own descendant, and longer mixed loops are refused too. Status is ignored in this check, so reopening a task can't create a deadlock.
- **Finished parents:** you can still add or reopen a child under a `done` parent, because the page only forbids finishing the parent while children are open. The parent stays `done`.
- **Dropped parents:** dropping a parent doesn't drop its children, and they can still be ready.
- **Unknown fields:** `add` and `update` refuse fields they don't accept, such as `id`, `created` or a `status` passed to `add`, rather than ignoring them.
- **Empty values:** `undefined` counts as not given. `null` clears `parent`, `description` or `needs`, but is refused for `title`, `priority` and `status`.
- **Safe writes:** each change is on disk before it takes effect in memory, so if `store.set` throws, the in-memory tasks stay as they were. Returned tasks are copies, so callers can't alter the stored ones.