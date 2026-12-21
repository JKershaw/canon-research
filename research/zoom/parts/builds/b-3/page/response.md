The file is `page.mjs`. I haven't run it.

```js
// page.mjs: shows a person where everything stands.
// renderPage({ tasks, items, now }) returns a complete HTML document.

const REFRESH_SECONDS = 10;
const MESSAGE_LIMIT = 300;
const WRAPPED_LINES = 60;

const MARKS = { todo: '○', doing: '◐', done: '✓', dropped: '✕' };
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

// One tidy line of text: no control characters, line breaks or broken surrogates.
const oneLine = (value) =>
  String(value ?? '').toWellFormed().replace(/[\s\p{Cc}]+/gu, ' ').trim();

function clip(text, limit) {
  if (text.length <= limit) return text;
  const chars = Array.from(text);
  return chars.length <= limit ? text : chars.slice(0, limit - 1).join('').trimEnd() + '…';
}

// Only web addresses become links, so `javascript:` and the like never do.
function webAddress(link) {
  if (!link) return null;
  try {
    const url = new URL(String(link));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function age(at, now) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

// Flattens the tasks into rows, each with the tree characters that go before it.
// `prefix` is for the row's first line, `below` for any lines it wraps onto.
// Every task appears exactly once, even if its parent is missing or in a loop.
function treeRows(tasks) {
  const ids = new Set(tasks.map((task) => task.id));
  const children = new Map();
  const roots = [];
  for (const task of tasks) {
    if (task.parent == null || !ids.has(task.parent)) {
      roots.push(task);
    } else if (children.has(task.parent)) {
      children.get(task.parent).push(task);
    } else {
      children.set(task.parent, [task]);
    }
  }

  const rows = [];
  const seen = new Set();
  const walk = (root) => {
    // An explicit stack, so a very deep tree cannot overflow the call stack.
    const stack = [{ task: root, prefix: '', below: '' }];
    while (stack.length > 0) {
      const row = stack.pop();
      if (seen.has(row.task.id)) continue;
      seen.add(row.task.id);
      rows.push(row);
      const kids = (children.get(row.task.id) ?? []).filter((kid) => !seen.has(kid.id));
      for (let i = kids.length - 1; i >= 0; i--) {
        const last = i === kids.length - 1;
        stack.push({
          task: kids[i],
          prefix: row.below + (last ? '└─ ' : '├─ '),
          below: row.below + (last ? '   ' : '│  '),
        });
      }
    }
  };

  roots.forEach(walk);
  // Anything left belongs to a loop of parents. Show it rather than hide it.
  for (const task of tasks) if (!seen.has(task.id)) walk(task);
  return rows;
}

function renderLatest(item, now) {
  if (!item) return '';
  const message = item.messages?.at(-1);
  const text = clip(oneLine(message?.text), MESSAGE_LIMIT);
  const failed = item.status === 'failed';
  const expired = item.status === 'expired';
  if (!text && !failed && !expired) return '';

  const parts = [];
  if (failed || expired) {
    parts.push(`<strong>${item.status}${text ? ':' : ', no message'}</strong>`);
  }
  if (text) parts.push(`<span dir="auto">${escape(text)}</span>`);
  if (message && Number.isFinite(message.at)) {
    parts.push(`<small>${age(message.at, now)}</small>`);
  }
  return ` <span class="latest${failed ? ' failed' : ''}">${parts.join(' ')}</span>`;
}

function renderRow({ task, prefix, below }, item, now) {
  const known = Object.hasOwn(MARKS, task.status);
  const status = known ? task.status : 'unknown';
  const mark = known ? MARKS[task.status] : '?';
  const title = escape(oneLine(task.title) || '(untitled)');
  const href = webAddress(task.link);
  const name = href
    ? `<a class="title" dir="auto" href="${escape(href)}" rel="noopener noreferrer">${title}</a>`
    : `<span class="title" dir="auto">${title}</span>`;
  const lines = prefix
    ? `<span class="lines" aria-hidden="true" data-below="${below}">${prefix}</span>`
    : '';
  return (
    `<li class="${status}">${lines}<div class="task">` +
    `<span class="mark" role="img" aria-label="${status}" title="${status}">${mark}</span> ` +
    `${name}${renderLatest(item, now)}</div></li>`
  );
}

function renderSummary(tasks) {
  return Object.keys(MARKS)
    .map((status) => [tasks.filter((task) => task.status === status).length, status])
    .filter(([count]) => count > 0)
    .map(([count, status]) => `${count} ${status}`)
    .join(' · ');
}

// When a row wraps, its vertical lines are repeated beside the extra text and
// clipped to the height of the row, so the tree stays joined up on a phone.
const STYLE = `
:root { color-scheme: light dark; --ink: #222; --quiet: #6b6b6b; --paper: #fbfbf9; --bad: #b3261e; --busy: #8a5a00; }
@media (prefers-color-scheme: dark) {
  :root { --ink: #d6d6d2; --quiet: #92928d; --paper: #141414; --bad: #ff8a80; --busy: #e6b450; }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { margin: 0 auto; padding: 1rem; max-width: 110ch; background: var(--paper); color: var(--ink);
  font: 14px/1.5 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace; }
h1 { margin: 0; font-size: 1em; }
p { margin: 0; }
header, footer { color: var(--quiet); }
h1, a { color: var(--ink); }
main { margin: 1.5em 0; overflow-x: auto; }
ul { margin: 0; padding: 0; list-style: none; }
li { display: flex; }
.lines { position: relative; flex: none; overflow: hidden; white-space: pre; color: var(--quiet); }
.lines::after { position: absolute; top: 1.5em; left: 0; white-space: pre;
  content: ${Array(WRAPPED_LINES).fill('attr(data-below)').join(' "\\A" ')}; }
.task { flex: 1; min-width: 16ch; padding-left: 2ch; text-indent: -2ch; overflow-wrap: anywhere; }
.doing .mark { color: var(--busy); }
.done .title, .dropped .title, .done .mark, .dropped .mark { color: var(--quiet); }
.dropped .title { text-decoration: line-through; }
.dropped a.title { text-decoration: underline line-through; }
.latest { margin-left: 1ch; color: var(--quiet); }
.latest strong { font-weight: normal; }
.failed strong { color: var(--bad); }
small { font-size: 1em; opacity: .8; white-space: nowrap; }
code { color: var(--ink); overflow-wrap: anywhere; }
`;

export function renderPage({ tasks = [], items = [], now } = {}) {
  // `now` may be a time or a clock.
  const given = typeof now === 'function' ? now() : now;
  const date = new Date(given ?? Date.now());
  const time = Number.isNaN(date.getTime()) ? Date.now() : date.getTime();
  const stamp = new Date(time).toISOString();

  // Items come oldest first, so the last one seen for a task is its most recent.
  const latest = new Map();
  for (const item of items) latest.set(item.task, item);

  const body = tasks.length
    ? `<ul>\n${treeRows(tasks)
        .map((row) => renderRow(row, latest.get(row.task.id), time))
        .join('\n')}\n</ul>`
    : `<p>No tasks yet.</p>
<p>To add one, give the task list a title: <code>tasks.add({ title: "Paint the boat" })</code></p>`;

  return `<!DOCTYPE html>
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
<header>
<h1>Harbour</h1>
<p>${renderSummary(tasks)}</p>
</header>
<main>
${body}
</main>
<footer>as of <time datetime="${stamp}">${stamp.slice(0, 19).replace('T', ' ')} UTC</time></footer>
</body>
</html>
`;
}
```

Where the page left something open, I chose the following:

- **Adding a task:** the page doesn't say how a person reaches the system, such as a command or a web address. The empty state therefore shows the one call I was promised, `tasks.add({ title })`. If Harbour has a friendlier way in, change that line.
- **`now`:** it can be a time in milliseconds or a function that returns one.
- **Links:** only `http` and `https` addresses become links. Any other link leaves the title as plain text.
- **Messages:** each is shown on one line, cut at 300 characters, with its age. A failed item reads "failed:" before its message, or "failed, no message". Expired items are worded the same way.
- **Most recent item has no message:** nothing is shown unless it failed or expired. The page doesn't fall back to an older item, because that could mislead.
- **Odd trees:** a task whose parent is missing appears at the top level, and tasks whose parents form a loop still appear once each.
- **Loading nothing:** an empty inline icon stops the browser asking for a favicon, and a content security policy blocks scripts and outside loads.