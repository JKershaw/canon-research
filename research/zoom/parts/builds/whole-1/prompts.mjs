// prompts.mjs
const CLOSING = 'When you finish, say in one line what changed.';

// Everything a reader might treat as the end of a line.
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/;

// A title must stay on its line, or the rest of it could pose as the prompt.
function nameOf(task) {
  return `${task.id} ${task.title.replace(/[\s\u0085]+/g, ' ').trim()}`;
}

function quote(text) {
  return text
    .split(LINE_BREAK)
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n');
}

function section(heading, tasks) {
  return `## ${heading}\n\n${tasks.map((task) => `- ${nameOf(task)}`).join('\n')}`;
}

export function writePrompt({ task, ancestors = [], needed = [] }) {
  const done = needed.filter((other) => other.status === 'done');
  const blocks = [`# ${nameOf(task)}`];
  if (task.description.trim() !== '') blocks.push(quote(task.description));
  if (ancestors.length > 0) blocks.push(section('Part of', ancestors));
  if (done.length > 0) blocks.push(section('Already done', done));
  blocks.push(CLOSING);
  return blocks.join('\n\n');
}
