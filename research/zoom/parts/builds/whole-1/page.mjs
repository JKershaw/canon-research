// page.mjs
const MARKS = { todo: '○', doing: '◐', done: '✓', dropped: '✕' };
const LONGEST_NOTE = 2000;

const STYLE = `
:root { color-scheme: light dark; --ink: #222; --quiet: #666; --paper: #fbfbf9; --bad: #a32020; }
@media (prefers-color-scheme: dark) {
  :root { --ink: #d6d6d0; --quiet: #96968f; --paper: #141513; --bad: #f08c80; }
}
body {
  margin: 0 auto; padding: 1rem; max-width: 60rem;
  color: var(--ink); background: var(--paper);
  font: 0.9375rem/1.5 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
}
h1 { margin: 0; font-size: 1em; }
header { margin-bottom: 1.5em; }
header p { margin: 0; color: var(--quiet); }
main { overflow-x: auto; }
.row { display: flex; }
.branch { flex: none; white-space: pre; color: var(--quiet); }
.body { flex: 1; min-width: 14ch; overflow-wrap: anywhere; unicode-bidi: isolate; }
.id, .note, .done .title, .dropped .title { color: var(--quiet); }
.dropped .title { text-decoration: line-through; }
.note { display: block; max-height: 4.5em; overflow-y: auto; white-space: pre-wrap; unicode-bidi: isolate; }
.failed { color: var(--bad); }
pre { white-space: pre-wrap; overflow-wrap: anywhere; }
`;

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escape(value) {
  return String(value).replace(/[&<>"']/g, (character) => ENTITIES[character]);
}

function age(from, to) {
  const minutes = Math.floor(Math.max(0, to - from) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function renderNote(item, time) {
  if (!item) return '';
  const failed = item.status === 'failed';
  const message = item.messages.findLast(({ text }) => text.trim() !== '');
  if (!message) return failed ? '<span class="note failed">failed</span>' : '';

  let text = message.text.trim();
  if (text.length > LONGEST_NOTE) text = `…${text.slice(-LONGEST_NOTE)}`;
  const when = age(message.at, time);
  return failed
    ? `<span class="note"><span class="failed">failed</span> ${when}: ${escape(text)}</span>`
    : `<span class="note">${when}: ${escape(text)}</span>`;
}

function renderTree(tasks, items, time) {
  const known = new Set(tasks.map((task) => task.id));
  const children = new Map();
  for (const task of tasks) {
    const parent = known.has(task.parent) ? task.parent : null;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(task);
  }
  // Items come oldest first, so the last one written for a task is the newest.
  const latest = new Map(items.map((item) => [item.task, item]));

  const rows = [];
  function addRow(task, branch, indent) {
    rows.push(
      `<div class="row ${escape(task.status)}">`
      + `<span class="branch">${branch}</span>`
      + '<span class="body">'
      + `<span class="mark" role="img" aria-label="${escape(task.status)}">${MARKS[task.status] ?? '?'}</span> `
      + `<span class="id">${escape(task.id)}</span> `
      + `<span class="title">${escape(task.title)}</span>`
      + renderNote(latest.get(task.id), time)
      + '</span></div>',
    );
    const below = children.get(task.id) ?? [];
    below.forEach((child, index) => {
      const last = index === below.length - 1;
      addRow(child, `${indent}${last ? '└─ ' : '├─ '}`, `${indent}${last ? '   ' : '│  '}`);
    });
  }
  for (const root of children.get(null) ?? []) addRow(root, '', '');
  return rows.join('\n');
}

const EMPTY = `<p>No tasks yet. Add one from a terminal:</p>
<pre>curl 127.0.0.1:PORT/api/tasks \\
  -H "Authorization: Bearer $HARBOUR_TOKEN" \\
  -d '{"title": "My first task"}'</pre>
<p>PORT is the number in this page’s address, and HARBOUR_TOKEN is the token Harbour was started with.</p>`;

function renderCounts(tasks) {
  return Object.entries(MARKS)
    .map(([status, mark]) => [mark, tasks.filter((task) => task.status === status).length, status])
    .filter(([, count]) => count > 0)
    .map(([mark, count, status]) => `${mark} ${count} ${status}`)
    .join(' · ');
}

export function renderPage({ tasks, items, now = Date.now }) {
  const time = typeof now === 'function' ? now() : now;
  const isEmpty = tasks.length === 0;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="10">
<title>Harbour</title>
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Harbour</h1>
${isEmpty ? '' : `<p>${renderCounts(tasks)}</p>`}
</header>
<main>
${isEmpty ? EMPTY : renderTree(tasks, items, time)}
</main>
</body>
</html>
`;
}
