The page leaves a few points open, and I settled them this way:

- **Titles and links:** these are also written by people, so any line breaks in them are collapsed to spaces. A title can't start a new heading or section.
- **Description:** it is split on every kind of line break, so no line escapes the quote. A description containing only whitespace counts as absent.
- **Ending:** the string has no trailing newline, so the closing sentence really is the last line.

I haven't run this code.

```js
// prompts.mjs
// Writes what an agent is told. Pure: the same input always gives the same prompt.

const CLOSING = 'When you finish, say in one line what changed.';

// Everything that some reader might treat as the end of a line.
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// Titles and links must stay on the line they are put on, or their text could
// pass for a heading or section of the prompt.
function oneLine(value) {
  return String(value ?? '').replace(/[\s\u0085]+/g, ' ').trim();
}

function label(task) {
  return `${oneLine(task.id)} ${oneLine(task.title)}`.trim();
}

// Returns the text as a block quote, or an empty string if there is no text.
function quote(text) {
  const lines = String(text ?? '')
    .split(LINE_BREAK)
    .map((line) => line.trimEnd());

  while (lines.length > 0 && lines[0] === '') lines.shift();
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();

  return lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
}

function section(heading, lines) {
  return lines.length > 0 ? `## ${heading}\n\n${lines.join('\n')}` : '';
}

function doneLine(task) {
  const link = oneLine(task.link);
  return link ? `- ${label(task)} — ${link}` : `- ${label(task)}`;
}

/**
 * @param {object} input
 * @param {object} input.task        the task to be done
 * @param {object[]} [input.ancestors] its parents, from the top down
 * @param {object[]} [input.needed]    the tasks it was waiting for
 * @returns {string} Markdown, ending with the closing line and no newline
 */
export function writePrompt({ task, ancestors, needed }) {
  const parents = ancestors ?? [];
  const done = (needed ?? []).filter((other) => other.status === 'done');

  return [
    `# ${label(task)}`,
    quote(task.description),
    section('Part of', parents.map((parent) => `- ${label(parent)}`)),
    section('Already done', done.map(doneLine)),
    CLOSING,
  ]
    .filter((block) => block !== '')
    .join('\n\n');
}
```