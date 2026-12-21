// page.mjs
const MARKS = { todo: '○', doing: '◐', done: '✓', dropped: '✕' };

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (text) => String(text).replace(/[&<>"']/g, (character) => ESCAPES[character]);

const STYLE = `
:root { color-scheme: light dark; }
body {
  margin: 0 auto; padding: 1rem; max-width: 60rem;
  font: 15px/1.5 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
  color: #222; background: #fbfbf9;
}
h1 { margin: 0; font-size: 1em; }
header { margin-bottom: 1.5rem; }
.quiet, .note, .tree { color: #6a6a66; }
.tasks { overflow-x: auto; }
.row { display: flex; }
.tree { flex: none; white-space: pre; }
.what { flex: 1; min-width: 14rem; overflow-wrap: anywhere; }
.title { unicode-bidi: isolate; }
.over .title { color: #6a6a66; }
.doing .mark { color: #9a6700; }
.done .mark { color: #2b7a3d; }
.note {
  display: block; max-height: 6em; overflow-y: auto;
  white-space: pre-wrap; unicode-bidi: isolate;
}
.bad { color: #b3261e; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (min-width: 45rem) {
  .what.noted { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; }
}
@media (prefers-color-scheme: dark) {
  body { color: #d8d8d2; background: #161615; }
  .quiet, .note, .tree, .over .title { color: #92928c; }
  .doing .mark { color: #e0b050; }
  .done .mark { color: #7cc08a; }
  .bad { color: #f08a80; }
}
`;

function age(milliseconds) {
  const minutes = Math.floor(milliseconds / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

// Tasks in the order they are drawn, each with the lines that lead to it.
function layOut(tasks) {
  const known = new Set(tasks.map((task) => task.id));
  const children = new Map();
  const roots = [];
  for (const task of tasks) {
    if (task.parent === null || !known.has(task.parent)) {
      roots.push(task);
    } else {
      if (!children.has(task.parent)) children.set(task.parent, []);
      children.get(task.parent).push(task);
    }
  }

  const rows = [];
  const stack = roots.map((task) => ({ task, lines: '', below: '' })).reverse();
  while (stack.length > 0) {
    const row = stack.pop();
    rows.push(row);
    const under = children.get(row.task.id) ?? [];
    for (let i = under.length - 1; i >= 0; i -= 1) {
      const last = i === under.length - 1;
      stack.push({
        task: under[i],
        lines: row.below + (last ? '└─ ' : '├─ '),
        below: row.below + (last ? '   ' : '│  '),
      });
    }
  }
  return rows;
}

// What the most recent item has to say, or where it stands if it is silent.
function noteFor(item, time) {
  if (!item) return '';
  const message = item.messages.at(-1);
  const failed = item.status === 'failed';
  let words = '';
  if (message) words = `${escape(message.text.trim())} <span class="quiet">(${age(time - message.at)})</span>`;
  else if (item.status === 'waiting') words = 'waiting for a worker';
  else if (item.status === 'taken') words = `with ${escape(item.worker)}`;
  else if (item.status === 'expired') words = 'expired before a worker took it';

  if (failed) words = `<span class="bad">failed${words ? ':' : ''}</span>${words ? ` ${words}` : ''}`;
  return words && `<span class="note">${words}</span>`;
}

function renderRow({ task, lines }, item, time) {
  const note = noteFor(item, time);
  const over = task.status === 'done' || task.status === 'dropped' ? ' over' : '';
  const tree = lines && `<span class="tree" aria-hidden="true">${lines}</span>`;
  const mark = `<span class="mark" role="img" aria-label="${escape(task.status)}">${MARKS[task.status]}</span>`;
  return `<div class="row ${escape(task.status)}${over}">${tree}`
    + `<div class="what${note ? ' noted' : ''}"><span>${mark} <span class="quiet">${escape(task.id)}</span> `
    + `<span class="title">${escape(task.title)}</span></span> ${note}</div></div>`;
}

const EMPTY = `<p>No tasks yet. Add one from a terminal, with your own port and token:</p>
<pre>curl 127.0.0.1:PORT/api/tasks \\
  -H 'Authorization: Bearer TOKEN' \\
  -d '{"title": "My first task"}'</pre>`;

export function renderPage({ tasks, items, now = Date.now }) {
  const time = typeof now === 'function' ? now() : now;

  // Items come oldest first, so the last one seen for a task is its latest.
  const latest = new Map(items.map((item) => [item.task, item]));
  const counts = Object.keys(MARKS)
    .map((status) => [tasks.filter((task) => task.status === status).length, status])
    .filter(([count]) => count > 0)
    .map(([count, status]) => `${count} ${status}`)
    .join(' · ');
  const body = tasks.length === 0
    ? EMPTY
    : `<div class="tasks">\n${layOut(tasks)
      .map((row) => renderRow(row, latest.get(row.task.id), time))
      .join('\n')}\n</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta http-equiv="refresh" content="10">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harbour</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Harbour</h1>
${counts && `<div class="quiet">${counts}</div>`}
</header>
<main>
${body}
</main>
</body>
</html>
`;
}
