```js
// prompts.mjs
// Writes what an agent is told about a task. Pure: the same input always
// gives the same prompt.

const CLOSING = 'When you finish, say in one line what changed.';

// Everything a reader might treat as a line break, not only \n.
const LINE_BREAK = /\r\n|[\n\r\v\f\x85\u2028\u2029]/;

// Titles and links share a line with the prompt's own text, so they must not
// be able to start a new one.
function oneLine(text) {
  return String(text ?? '').replace(/[\s\x85]+/g, ' ').trim();
}

function label(task) {
  return oneLine(`${task.id} ${task.title ?? ''}`);
}

// Puts every line inside a block quote, blank ones included, as a bare blank
// line would end the quote. Blank lines at either end are dropped.
function quote(text) {
  const lines = String(text ?? '').split(LINE_BREAK);
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

function section(heading, lines) {
  return `## ${heading}\n\n${lines.join('\n')}`;
}

function doneLine(task) {
  const link = oneLine(task.link);
  return link ? `- ${label(task)}: ${link}` : `- ${label(task)}`;
}

/**
 * @param {object} input
 * @param {object} input.task        the task to be done
 * @param {object[]} [input.ancestors] its parents, from the top down
 * @param {object[]} [input.needed]    the tasks it was waiting for
 * @returns {string} Markdown, ending with the closing line
 */
export function writePrompt({ task, ancestors, needed }) {
  const blocks = [`# ${label(task)}`];

  const description = quote(task.description);
  if (description) blocks.push(description);

  const parents = ancestors ?? [];
  if (parents.length > 0) {
    blocks.push(section('Part of', parents.map((parent) => `- ${label(parent)}`)));
  }

  // A needed task may have been dropped instead of done; only claim what is done.
  const done = (needed ?? []).filter((other) => other.status === 'done');
  if (done.length > 0) {
    blocks.push(section('Already done', done.map(doneLine)));
  }

  // No trailing newline, so the closing is the last line however it is split.
  blocks.push(CLOSING);
  return blocks.join('\n\n');
}
```

I haven't run this. Where the page left something open, I chose the following:

- **Titles and links** are collapsed onto one line, so a title containing a line break can't add its own heading or instruction to the prompt.
- **Descriptions** are split on every kind of line break, including `\r` and the Unicode separators. Blank lines inside the description are quoted too. One that is only whitespace counts as having no description.
- **List lines** read `- ID title`, and a done task with a link reads `- ID title: link`.
- **The ending** has no trailing newline, so the closing sentence really is the last line.