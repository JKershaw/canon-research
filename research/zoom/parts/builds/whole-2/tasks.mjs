// tasks.mjs
const FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const STATUSES = ['todo', 'doing', 'done', 'dropped'];

const refuse = (reason) => ({ ok: false, reason });
const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const isOver = (task) => task.status === 'done' || task.status === 'dropped';

// Would this task have to wait for itself?
//
// Each task has two moments: "s:" when it may start and "f:" when it is finished.
// It may start once its needs are finished and its parent may start (a child
// inherits what its ancestors wait for). It is finished once it has started and
// its children are finished. A loop through either moment can never be resolved.
function waitsOnItself(tasks, id) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map();
  for (const task of tasks) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  function comesBefore(moment) {
    const task = byId.get(moment.slice(2));
    if (moment.startsWith('s:')) {
      const before = task.needs.map((need) => `f:${need}`);
      if (task.parent !== null) before.push(`s:${task.parent}`);
      return before;
    }
    return [`s:${task.id}`, ...(children.get(task.id) ?? []).map((child) => `f:${child}`)];
  }

  return [`s:${id}`, `f:${id}`].some((goal) => {
    const seen = new Set();
    const stack = comesBefore(goal);
    while (stack.length > 0) {
      const moment = stack.pop();
      if (moment === goal) return true;
      if (seen.has(moment)) continue;
      seen.add(moment);
      for (const earlier of comesBefore(moment)) stack.push(earlier);
    }
    return false;
  });
}

export function createTasks({ store, now = Date.now }) {
  let state = store.get('tasks') ?? { next: 1, tasks: [] };
  let byId = new Map(state.tasks.map((task) => [task.id, task]));

  // Disk first: if the write fails, memory still matches what is stored.
  function commit(next) {
    store.set('tasks', next);
    state = next;
    byId = new Map(state.tasks.map((task) => [task.id, task]));
  }

  // Checks each field by itself and fills in what null stands for.
  function check(fields, allowed) {
    if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) {
      return refuse('The fields of a task must be given as an object.');
    }
    const values = {};
    for (const [name, value] of Object.entries(fields)) {
      if (!allowed.includes(name)) return refuse(`"${name}" is not a field that can be set.`);
      if (value === undefined) continue;

      if (name === 'title') {
        if (typeof value !== 'string' || value.trim() === '') {
          return refuse('The title must not be blank.');
        }
        values.title = value;
      } else if (name === 'description') {
        if (value !== null && typeof value !== 'string') {
          return refuse('The description must be text.');
        }
        values.description = value ?? '';
      } else if (name === 'parent') {
        if (value !== null && !byId.has(value)) return refuse(`The parent ${value} does not exist.`);
        values.parent = value;
      } else if (name === 'needs') {
        if (value !== null && !Array.isArray(value)) {
          return refuse('What a task needs must be a list of task IDs.');
        }
        const needs = [...new Set(value ?? [])];
        const missing = needs.findIndex((need) => !byId.has(need));
        if (missing !== -1) return refuse(`The needed task ${needs[missing]} does not exist.`);
        values.needs = needs;
      } else if (name === 'priority') {
        const priority = value ?? 3;
        if (!Number.isInteger(priority) || priority < 1 || priority > 4) {
          return refuse('The priority must be 1, 2, 3 or 4.');
        }
        values.priority = priority;
      } else if (name === 'status') {
        if (!STATUSES.includes(value)) {
          return refuse('The status must be todo, doing, done or dropped.');
        }
        values.status = value;
      }
    }
    return { ok: true, values };
  }

  function isOwnAncestor(id, parent) {
    for (let at = parent; at !== null; at = byId.get(at).parent) {
      if (at === id) return true;
    }
    return false;
  }

  function add(fields = {}) {
    const checked = check(fields, FIELDS);
    if (!checked.ok) return checked;
    if (checked.values.title === undefined) return refuse('A task needs a title.');

    const id = `T-${state.next}`;
    const { title, description = '', parent = null, needs = [], priority = 3 } = checked.values;
    const task = {
      id, title, description, parent, needs, priority, status: 'todo', created: now(),
    };
    const tasks = [...state.tasks, task];
    if (parent !== null && needs.length > 0 && waitsOnItself(tasks, id)) {
      return refuse('The new task would end up waiting on itself.');
    }
    commit({ next: state.next + 1, tasks });
    return { ok: true, id };
  }

  function update(id, changes = {}) {
    const old = byId.get(id);
    if (!old) return refuse(`There is no task ${id}.`);
    const checked = check(changes, [...FIELDS, 'status']);
    if (!checked.ok) return checked;
    const { values } = checked;
    if (Object.keys(values).length === 0) return { ok: true };

    if (values.parent !== undefined && isOwnAncestor(id, values.parent)) {
      return refuse(`${id} would become its own ancestor.`);
    }
    const tasks = state.tasks.map((task) => (task === old ? { ...old, ...values } : task));
    if ((values.parent !== undefined || values.needs !== undefined) && waitsOnItself(tasks, id)) {
      return refuse(`${id} would end up waiting on itself.`);
    }
    if (values.status === 'done' && old.status !== 'done') {
      const child = state.tasks.find((task) => task.parent === id && isOpen(task));
      if (child) return refuse(`${id} cannot be done while its child ${child.id} is unfinished.`);
    }
    commit({ ...state, tasks });
    return { ok: true };
  }

  function get(id) {
    const task = byId.get(id);
    return task ? structuredClone(task) : null;
  }

  function all() {
    return structuredClone(state.tasks);
  }

  function ready() {
    const haveOpenChildren = new Set(state.tasks.filter(isOpen).map((task) => task.parent));

    function canStart(task) {
      if (task.status !== 'todo' || haveOpenChildren.has(task.id)) return false;
      for (let at = task; at; at = byId.get(at.parent)) {
        if (!at.needs.every((need) => isOver(byId.get(need)))) return false;
      }
      return true;
    }

    // Tasks are held oldest first and the sort is stable, so age breaks ties.
    return structuredClone(
      state.tasks.filter(canStart).sort((a, b) => a.priority - b.priority),
    );
  }

  return { add, update, get, all, ready };
}
