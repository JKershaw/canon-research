The file is `page.mjs`. I haven't run it.

```js
// page.mjs: shows a person where everything stands.
// renderPage({ tasks, items, now }) returns a complete HTML document.

const REFRESH_SECONDS = 10;
const MAX_MESSAGE = 500;

const MARKS = new Map([
  ['todo', '○'],
  ['doing', '◐'],
  ['done', '✓'],
  ['dropped', '✕'],
]);

// Said whether or not the item has a message.
const ENDINGS = new Map([
  ['failed', 'failed'],
  ['expired', 'expired'],
  ['cancelled', 'cancelled'],
]);

const ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

// Continues a tree line down the side of a row whose text wraps.
const LONG_LINE = '\\A│'.repeat(60);

const STYLE = `
:root { color-scheme: light dark; --bg: #fbfbf9; --fg: #222; --dim: #6a6a6a; --bad: #b3261e; --now: #1b6e3c; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #111; --fg: #ddd; --dim: #929292; --bad: #ff8a80; --now: #7fd49b; }
}
* { box-sizing: border-box; }
body {
  margin: 0 auto; padding: 1.25rem 1rem 3rem; max-width: 110ch;
  background: var(--bg); color: var(--fg);
  font: 14px/1.3 ui-monospace, Menlo, Consolas, "DejaVu Sans Mono", monospace;
  -webkit-text-size-adjust: 100%;
}
h1 { margin: 0; font-size: inherit; }
header { margin-bottom: 1.3em; }
header p { margin: 0; color: var(--dim); }
ul { list-style: none; margin: 0; padding: 0; overflow-x: auto; }
li { display: flex; }
.lines { display: flex; flex: none; white-space: pre; color: var(--dim); }
.lines i { flex: none; font-style: normal; position: relative; overflow: hidden; }
.lines .on::after { content: "${LONG_LINE}"; position: absolute; top: 0; left: 0; }
.mark { flex: none; width: 2ch; }
.text { flex: 1; min-width: 14ch; overflow-wrap: anywhere; }
.note { color: var(--dim); margin-left: 1ch; }
.failed { color: var(--bad); }
.doing > .mark { color: var(--now); }
.done > .text, .dropped > .text, .done > .mark, .dropped > .mark { color: var(--dim); }
.dropped .title { text-decoration: line-through; }
`;

/** Makes any value safe to place in HTML text or a quoted attribute. */
function escape(value) {
  return String(value ?? '')
    .toWellFormed()
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '')
    .replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

function shorten(text) {
  if (text.length <= MAX_MESSAGE) return text;
  // Do not leave half of a surrogate pair at the cut.
  return text.slice(0, MAX_MESSAGE).replace(/[\ud800-\udbff]$/, '').trimEnd() + '…';
}

function age(at, now) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return '';
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Puts tasks in reading order, each with the tree cells drawn before it.
 * Every task appears exactly once, even if its parent is missing or its
 * ancestors form a loop. Uses a stack, so depth is not limited by recursion.
 */
function layOut(tasks) {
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
    const stack = [{ task: root, before: '', branch: '', after: '' }];
    while (stack.length > 0) {
      const { task, before, branch, after } = stack.pop();
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      rows.push({ task, lines: before + branch });

      const inner = before + after;
      const kids = (children.get(task.id) ?? []).filter((kid) => !seen.has(kid.id));
      for (let i = kids.length - 1; i >= 0; i--) {
        const last = i === kids.length - 1;
        stack.push({
          task: kids[i],
          before: inner,
          branch: last ? '<i>└─ </i>' : '<i class="on">├─ </i>',
          after: last ? '<i>   </i>' : '<i class="on">│  </i>',
        });
      }
    }
  };

  roots.forEach(walk);
  // Anything left is in, or hangs from, a loop of parents.
  for (const task of tasks) if (!seen.has(task.id)) walk(task);
  return rows;
}

/** What to say beside a task about its most recent item. */
function renderNote(item, now) {
  if (!item) return '';
  const message = item.messages?.at(-1);
  const text = shorten(String(message?.text ?? '').trim());
  const ending = ENDINGS.get(item.status);

  let words = '';
  if (ending) {
    words = `<span class="${ending}">${ending}${text ? ':' : ''}</span>`;
  } else if (!text && item.status === 'waiting') {
    words = 'waiting for a worker';
  } else if (!text && item.status === 'taken') {
    words = item.worker ? `taken by <bdi>${escape(item.worker)}</bdi>` : 'taken';
  }

  const parts = [];
  if (words) parts.push(words);
  if (text) parts.push(`<bdi>${escape(text)}</bdi>`);
  if (parts.length === 0) return '';

  const when = message ? age(message.at, now) : '';
  if (when) parts.push(`(${when})`);
  return ` <span class="note">${parts.join(' ')}</span>`;
}

function renderRow({ task, lines }, item, now) {
  const known = MARKS.has(task.status);
  const status = known ? task.status : 'unknown';
  const mark = known ? MARKS.get(status) : '?';
  const tree = lines ? `<span class="lines" aria-hidden="true">${lines}</span>` : '';
  return (
    `<li class="${status}">${tree}` +
    `<span class="mark" role="img" aria-label="${status}" title="${status}">${mark}</span>` +
    `<span class="text"><bdi class="title">${escape(task.title)}</bdi>` +
    `${renderNote(item, now)}</span></li>`
  );
}

function renderSummary(tasks, now) {
  const parts = [];
  for (const [status, mark] of MARKS) {
    const count = tasks.filter((task) => task.status === status).length;
    if (count > 0) parts.push(`${mark} ${count} ${status}`);
  }
  const date = new Date(now);
  if (!Number.isNaN(date.getTime())) {
    const clock = [date.getHours(), date.getMinutes(), date.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':');
    parts.push(`as of <time datetime="${date.toISOString()}">${clock}</time>`);
  }
  return parts.join(' · ');
}

const EMPTY = `<p>No tasks yet.</p>
<p>To add one, give it a title:</p>
<p><code>tasks.add({ title: &quot;Fix the login form&quot; })</code></p>`;

export function renderPage({ tasks, items, now } = {}) {
  const allTasks = tasks ?? [];
  const time = typeof now === 'function' ? now() : (now ?? Date.now());

  // Items come oldest first, so the last one seen for a task is its latest.
  const latest = new Map();
  for (const item of items ?? []) latest.set(item.task, item);

  const body =
    allTasks.length === 0
      ? EMPTY
      : `<ul>\n${layOut(allTasks)
          .map((row) => renderRow(row, latest.get(row.task.id), time))
          .join('\n')}\n</ul>`;

  // The empty icon stops browsers from asking the server for /favicon.ico.
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta http-equiv="refresh" content="${REFRESH_SECONDS}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Harbour</title>
<link rel="icon" href="data:,">
<style>${STYLE}</style>
</head>
<body>
<header>
<h1>Harbour</h1>
<p>${renderSummary(allTasks, time)}</p>
</header>
<main>
${body}
</main>
</body>
</html>
`;
}
```

These are the choices I made where the page left room:

- **Adding a task:** the page names no command or address for adding tasks, so the empty page shows the one way I was told about, `tasks.add({ title: … })`. If Harbour has a command line or HTTP route for this, change the `EMPTY` constant to show it.
- **Odd trees:** a task whose parent is missing appears at the top level. Tasks caught in a loop of parents still appear, once each.
- **Item states:** as well as "failed", the page says "expired" or "cancelled". If the latest item has no message yet, it says "waiting for a worker" or "taken by" and the worker's name.
- **Long messages:** these are cut at 500 characters with an `…`, so one long report can't bury the tree. `MAX_MESSAGE` sets the limit.
- **`now`:** this can be a number of milliseconds or a function that returns one, since the page doesn't say which. The clock at the top uses the server's local time.