```js
#!/usr/bin/env node
// Gives a page to an AI, together with the other pages it needs, and saves
// what the AI writes.
//
//   node canon/build.mjs FOLDER FILE PAGE [ALSO...]

import { spawn } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TREE = fileURLToPath(new URL('./tree/', import.meta.url));

const USAGE = `Usage: node canon/build.mjs FOLDER FILE PAGE [ALSO...]

  FOLDER  where to save message.md, answer.md and FILE
  FILE    the name for the file the AI writes
  PAGE    the page to build, by its path in canon/tree, without .md
  ALSO    any other pages to include

For example: node canon/build.mjs out index.html website examples/bakery`;

const NO_BUILDER = `Set BUILDER to the command that runs your AI.

It can be any command that reads a message from its input and prints an answer.
It runs in a shell, in a new empty folder, so use full paths for any files in it.

For example: BUILDER='claude -p' node canon/build.mjs out index.html website`;

// A problem to report in plain words, without a stack trace.
class Problem extends Error {}

// ---------------------------------------------------------------- pages

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

const pageFile = (name) => join(TREE, `${name}.md`);
const pageExists = (name) => isFile(pageFile(name));

// Tidies a page's name, so that the same page always has the same name.
function pageName(given) {
  const name = posix
    .normalize(given.replaceAll('\\', '/').replace(/\.md$/, ''))
    .replace(/\/+$/, '');
  if (!name || name === '.' || name === '..' || name.startsWith('../') || name.startsWith('/')) {
    throw new Problem(`"${given}" is not the name of a page in ${TREE}`);
  }
  return name;
}

// Every page in the folder of the same name, however deep.
// Each page is followed by the pages inside it.
function pagesInside(name) {
  const folder = join(TREE, name);
  if (!isFolder(folder)) return [];
  const children = new Set();
  for (const entry of readdirSync(folder)) {
    if (entry.startsWith('.')) continue;
    if (isFolder(join(folder, entry))) children.add(entry);
    else if (entry.endsWith('.md')) children.add(entry.slice(0, -'.md'.length));
  }
  return [...children].sort().flatMap((child) => {
    const inner = `${name}/${child}`;
    return [...(pageExists(inner) ? [inner] : []), ...pagesInside(inner)];
  });
}

// The pages a page is inside, nearest first. A folder need not have a page.
function pagesAbove(name) {
  const above = [];
  for (let up = posix.dirname(name); up !== '.'; up = posix.dirname(up)) {
    if (pageExists(up)) above.push(up);
  }
  return above;
}

// The packs linked from any "Made with" line of a page.
function packsOf(name, text) {
  const packs = [];
  let fence = null;
  for (const line of text.split(/\r?\n/)) {
    if (fence) {
      if (closesFence(line, fence)) fence = null;
      continue;
    }
    fence = opensFence(line);
    if (fence || !/^\s*(?:[-*+]\s+)?[*_]*made with\b/i.test(line)) continue;

    for (const [, link] of line.matchAll(/\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) {
      const target = link.replace(/[?#].*$/, '');
      if (/^[a-z][a-z\d+.-]*:/i.test(target) || !target.endsWith('.md')) continue;
      let path = target;
      try {
        path = decodeURIComponent(target);
      } catch {
        // Not an encoded link, so use it as it is written.
      }
      packs.push(pageName(posix.join(posix.dirname(name), path)));
    }
  }
  return packs;
}

// Every page the message needs, in order and only once: a Map of name to text.
function gather(page, also) {
  const pages = new Map();
  const add = (name, why = '') => {
    if (pages.has(name)) return;
    if (!pageExists(name)) {
      throw new Problem(`There is no page "${name}"${why}. Looked for ${pageFile(name)}`);
    }
    pages.set(name, readFileSync(pageFile(name), 'utf8'));
  };

  add(page);
  for (const name of pagesInside(page)) add(name);
  for (const name of pagesAbove(page)) add(name);
  add('canon', ', which every build needs');

  // A Map also visits what is added during the loop, so packs of packs are found.
  for (const [name, text] of pages) {
    for (const pack of packsOf(name, text)) add(pack, `, which "${name}" is made with`);
  }

  for (const name of also) add(name);
  return pages;
}

// -------------------------------------------------------------- message

function writeMessage(pages, ask) {
  const [first] = pages.keys();
  const parts = [
    `Build the page that comes first below, ${first}.md. The pages after it are there to help you build it.\n\n`
      + 'Return one complete file in a single fenced code block. '
      + 'Wherever the pages leave something open, decide for yourself.\n',
  ];
  if (ask?.trim()) parts.push(ask.endsWith('\n') ? ask : `${ask}\n`);
  for (const [name, text] of pages) {
    parts.push(`===== ${name}.md =====\n\n${text}${text.endsWith('\n') ? '' : '\n'}`);
  }
  return parts.join('\n');
}

// --------------------------------------------------------------- answer

function opensFence(line) {
  const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line.replace(/\r$/, ''));
  if (!match) return null;
  const [, indent, marks, info] = match;
  if (marks[0] === '`' && info.includes('`')) return null;
  return { indent: indent.length, mark: marks[0], size: marks.length };
}

function closesFence(line, fence) {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return match !== null && match[1][0] === fence.mark && match[1].length >= fence.size;
}

// The longest code block, or null. A block that never closes was cut short,
// so it does not count.
function longestBlock(answer) {
  let longest = null;
  let fence = null;
  let lines = [];
  for (const line of answer.split('\n')) {
    if (!fence) {
      fence = opensFence(line);
      lines = [];
    } else if (closesFence(line, fence)) {
      const block = lines.map((each) => `${each}\n`).join('');
      if (block.trim() && block.length > (longest?.length ?? 0)) longest = block;
      fence = null;
    } else {
      lines.push(line.replace(new RegExp(`^ {0,${fence.indent}}`), ''));
    }
  }
  return longest;
}

// ------------------------------------------------------------------- AI

// Runs the AI in a new empty folder. Resolves to what it printed, and to what
// went wrong, if anything did.
async function runBuilder(command, message) {
  const folder = mkdtempSync(join(tmpdir(), 'build-'));

  // The message is all the AI is told, so leave out what is about this run.
  const env = { ...process.env, PWD: folder };
  for (const name of ['ASK', 'BUILDER', 'OLDPWD', 'INIT_CWD']) delete env[name];

  try {
    return await new Promise((done) => {
      const chunks = [];
      const finish = (failure) => done({
        answer: Buffer.concat(chunks).toString('utf8'),
        failure,
      });
      const child = spawn(command, {
        shell: true,
        cwd: folder,
        env,
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      child.on('error', (error) => finish(error.message));
      child.on('close', (code, signal) => {
        if (signal) finish(`it was stopped by ${signal}`);
        else if (code !== 0) finish(`it exited with ${code}`);
        else finish(null);
      });
      child.stdout.on('data', (chunk) => chunks.push(chunk));
      // A command may stop before reading everything. How it exits says enough.
      child.stdin.on('error', () => {});
      child.stdin.end(message);
    });
  } finally {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // A leftover temporary folder should not spoil the build.
    }
  }
}

// ----------------------------------------------------------------- main

async function main([folderGiven, file, pageGiven, ...alsoGiven]) {
  if (!folderGiven || !file || !pageGiven) throw new Problem(USAGE);

  const command = process.env.BUILDER;
  if (!command?.trim()) throw new Problem(NO_BUILDER);

  const folder = resolve(folderGiven);
  const messagePath = join(folder, 'message.md');
  const answerPath = join(folder, 'answer.md');
  const filePath = resolve(folder, file);
  if (filePath === messagePath || filePath === answerPath) {
    throw new Problem(`FILE cannot be ${file}, because the tool saves its own ${file} there.`);
  }

  const pages = gather(pageName(pageGiven), alsoGiven.map(pageName));
  const message = writeMessage(pages, process.env.ASK);

  mkdirSync(folder, { recursive: true });
  writeFileSync(messagePath, message);
  // An answer from an earlier run would not belong to this message.
  if (existsSync(answerPath)) rmSync(answerPath);

  console.log(`Sending ${pages.size} pages: ${[...pages.keys()].join(', ')}`);
  const { answer, failure } = await runBuilder(command, message);

  const arrived = answer.trim() !== '';
  if (arrived) writeFileSync(answerPath, answer);
  const saved = arrived ? ` Its answer is in ${answerPath}` : ' It printed no answer.';

  if (failure) throw new Problem(`The AI failed: ${failure}.${saved}`);

  const block = longestBlock(answer);
  if (block === null) {
    throw new Problem(`The answer has no complete code block, so ${file} was not written.${saved}`);
  }

  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, block);
  console.log(`Saved ${filePath}`);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  // Problems, and errors from the system such as a folder that can't be
  // written, need only their message. Anything else is a bug.
  console.error(error instanceof Problem || error.code ? error.message : error);
  process.exitCode = 1;
}
```