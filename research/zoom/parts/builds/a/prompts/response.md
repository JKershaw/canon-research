```js
// prompts.mjs
// Writes what an agent is told. Pure: the same input always gives the same prompt.

const CLOSING = 'When you finish, say in one line what changed.';

// Everything that some reader might treat as the end of a line, not only "\n".
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// Whitespace and control characters, which could break a title out of its line.
const GAPS = /[\s\u0000-\u001f\u007f-\u009f]+/g;

function oneLine(text) {
  return String(text ?? '').replace(GAPS, ' ').trim();
}

// "ID title" on a single line, whatever the title contains.
function label(task) {
  return oneLine(`${task.id} ${task.title ?? ''}`);
}

// The description as a block quote, or an empty string if there is nothing to say.
function quote(text) {
  const lines = String(text ?? '').split(LINE_BREAK);
  const isBlank = (line) => line.trim() === '';

  // Drop blank lines at either end, but keep indentation and inner blank lines.
  while (lines.length > 0 && isBlank(lines[0])) lines.shift();
  while (lines.length > 0 && isBlank(lines[lines.length - 1])) lines.pop();

  return lines.map((line) => (isBlank(line) ? '>' : `> ${line}`)).join('\n');
}

// A heading and one list item per task, or an empty string if there are no tasks.
function section(heading, tasks) {
  if (tasks.length === 0) return '';
  const items = tasks.map((task) => `- ${label(task)}`);
  return `## ${heading}\n\n${items.join('\n')}`;
}

/**
 * @param {object} input
 * @param {object} input.task the task to be done
 * @param {object[]} [input.ancestors] its parents, from the top down
 * @param {object[]} [input.needed] the tasks it was waiting for
 * @returns {string} Markdown, ending with the closing line and no trailing newline
 */
export function writePrompt({ task, ancestors, needed }) {
  const done = (needed ?? []).filter((other) => other.status === 'done');

  // The blank line between blocks also ends the quote, so that what follows
  // the description is never read as a continuation of it.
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

Where the page left something open, I chose the following:

- **Titles:** These are people's text too, so line breaks and control characters in them become single spaces. A title can't start a new line and pass for part of the prompt.
- **Description lines:** The quote covers every kind of line break, including a lone carriage return and the Unicode separators, not only `\n`. A description containing only whitespace counts as absent.
- **Needed tasks:** Any that aren't `done`, such as `dropped` ones, are left out. If none remain, so is the section.
- **Ending:** The string has no trailing newline, so the closing sentence really is the last line.

I haven't run this code.