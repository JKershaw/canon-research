// tasks.mjs
const STATUSES = ['todo', 'doing', 'done', 'dropped'];
const ADD_FIELDS = ['title', 'description', 'parent', 'needs', 'priority'];
const UPDATE_FIELDS = [...ADD_FIELDS, 'status'];

const isOpen = (task) => task.status === 'todo' || task.status === 'doing';
const refuse = (reason) => ({ ok: false, reason });

// Whether a task would wait on itself. Each task has two moments:
//   start  - waits for its needs to finish, and for all its ancestors wait for
//   finish - waits for its own start, and for its children to finish
// So a child that needs its parent, or a parent that needs its child, is a loop.
function waitsOnItself(id, byId) {
  const children = new Map();
  for (const task of byId.values()) {
    if (task.parent === null) continue;
    if (!children.has(task.parent)) children.set(task.parent, []);
    children.get(task.parent).push(task.id);
  }

  function waitsFor(node) {
    const [moment, taskId] = node.split(':');
    const task = byId.get(taskId);
    if (moment === 'start') {
      const nodes = task.needs.map((need) => `finish:${need}`);
      if (task.parent !== null) nodes.push(`start:${task.parent}`);
      return nodes;
    }
    return [`start:${taskId}`, ...(children.get(taskId) ?? []).map((child) => `finish:${child}`)];
  }

  function reachesItself(goal) {
    const seen = new Set();
    const left = waitsFor(goal);
    while (left.length > 0) {
      const node = left.pop();
      if (node === goal) return true;
      if (seen.has(node)) continue;
      seen.add(node);
      left.push(...waitsFor(node));
    }
    return false;
  }

  return reachesItself(`start:${id}`) || reachesItself(`finish:${id}`);
}

// Copies the changes onto a task, turning null into the field's absent value.
function merge(task, changes, allowed) {
  if (changes === null || typeof changes !== 'object' || Array.isArray(changes)) {
    return refuse('The details of a task must be an object.');
  }
  const absent = { description: '', needs: [] };
  const next = { ...task };
  for (const [field, value] of Object.entries(changes)) {
    if (value === undefined) continue;
    if (!allowed.includes(field)) return refuse(`"${field}" is not something you can set here.`);
    next[field] = value ?? absent[field] ?? null;
  }
  return { ok: true, next };
}

// Says why `next` makes no sense, or returns null. `before` is null when adding.
function findProblem(next, before, byId) {
  if (typeof next.title !== 'string' || next.title.trim() === '') return 'A task needs a title.';
  if (typeof next.description !== 'string') return 'A description must be text.';
  if (!Number.isInteger(next.priority) || next.priority < 1 || next.priority > 4) {
    return 'Priority must be a whole number from 1 (urgent) to 4 (low).';
  }
  if (!STATUSES.includes(next.status)) return `Status must be one of ${STATUSES.join(', ')}.`;
  if (next.parent !== null && !byId.has(next.parent)) return `There is no task ${next.parent} to be the parent.`;
  if (!Array.isArray(next.needs)) return 'Needs must be a list of task IDs.';
  for (const need of next.needs) {
    if (!byId.has(need)) return `There is no task ${need} to need.`;
  }

  if (!before || next.parent !== before.parent || next.needs !== before.needs) {
    for (let at = next.parent; at !== null; at = byId.get(at).parent) {
      if (at === next.id) return 'A task cannot be its own ancestor.';
    }
    if (waitsOnItself(next.id, new Map(byId).set(next.id, next))) {
      return 'That would leave a task waiting on itself.';
    }
  }

  if (next.status === 'done' && before && before.status !== 'done') {
    const child = [...byId.values()].find((task) => task.parent === next.id && isOpen(task));
    if (child) return `${next.id} cannot be done while its child ${child.id} is ${child.status}.`;
  }
  return null;
}

export function createTasks({ store, now = Date.now }) {
  let state = store.get('tasks') ?? { last: 0, tasks: [] };
  let byId = new Map(state.tasks.map((task) => [task.id, task]));

  // Memory changes only after the disk has, so a failed write alters nothing.
  function save(next) {
    store.set('tasks', next);
    state = next;
    byId = new Map(next.tasks.map((task) => [task.id, task]));
  }

  function add(details) {
    const number = state.last + 1;
    const blank = {
      id: `T-${number}`,
      title: '',
      description: '',
      parent: null,
      needs: [],
      priority: 3,
      status: 'todo',
      created: now(),
    };
    const merged = merge(blank, details, ADD_FIELDS);
    if (!merged.ok) return merged;
    const problem = findProblem(merged.next, null, byId);
    if (problem) return refuse(problem);

    const task = { ...merged.next, needs: [...new Set(merged.next.needs)] };
    save({ last: number, tasks: [...state.tasks, task] });
    return { ok: true, id: task.id };
  }

  function update(id, changes) {
    const before = byId.get(id);
    if (!before) return refuse(`There is no task ${id}.`);
    const merged = merge(before, changes, UPDATE_FIELDS);
    if (!merged.ok) return merged;
    const problem = findProblem(merged.next, before, byId);
    if (problem) return refuse(problem);

    const task = { ...merged.next, needs: [...new Set(merged.next.needs)] };
    save({ ...state, tasks: state.tasks.map((old) => (old.id === id ? task : old)) });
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
    const withOpenChildren = new Set(state.tasks.filter(isOpen).map((task) => task.parent));

    function needsAreMet(task) {
      for (let at = task; at; at = byId.get(at.parent)) {
        if (at.needs.some((need) => isOpen(byId.get(need)))) return false;
      }
      return true;
    }

    // Tasks are held oldest first and the sort is stable, so age breaks ties.
    const startable = state.tasks
      .filter((task) => task.status === 'todo' && !withOpenChildren.has(task.id) && needsAreMet(task))
      .sort((a, b) => a.priority - b.priority);
    return structuredClone(startable);
  }

  return { add, update, get, all, ready };
}
