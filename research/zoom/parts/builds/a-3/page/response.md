I've assumed the part is called `page`, so this is `page.mjs`.

```js
// page.mjs: shows a person where everything stands.
//
// renderPage({ tasks, items, now }) returns a complete HTML document.
// It is a pure function of its input: no script, no requests, no state.

const REFRESH_SECONDS = 10;
const MESSAGE_LIMIT = 280;

const MARKS = new Map([
  ['todo', '○'],
  ['doing', '◐'],
  ['done', '✓'],
  ['dropped', '✕'],
]);

// Item outcomes worth saying in words.
const TROUBLE = new Map([
  ['failed', 'failed'],
  ['expired', 'expired'],
]);

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const STYLE = `
:root { color-scheme: light dark; --fg: #222; --dim: #666; --line: #999; --bad: #b00020; --go: #8a5a00; --bg: #fdfdfb; }
@media (prefers-color-scheme: dark) {
  :root { --fg: #ddd; --dim: #999; --line: #666; --bad: #ff8a80; --go: #e5c07b; --bg: #141414; }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { margin: 0; padding: 1.25rem 1rem; background: var(--bg); color: var(--fg);
  font: 14px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace; }
header, main { max-width: 100ch; margin: 0 auto; }
header { margin-bottom: 1.25rem; color: var(--dim); }
h1 { display: inline; margin: 0 1ch 0 0; font: inherit; font-weight: bold; color: var(--fg); }
p { margin: 0 0 .7rem; }
ul { list-style: none; margin: 0; padding: 0; overflow-x: auto; }
li { display: flex; }
.tree { display: flex; flex: none; color: var(--line); }
.cell, .mark { position: relative; flex: none; white-space: pre; }
.cell { width: 3ch; overflow: hidden; }
.mark { width: 2ch; }
/* Carry the tree's lines down beside text that wraps. */
.on::after { content: ""; position: absolute; top: 1.4em; bottom: 0; left: .5ch; border-left: 1px solid var(--line); }
.text { flex: 1; min-width: 14ch; overflow-wrap: anywhere; }
a { color: inherit; text-underline-offset: .2em; }
.note { color: var(--dim); }
.bad { color: var(--bad); font-weight: normal; }
.doing .mark { color: var(--go); }
.done .mark, .done .title, .dropped .mark, .dropped .title { color: var(--dim); }
.dropped .title { text-decoration: line-through; }
code { overflow-wrap: anywhere; }
@media (max-width: 480px) {
  body { padding: 1rem .75rem; }
  .cell { width: 2ch; }
}
`;

export function renderPage({ tasks, items, now } = {}) {
  const allTasks = tasks ?? [];
  const time = readTime(now);
  const latest = latestItems(items ?? []);

  const body = allTasks.length === 0
    ? emptyNote()
    : `<ul role="list">\n${layOut(allTasks)
        .map((row) => renderRow(row, latest.get(row.task.id), time))
        .join('\n')}\n</ul>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta http-equiv="refresh" content="${REFRESH_SECONDS}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>Harbour</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<header><h1>Harbour</h1> ${renderSummary(allTasks, time)}</header>
<main>
${body}
</main>
</body>
</html>
`;
}

// --- Tree -----------------------------------------------------------------

// Flattens the tasks into rows, each with the tree cells drawn before it.
// Uses an explicit stack so a very deep tree cannot overflow the call stack.
function layOut(tasks) {
  const ordered = oldestFirst(tasks);
  const ids = new Set(ordered.map((task) => task.id));
  const children = new Map();
  const roots = [];

  for (const task of ordered) {
    const hasParent = task.parent != null && task.parent !== task.id && ids.has(task.parent);
    if (!hasParent) {
      roots.push(task); // includes tasks whose parent is missing
    } else if (children.has(task.parent)) {
      children.get(task.parent).push(task);
    } else {
      children.set(task.parent, [task]);
    }
  }

  const rows = [];
  const seen = new Set();

  const walk = (root) => {
    const stack = [{ task: root, cells: [], below: [] }];
    seen.add(root.id);
    while (stack.length > 0) {
      const { task, cells, below } = stack.pop();
      const kids = (children.get(task.id) ?? []).filter((kid) => !seen.has(kid.id));
      rows.push({ task, cells, hasChildren: kids.length > 0 });
      // Pushed in reverse so the oldest child is popped first.
      for (let i = kids.length - 1; i >= 0; i--) {
        const last = i === kids.length - 1;
        seen.add(kids[i].id);
        stack.push({
          task: kids[i],
          cells: [...below, last ? '└─ ' : '├─ '],
          below: [...below, last ? '   ' : '│  '],
        });
      }
    }
  };

  for (const root of roots) walk(root);
  // Parents that form a loop have no root. Show those tasks anyway.
  for (const task of ordered) if (!seen.has(task.id)) walk(task);

  return rows;
}

function oldestFirst(tasks) {
  // The sort is stable, so ties keep the order the task list gave them.
  return [...tasks].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
}

// --- Rows -----------------------------------------------------------------

function renderRow({ task, cells, hasChildren }, item, time) {
  const known = MARKS.has(task.status);
  const mark = known ? MARKS.get(task.status) : '?';
  const status = known ? task.status : 'unknown';

  const tree = cells.length === 0
    ? ''
    : `<span class="tree" aria-hidden="true">${cells.map(renderCell).join('')}</span>`;

  return `<li class="${status}" aria-level="${cells.length + 1}">${tree}` +
    `<span class="mark${hasChildren ? ' on' : ''}" role="img" aria-label="${status}" title="${status}">${mark}</span> ` +
    `<div class="text">${renderTitle(task)}${renderLatest(item, time)}</div></li>`;
}

function renderCell(cell) {
  const continues = cell[0] === '│' || cell[0] === '├';
  return `<span class="cell${continues ? ' on' : ''}">${cell}</span>`;
}

function renderTitle(task) {
  const title = escapeHtml(oneLine(task.title) || '(untitled)');
  const link = safeLink(task.link);
  // <bdi> keeps odd text direction in a title from reordering its neighbours.
  return link === null
    ? `<bdi class="title">${title}</bdi>`
    : `<bdi class="title"><a href="${escapeHtml(link)}" rel="noopener noreferrer">${title}</a></bdi>`;
}

function renderLatest(item, time) {
  if (!item) return '';
  const message = item.messages?.at(-1);
  const text = shorten(oneLine(message?.text), MESSAGE_LIMIT);
  const trouble = TROUBLE.get(item.status);
  if (!text && !trouble) return '';

  const parts = [];
  if (trouble) parts.push(`<strong class="bad">${trouble}${text ? ':' : ''}</strong>`);
  if (text) parts.push(`<bdi>${escapeHtml(text)}</bdi>`);
  const age = message ? ago(message.at, time) : '';
  if (age) parts.push(`(${age})`);
  return ` <span class="note">— ${parts.join(' ')}</span>`;
}

// The most recent item for each task. On a tie, the later one in the list wins.
function latestItems(items) {
  const latest = new Map();
  for (const item of items) {
    const current = latest.get(item.task);
    if (!current || (item.created ?? 0) >= (current.created ?? 0)) latest.set(item.task, item);
  }
  return latest;
}

// --- Header and empty page ------------------------------------------------

function renderSummary(tasks, time) {
  const parts = [];
  for (const status of MARKS.keys()) {
    const count = tasks.filter((task) => task.status === status).length;
    if (count > 0) parts.push(`${count} ${status}`);
  }
  const iso = new Date(time).toISOString();
  parts.push(`as of <time datetime="${iso}">${iso.slice(11, 19)} UTC</time>`);
  return parts.join(' · ');
}

function emptyNote() {
  return `<p>No tasks yet.</p>
<p>To add one, give the task list a title:</p>
<p><code>tasks.add({ title: &quot;Fix the login page&quot; })</code></p>
<p class="note">It will show up here within ${REFRESH_SECONDS} seconds.</p>`;
}

// --- Text, links and time -------------------------------------------------

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

function oneLine(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function shorten(text, limit) {
  if (text.length <= limit) return text;
  // Split by code point so an emoji is never cut in half.
  const chars = Array.from(text.slice(0, limit * 2 + 2));
  return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join('').trimEnd()}…`;
}

// Only absolute web addresses become links, never javascript: or data:.
function safeLink(value) {
  if (typeof value !== 'string') return null;
  const link = value.trim();
  if (!URL.canParse(link)) return null;
  const { protocol } = new URL(link);
  return protocol === 'https:' || protocol === 'http:' ? link : null;
}

// Accepts a time in milliseconds or a clock function that returns one.
function readTime(now) {
  const value = typeof now === 'function' ? now() : now;
  const valid = typeof value === 'number' && !Number.isNaN(new Date(value).getTime());
  return valid ? value : Date.now();
}

function ago(at, time) {
  if (!Number.isFinite(at)) return '';
  const minutes = Math.floor((time - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
```

I haven't run it. These are the choices I made where the page was open:

- **`now`**: it can be a number of milliseconds or a clock function, since the page doesn't say which.
- **Latest message**: only the task's most recent item counts. If that item has no message yet, nothing from an older attempt is shown. Messages are put on one line and cut at 280 characters.
- **Expired items**: these are named in words, the same way failed ones are.
- **Links**: only `http` and `https` addresses become links. With anything else, the title shows as plain text.
- **Broken trees**: a task whose parent is missing, or whose parents form a loop, still appears, starting from the top level.
- **Empty page**: it shows `tasks.add({ title: … })`, the only way to add a task that my page describes. If Harbour has a command or web address for this, change the text in `emptyNote()`.