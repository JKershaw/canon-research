This is `page.mjs`. I haven't run it.

```js
// page.mjs: shows a person where everything stands.
//
// renderPage({ tasks, items, now }) returns a complete HTML document as a
// string. It is a pure function of its input: no script, no outside resources.

const REFRESH_SECONDS = 10;
const MESSAGE_LIMIT = 300;

const MARKS = { todo: '○', doing: '◐', done: '✓', dropped: '✕' };

// Every cell of the tree is three characters wide. A "line" cell carries on
// downwards when the text beside it wraps, so the tree never looks broken.
const cell = (text, line) =>
  `<span class="cell${line ? ' line' : ''}" aria-hidden="true">${text}</span>`;
const TEE = cell('├─ ', true);
const ELBOW = cell('└─ ', false);
const PIPE = cell('│  ', true);
const BLANK = cell('   ', false);

const STYLE = `
:root {
  color-scheme: light dark;
  --bg: #fbfbf9; --fg: #22221f; --dim: #6a6a64; --line: #a3a39b;
  --doing: #8a5a00; --done: #2f6f3e; --bad: #b3261e;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #141414; --fg: #d8d8d2; --dim: #96968e; --line: #5c5c56;
    --doing: #e0b050; --done: #7fbf8c; --bad: #f28b82;
  }
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0 auto; padding: 1.5em 1em 3em; max-width: 100ch;
  background: var(--bg); color: var(--fg);
  font: 15px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "DejaVu Sans Mono", monospace;
}
h1 { margin: 0; font-size: 1em; }
p { margin: 0; }
header { margin-bottom: 1.5em; }
header p, .note { color: var(--dim); }
ul { list-style: none; margin: 0; padding: 0; overflow-x: auto; }
li { display: flex; }
.cell, .mark { flex: none; position: relative; overflow: hidden; white-space: pre; }
.cell { width: 3ch; color: var(--line); }
.mark { width: 2ch; }
.line::after {
  content: "${'│\\A '.repeat(60)}";
  position: absolute; top: 1.5em; left: 0; white-space: pre; color: var(--line);
}
.text { flex: 1 1 0; min-width: 16ch; overflow-wrap: anywhere; }
.note { margin-left: 1ch; }
.doing .mark { color: var(--doing); }
.done .mark { color: var(--done); }
.done .title, .dropped .title, .dropped .mark { color: var(--dim); }
.dropped .title { text-decoration: line-through; }
.failed { color: var(--bad); }
code { overflow-wrap: anywhere; }
`;

/** Flatten a value to one tidy line of well-formed text. Not yet escaped. */
function oneLine(value) {
  return String(value ?? '')
    .toWellFormed()
    .replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, ' ')
    .trim();
}

function escape(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Cut long text without splitting a character in two. */
function shorten(text, limit) {
  if (text.length <= limit) return text;
  const characters = Array.from(text.slice(0, limit * 2));
  if (characters.length <= limit) return text;
  return characters.slice(0, limit).join('').trimEnd() + '…';
}

/** Text from outside, escaped, with its writing direction kept to itself. */
const outside = (text) => `<bdi>${escape(text)}</bdi>`;

function ago(at, now) {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return '';
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function clock(now) {
  const date = new Date(now);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

/**
 * Put tasks in display order, each with the cells drawn before it.
 *
 * Every task appears exactly once, whatever the data looks like: a task whose
 * parent is missing is shown at the top level, and a loop of parents is cut
 * open. It uses its own stack, so a very deep tree cannot overflow.
 */
function layOut(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const children = new Map();
  const roots = [];
  for (const task of tasks) {
    if (task.parent == null || task.parent === task.id || !byId.has(task.parent)) {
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
    const stack = [{ task: root, before: '', below: '' }];
    while (stack.length > 0) {
      const { task, before, below } = stack.pop();
      seen.add(task.id);
      const kids = (children.get(task.id) ?? []).filter((kid) => !seen.has(kid.id));
      rows.push({ task, before, hasChildren: kids.length > 0 });
      for (let i = kids.length - 1; i >= 0; i--) {
        const last = i === kids.length - 1;
        stack.push({
          task: kids[i],
          before: below + (last ? ELBOW : TEE),
          below: below + (last ? BLANK : PIPE),
        });
      }
    }
  };

  for (const root of roots) walk(root);

  // Anything left hangs from a loop of parents. Climb into the loop first, so
  // that tasks hanging off it still appear beneath their own parent.
  for (const task of tasks) {
    if (seen.has(task.id)) continue;
    const climbed = new Set();
    let top = task;
    while (!climbed.has(top.id)) {
      climbed.add(top.id);
      top = byId.get(top.parent);
    }
    walk(top);
  }

  return rows;
}

/** What to say beside a task, given its most recent item. */
function renderNote(item, now) {
  if (!item) return '';
  const message = item.messages?.at(-1);
  const text = shorten(oneLine(message?.text), MESSAGE_LIMIT);

  // An ending other than "done" is always put into words.
  const ending = ['failed', 'expired', 'cancelled'].includes(item.status) ? item.status : '';
  const word = ending === 'failed' ? '<strong class="failed">failed</strong>' : ending;

  let said;
  if (text) {
    said = (word ? `${word}: ` : '') + outside(text);
  } else if (word) {
    said = `${word}, no message`;
  } else if (item.status === 'waiting') {
    said = 'waiting for a worker';
  } else if (item.status === 'taken') {
    const worker = shorten(oneLine(item.worker), 60);
    said = `taken${worker ? ` by ${outside(worker)}` : ''}, no message yet`;
  } else {
    return '';
  }

  const age = text ? ago(message.at, now) : '';
  return ` <span class="note">${said}${age ? ` · ${age}` : ''}</span>`;
}

function renderRow({ task, before, hasChildren }, item, now) {
  const known = Object.hasOwn(MARKS, task.status);
  const status = known ? task.status : 'unknown';
  const mark = known ? MARKS[task.status] : '?';
  const title = oneLine(task.title) || '(untitled)';
  return (
    `<li class="${status}">${before}` +
    `<span class="mark${hasChildren ? ' line' : ''}" role="img" aria-label="${status}">${mark} </span>` +
    `<span class="text"><span class="title">${outside(title)}</span>${renderNote(item, now)}</span></li>`
  );
}

function renderSummary(tasks) {
  return Object.entries(MARKS)
    .map(([status, mark]) => {
      const count = tasks.filter((task) => task.status === status).length;
      return count > 0 ? `${mark} ${count} ${status}` : '';
    })
    .filter(Boolean)
    .join(' · ');
}

const EMPTY = `<p>No tasks yet.</p>
<p>Add one with <code>tasks.add({ title: &quot;What needs doing&quot; })</code> and it will appear here.</p>`;

export function renderPage({ tasks = [], items = [], now = Date.now() } = {}) {
  // Other parts are handed a clock, so accept a clock here as well as a time.
  const time = Number(typeof now === 'function' ? now() : now);

  // Items come oldest first, so the last one seen for a task is the latest.
  const latest = new Map();
  for (const item of items) latest.set(item.task, item);

  const summary = renderSummary(tasks);
  const at = clock(time);
  const main =
    tasks.length === 0
      ? EMPTY
      : `<ul>\n${layOut(tasks)
          .map((row) => renderRow(row, latest.get(row.task.id), time))
          .join('\n')}\n</ul>`;

  // The empty icon stops browsers from asking for /favicon.ico. The policy
  // backs up the escaping: even markup that slipped through could not run.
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
<header>
<h1>Harbour</h1>
${summary ? `<p>${summary}</p>\n` : ''}${at ? `<p>as of ${at}</p>\n` : ''}</header>
<main>
${main}
</main>
</body>
</html>
`;
}
```

I made these choices where the page left things open:

- **Adding a task:** the empty page shows `tasks.add({ title: … })`, the only way to add a task that I was told about. If Harbour has a command or web address for this, change the `EMPTY` text to match.
- **`now`:** it can be a time in milliseconds or a clock function, since the other parts are given `now` without saying which it is.
- **Damaged trees:** every task appears exactly once. A task whose parent is missing moves to the top level, and a loop of parents is cut open.
- **Messages:** each is shown on one line and cut at 300 characters with an `…`, followed by its age. "Expired" and "cancelled" are put into words, as "failed" is. If an item has no message yet, the page says whether it is waiting or who took it.
- **Safety:** all outside text is escaped, and a content security policy blocks scripts and outside loads as a second guard.