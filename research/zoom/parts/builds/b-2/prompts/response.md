```js
// prompts.mjs
// Writes what an agent is told. Pure: the same input always gives the same prompt.

const CLOSING = 'When you finish, say in one line what changed.';

// Everything a reader might treat as the end of a line, not only "\n".
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// Titles sit outside the block quote, so they must never spill onto a second
// line, where they could pass for a heading or an instruction.
function oneLine(value) {
  return String(value ?? '').replace(/[\s\u0085]+/g, ' ').trim();
}

function label(task) {
  return `${oneLine(task.id)} ${oneLine(task.title)}`.trim();
}

// Quotes every line, blank ones included, so the quote cannot be broken out of.
// Blank lines at either end are dropped; indentation is kept.
// Returns an empty string if there is nothing to quote.
function quote(text) {
  const lines = String(text ?? '').split(LINE_BREAK);
  while (lines.length > 0 && lines[0].trim() === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  return lines
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

function section(heading, tasks) {
  if (tasks.length === 0) return '';
  const lines = tasks.map((task) => `- ${label(task)}`);
  return `## ${heading}\n\n${lines.join('\n')}`;
}

/**
 * @param {object} input
 * @param {object} input.task        the task to be done
 * @param {object[]} [input.ancestors] its parents, from the top down
 * @param {object[]} [input.needed]    the tasks it was waiting for
 * @returns {string} Markdown, ending with the closing line and no newline
 */
export function writePrompt({ task, ancestors, needed }) {
  const done = (needed ?? []).filter((other) => other.status === 'done');

  return [
    `# ${label(task)}`,
    quote(task.description),
    section('Part of', ancestors ?? []),
    section('Already done', done),
    CLOSING,
  ]
    .filter((block) => block !== '')
    .join('\n\n');
}
```

The page left a few things open, and I chose:

- **Titles:** line breaks and runs of whitespace in a title become single spaces. Titles sit outside the quote, so a multi-line one could otherwise pass for part of the prompt.
- **Descriptions:** one that is only whitespace counts as absent. Blank lines at the start and end are dropped, and everything else is kept as written.
- **Line breaks:** unusual ones, such as a lone carriage return or a Unicode line separator, also start a new quoted line.
- **Section lines:** each ancestor or needed task is written as `- ID title`, in the order given.
- **Ending:** the string has no trailing newline, so the closing sentence really is the last line.

I haven't run this code.