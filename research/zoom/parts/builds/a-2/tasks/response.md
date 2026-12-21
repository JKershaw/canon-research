I haven't run this file or tested it against a real `store.mjs`.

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
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function createTasks({ store, now = Date.now }) {
  // Task objects and this map are never changed in place. Each change builds a
  // new map, saves it, and only then replaces this one, so a refusal or a
  // failed write leaves everything as it was. Map order is creation order.
  const saved = store.get(STORE_NAME);
  let last = saved?.last ?? 0;
  let tasks = new Map((saved?.tasks ?? []).map((task) => [task.id, copy(task)]));

  function commit(nextTasks, nextLast) {
    store.set(STORE_NAME, { last: nextLast, tasks: [...nextTasks.values()] });
    tasks = nextTasks;
    last = nextLast;
  }

  function add(input) {
    if (!isPlainObject(input)) return refuse('A task must be an object with a title.');

    // When adding, null means the same as leaving the field out.
    const given = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== null),
    );
    const read = readFields(given, ADD_FIELDS, tasks);
    if (!read.ok) return read;
    if (read.fields.title === undefined) return refuse('A task needs a title.');

    const id = `T-${last + 1}`;
    const task = {
      id,
      title: read.fields.title,
      description: read.fields.description ?? '',
      parent: read.fields.parent ?? null,
      needs: read.fields.needs ?? [],
      priority: read.fields.priority ?? DEFAULT_PRIORITY,
      status: 'todo',
      created: now(),
    };

    const nextTasks = new Map(tasks).set(id, task);
    const loop = findLoop(nextTasks, id);
    if (loop) return refuse(describeLoop(loop, id));

    commit(nextTasks, last + 1);
    return { ok: true, id };
  }

  function update(id, changes) {
    const current = tasks.get(id);
    if (!current) return refuse(`There is no task ${String(id)}.`);
    if (!isPlainObject(changes)) return refuse('Changes must be an object.');

    const read = readFields(changes, UPDATE_FIELDS, tasks);
    if (!read.ok) return read;
    const { fields } = read;
    if (Object.keys(fields).length === 0) return { ok: true };

    const nextTasks = new Map(tasks).set(id, { ...current, ...fields });

    if (fields.parent !== undefined && isOwnAncestor(nextTasks, id)) {
      return refuse(`Putting ${id} under ${fields.parent} would make it its own ancestor.`);
    }
    if (fields.parent !== undefined || fields.needs !== undefined) {
      const loop = findLoop(nextTasks, id);
      if (loop) return refuse(describeLoop(loop));
    }
    if (fields.status === 'done') {
      const open = [...nextTasks.values()].filter(
        (task) => task.parent === id && isOpen(task),
      );
      if (open.length > 0) {
        const names = open.map((task) => task.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    commit(nextTasks, last);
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
    const waiting = new Map(); // id -> how many unfinished tasks need it directly
    for (const task of tasks.values()) {
      if (!isOpen(task)) continue;
      if (task.parent !== null) hasOpenChild.add(task.parent);
      for (const need of task.needs) waiting.set(need, (waiting.get(need) ?? 0) + 1);
    }

    const needsMet = (task) => task.needs.every((need) => !isOpen(tasks.get(need)));
    const startable = (task) => {
      if (task.status !== 'todo' || hasOpenChild.has(task.id)) return false;
      for (let t = task; t; t = tasks.get(t.parent)) {
        if (!needsMet(t)) return false;
      }
      return true;
    };

    // The sort is stable and the map is in creation order, so ties stay oldest
    // first even if the clock has moved backwards.
    return [...tasks.values()]
      .filter(startable)
      .sort(
        (a, b) =>
          a.priority - b.priority ||
          (waiting.get(b.id) ?? 0) - (waiting.get(a.id) ?? 0),
      )
      .map(copy);
  }

  return { add, update, get, all, ready };
}

// Checks each given field by itself and returns clean values for those present.
// A field set to undefined counts as absent.
function readFields(input, allowed, tasks) {
  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set here.`);

    switch (name) {
      case 'title':
        if (typeof value !== 'string' || value.trim() === '') {
          return refuse('The title must be text and cannot be blank.');
        }
        fields.title = value.trim();
        break;

      case 'description':
        if (value !== null && typeof value !== 'string') {
          return refuse('The description must be text.');
        }
        fields.description = value ?? '';
        break;

      case 'parent':
        if (value !== null && !tasks.has(value)) {
          return refuse(`The parent ${String(value)} does not exist.`);
        }
        fields.parent = value;
        break;

      case 'needs': {
        if (value !== null && !Array.isArray(value)) {
          return refuse('Needs must be a list of task IDs.');
        }
        const needs = [...new Set(value ?? [])];
        const missing = needs.find((need) => !tasks.has(need));
        if (needs.some((need) => !tasks.has(need))) {
          return refuse(`The needed task ${String(missing)} does not exist.`);
        }
        fields.needs = needs;
        break;
      }

      case 'priority':
        if (!Number.isInteger(value) || value < 1 || value > 4) {
          return refuse('The priority must be a whole number from 1 (urgent) to 4 (low).');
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

function isOwnAncestor(tasks, id) {
  // The tree had no loops before this change, so any new one passes through id.
  for (let t = tasks.get(tasks.get(id).parent); t; t = tasks.get(t.parent)) {
    if (t.id === id) return true;
  }
  return false;
}

// Looks for a task that could never start because it waits on itself.
//
// Needs are not the only way to wait: a task also waits on whatever its
// ancestors need, and a parent waits on its children. So each task has two
// points, "start" and "finish":
//   finish(task) waits on start(task) and on finish(each child)
//   start(task)  waits on finish(each need) and on start(parent)
// A loop among these is a deadlock. Any loop made by changing one task can be
// reached from that task's finish, so the search begins there. Status is
// ignored, because a finished task can be reopened.
//
// Returns the task IDs around the loop, or null.
function findLoop(tasks, id) {
  const children = new Map();
  for (const task of tasks.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  const waitsOn = (point) => {
    const [kind, taskId] = point.split(' ');
    if (kind === 'finish') {
      return [
        `start ${taskId}`,
        ...(children.get(taskId) ?? []).map((child) => `finish ${child}`),
      ];
    }
    const task = tasks.get(taskId);
    const points = task.needs.map((need) => `finish ${need}`);
    if (task.parent !== null) points.push(`start ${task.parent}`);
    return points;
  };

  // Depth-first with an explicit stack, so long chains cannot overflow.
  const first = `finish ${id}`;
  const onPath = new Set([first]);
  const cleared = new Set();
  const stack = [{ point: first, rest: waitsOn(first) }];

  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    if (top.rest.length === 0) {
      stack.pop();
      onPath.delete(top.point);
      cleared.add(top.point);
      continue;
    }
    const point = top.rest.pop();
    if (onPath.has(point)) {
      const from = stack.findIndex((entry) => entry.point === point);
      return [...new Set(stack.slice(from).map((entry) => entry.point.split(' ')[1]))];
    }
    if (cleared.has(point)) continue;
    onPath.add(point);
    stack.push({ point, rest: waitsOn(point) });
  }
  return null;
}

// newId is the ID a refused new task would have had, which means nothing to the
// reader, so it is described in words instead.
function describeLoop(loop, newId) {
  const names = loop.map((id) => (id === newId ? 'the new task' : id));
  if (names.length === 1) return `That would make ${names[0]} wait on itself.`;
  return `That would make ${names[0]} wait on itself, through ${names.slice(1).join(', ')}.`;
}
```

Where the page left something open, I chose the following:

- **Waiting on itself:** this covers every kind of waiting in `startable`, not just `needs`. A child can't need its own ancestor, and a parent can't need its own descendant, because neither could ever start. Finished tasks count too, since they can be reopened.
- **Done parents:** you can still add or reopen a child under a `done` parent. The page only forbids finishing a parent while children are open, so the parent stays `done` and the child can become ready.
- **Dropped parents:** dropping a parent leaves its children as they are, so they can still be ready.
- **Input handling:** unknown fields are refused rather than ignored, including `status` on `add`. Titles are trimmed and duplicate needs are merged. On `add`, `null` counts as absent.
- **Failed writes:** if `store.set` throws, the error reaches the caller and the tasks in memory stay unchanged.