This is `tasks.mjs`. I haven't run it.

```js
// tasks.mjs - holds the work to be done as a tree.

const STORE_NAME = 'tasks';
const DEFAULT_PRIORITY = 3;
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority', 'link'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';

export function createTasks({ store, now = Date.now }) {
  const saved = structuredClone(store.get(STORE_NAME)) ?? { next: 1, tasks: [] };
  let next = saved.next;
  // Insertion order is age order. Tasks in the map are replaced, never mutated.
  let tasks = new Map(saved.tasks.map((task) => [task.id, task]));

  // Writes first and only then changes memory, so a failed write alters nothing.
  function commit(newTasks, newNext) {
    store.set(STORE_NAME, { next: newNext, tasks: [...newTasks.values()] });
    tasks = newTasks;
    next = newNext;
  }

  function add(input) {
    const read = readFields(input, ADD_FIELDS, tasks);
    if (!read.ok) return read;
    if (read.fields.title === undefined) return refuse('A task needs a title.');

    const id = `T-${next}`;
    const task = {
      id,
      title: '',
      description: '',
      parent: null,
      needs: [],
      priority: DEFAULT_PRIORITY,
      link: null,
      status: 'todo',
      created: now(),
      ...read.fields,
    };

    const newTasks = new Map(tasks).set(id, task);
    if (hasWaitingLoop(newTasks)) return refuse('That would leave a task waiting on itself.');

    commit(newTasks, next + 1);
    return { ok: true, id };
  }

  function update(id, changes) {
    const before = tasks.get(id);
    if (!before) return refuse(`There is no task ${String(id)}.`);

    const read = readFields(changes, UPDATE_FIELDS, tasks);
    if (!read.ok) return read;
    const { fields } = read;
    if (Object.keys(fields).length === 0) return { ok: true };

    if (fields.status === 'done' && before.status !== 'done') {
      const open = [...tasks.values()].filter((task) => task.parent === id && isOpen(task));
      if (open.length > 0) {
        const names = open.map((task) => task.id).join(', ');
        return refuse(`${id} cannot be done while it has unfinished children: ${names}.`);
      }
    }

    const newTasks = new Map(tasks).set(id, { ...before, ...fields });

    if (fields.parent) {
      // The tree was sound before this change, so any loop passes through this task.
      for (let at = fields.parent; at !== null; at = tasks.get(at).parent) {
        if (at === id) return refuse(`${id} cannot be its own ancestor.`);
      }
    }
    if (fields.needs?.includes(id)) return refuse(`${id} cannot need itself.`);
    if ((fields.parent !== undefined || fields.needs) && hasWaitingLoop(newTasks)) {
      return refuse('That would leave a task waiting on itself.');
    }

    commit(newTasks, next);
    return { ok: true };
  }

  function get(id) {
    const task = tasks.get(id);
    return task ? structuredClone(task) : null;
  }

  function all() {
    return structuredClone([...tasks.values()]);
  }

  function ready() {
    const hasOpenChild = new Set();
    const neededBy = new Map(); // id -> how many unfinished tasks need it directly
    for (const task of tasks.values()) {
      if (!isOpen(task)) continue;
      if (task.parent !== null) hasOpenChild.add(task.parent);
      for (const need of task.needs) neededBy.set(need, (neededBy.get(need) ?? 0) + 1);
    }

    const needsMet = (task) => {
      for (let at = task; at; at = tasks.get(at.parent)) {
        if (at.needs.some((need) => isOpen(tasks.get(need)))) return false;
      }
      return true;
    };

    // The sort is stable, so remaining ties stay oldest first.
    const found = [...tasks.values()]
      .filter((task) => task.status === 'todo' && !hasOpenChild.has(task.id) && needsMet(task))
      .sort(
        (a, b) =>
          a.priority - b.priority || (neededBy.get(b.id) ?? 0) - (neededBy.get(a.id) ?? 0),
      );
    return structuredClone(found);
  }

  return { add, update, get, all, ready };
}

// Checks each given field by itself and returns the values to keep.
// An undefined field counts as not given. Null clears a field that can be empty.
function readFields(input, allowed, tasks) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return refuse('The task details must be an object.');
  }

  const fields = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set here.`);

    switch (name) {
      case 'title':
        if (typeof value !== 'string' || value.trim() === '') {
          return refuse('The title cannot be blank.');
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
          return refuse(`There is no task ${String(value)} to be the parent.`);
        }
        fields.parent = value;
        break;

      case 'needs': {
        if (value !== null && !Array.isArray(value)) {
          return refuse('Needs must be a list of task IDs.');
        }
        const needs = [...new Set(value ?? [])];
        for (const need of needs) {
          if (!tasks.has(need)) return refuse(`There is no task ${String(need)} to need.`);
        }
        fields.needs = needs;
        break;
      }

      case 'priority':
        if (!Number.isInteger(value) || value < 1 || value > 4) {
          return refuse('The priority must be a whole number from 1 to 4.');
        }
        fields.priority = value;
        break;

      case 'link':
        if (value !== null && !isWebAddress(value)) {
          return refuse('The link must be an http or https address.');
        }
        fields.link = value;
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

function isWebAddress(value) {
  return typeof value === 'string' && /^https?:\/\/\S+$/i.test(value) && URL.canParse(value);
}

// Tells whether any task could never finish because it waits on itself.
//
// Needs are not the only way to wait: a task also waits on what its ancestors
// need, and a parent waits on its children. So each task has two events:
//   start  - comes after its parent's start and the finish of all it needs
//   finish - comes after its own start and the finish of all its children
// (A parent's "start" here means its needs are met, not that work has begun.)
// If the events cannot be put in order, there is a loop. Status is ignored, as
// a finished task can be reopened.
function hasWaitingLoop(tasks) {
  const followers = new Map(); // event -> events that come after it
  const waitingFor = new Map(); // event -> how many events it still waits for
  for (const id of tasks.keys()) {
    for (const event of [`start ${id}`, `finish ${id}`]) {
      followers.set(event, []);
      waitingFor.set(event, 0);
    }
  }

  const order = (first, then) => {
    followers.get(first).push(then);
    waitingFor.set(then, waitingFor.get(then) + 1);
  };
  for (const { id, parent, needs } of tasks.values()) {
    order(`start ${id}`, `finish ${id}`);
    for (const need of needs) order(`finish ${need}`, `start ${id}`);
    if (parent !== null) {
      order(`start ${parent}`, `start ${id}`);
      order(`finish ${id}`, `finish ${parent}`);
    }
  }

  // Take away events that wait for nothing until none are left, or only loops are.
  const free = [...waitingFor.keys()].filter((event) => waitingFor.get(event) === 0);
  let taken = 0;
  while (free.length > 0) {
    const event = free.pop();
    taken += 1;
    for (const follower of followers.get(event)) {
      const left = waitingFor.get(follower) - 1;
      waitingFor.set(follower, left);
      if (left === 0) free.push(follower);
    }
  }
  return taken < waitingFor.size;
}
```

Where the page left things open, I chose the following:

- **Waiting on itself:** this covers every kind of waiting in the rules, not just `needs`. A task can't need its own ancestor or descendant, and loops through an ancestor's needs are refused too. Finished tasks still count, because they can be reopened.
- **Unknown fields:** `add` and `update` refuse a field they don't know, including `status` on `add`, rather than ignoring it and returning `ok: true`.
- **Clearing values:** in either method, `null` empties `description`, `parent`, `needs` or `link`. `undefined` means the field wasn't given.
- **Tidying:** titles are trimmed and repeated needs are merged.
- **Finished parents:** you can add or reopen a child under a `done` or `dropped` parent, and that child can be ready. Dropping a parent doesn't drop its children.
- **Failed writes:** if `store.set` throws, the error reaches the caller and the tasks in memory stay as they were.