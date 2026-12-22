`canon/build.mjs`:

```js
#!/usr/bin/env node
// Gives a page to an AI, together with the other pages it needs, and saves what the AI writes.
//
//   node canon/build.mjs FOLDER FILE PAGE [ALSO...]
//
// BUILDER  a shell command that reads a message from its input and prints an answer
// ASK      optional text added to the start of the message

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const canon = path.dirname(fileURLToPath(import.meta.url));
const tree = path.join(canon, 'tree');

const usage = 'Usage: node canon/build.mjs FOLDER FILE PAGE [ALSO...]';

const request =
  'Build the first page below. Return one complete file in a single fenced code block. ' +
  'The other pages are there to help you build it. ' +
  'Wherever the pages leave something open, decide for yourself.';

const isFile = async (file) => {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
};

/** Turns a page name, such as "examples/bakery", into its parts. */
function parts(name) {
  const found = name.replace(/\.md$/, '').split('/').filter((part) => part && part !== '.');
  if (!found.length || found.includes('..') || path.isAbsolute(name)) {
    throw new Error(`Not a page name: "${name}". Name pages by their path in canon/tree, without .md.`);
  }
  return found;
}

const fileOf = (names) => `${path.join(tree, ...names)}.md`;

async function named(name) {
  const file = fileOf(parts(name));
  if (!(await isFile(file))) throw new Error(`There is no page "${name}" (looked for ${file}).`);
  return file;
}

/** Every page in a folder, however deep, with each page ahead of the pages inside it. */
async function inside(folder) {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
  const names = new Set(
    entries
      .filter((entry) => entry.isDirectory() || entry.name.endsWith('.md'))
      .map((entry) => (entry.isDirectory() ? entry.name : entry.name.slice(0, -3))),
  );
  const found = [];
  for (const name of [...names].sort()) {
    const page = path.join(folder, `${name}.md`);
    if (await isFile(page)) found.push(page);
    found.push(...(await inside(path.join(folder, name))));
  }
  return found;
}

/** The fenced code blocks in some Markdown, and the lines that are outside them. */
function markdown(text) {
  const blocks = [];
  const prose = [];
  let open = null;

  for (const line of text.split(/(?<=\n)/)) {
    const bare = line.replace(/\r?\n$/, '');
    if (open) {
      const close = bare.match(/^\s*(`+|~+)\s*$/);
      if (close && close[1][0] === open.fence[0] && close[1].length >= open.fence.length) {
        blocks.push(open.body);
        open = null;
      } else {
        let indent = 0;
        while (indent < open.indent && line[indent] === ' ') indent++;
        open.body += line.slice(indent);
      }
      continue;
    }
    const start = bare.match(/^(\s*)(`{3,}(?=[^`]*$)|~{3,})/);
    if (start) open = { indent: start[1].length, fence: start[2], body: '' };
    else prose.push(bare);
  }
  // A block that never closes is left out: the answer was probably cut short.
  return { blocks, prose };
}

/** The packs named on a page's "Made with" lines. */
function packsOf(file, text) {
  return markdown(text)
    .prose.filter((line) => /^\s*(?:[-*+]\s+)?Made with\b/.test(line))
    .flatMap((line) => [...line.matchAll(/\]\(\s*<?([^)\s>#]+\.md)(?:#[^)\s>]*)?>?[^)]*\)/g)])
    .map((match) => match[1])
    .filter((link) => !/^[a-z][a-z0-9+.-]*:/i.test(link))
    .map((link) => path.resolve(path.dirname(file), decodeURIComponent(link)));
}

async function gather(pageName, alsoNames) {
  const pages = new Map(); // file -> text, in the order the message needs
  const add = async (file) => {
    if (pages.has(file)) return;
    try {
      pages.set(file, await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      throw new Error(`A page is missing: ${file}`);
    }
  };

  // 1. The page itself, and every page inside it.
  const names = parts(pageName);
  await add(await named(pageName));
  for (const file of await inside(path.join(tree, ...names))) await add(file);

  // 2. The pages it is inside, and canon.md.
  for (let depth = 1; depth < names.length; depth++) {
    const above = fileOf(names.slice(0, depth));
    if (await isFile(above)) await add(above);
  }
  const roots = [path.join(tree, 'canon.md'), path.join(canon, 'canon.md'), path.join(canon, '..', 'canon.md')];
  let root;
  for (const file of roots) {
    if (await isFile(file)) {
      root = file;
      break;
    }
  }
  if (root) await add(root);
  else console.error('Note: there is no canon.md, so the message goes without it.');

  // 3. The packs those pages are made with, and the packs those are made with.
  const queue = [...pages];
  for (let i = 0; i < queue.length; i++) {
    for (const pack of packsOf(...queue[i])) {
      if (pages.has(pack)) continue;
      await add(pack);
      queue.push([pack, pages.get(pack)]);
    }
  }

  // 4. Any pages named as ALSO.
  for (const name of alsoNames) await add(await named(name));

  return pages;
}

function compose(pages, ask) {
  const sections = [...pages].map(([file, text]) => {
    const name = path.relative(tree, file).split(path.sep).join('/');
    return `=== ${name} ===\n\n${text}${text.endsWith('\n') ? '' : '\n'}`;
  });
  return [`${request}\n`, ...(ask ? [`${ask}\n`] : []), ...sections].join('\n');
}

/** Runs the AI in a new empty folder, giving it the message on its input. */
async function consult(command, message) {
  const folder = await mkdtemp(path.join(tmpdir(), 'canon-build-'));
  // Leave out what would tell the AI where it was started from.
  const env = { ...process.env, PWD: folder };
  delete env.OLDPWD;
  delete env.INIT_CWD;
  delete env.ASK;

  try {
    return await new Promise((resolve) => {
      const output = [];
      let failure = null;
      const child = spawn(command, { shell: true, cwd: folder, env, stdio: ['pipe', 'pipe', 'inherit'] });
      child.stdout.on('data', (chunk) => output.push(chunk));
      child.on('error', (error) => {
        failure = error.message;
      });
      // An AI may finish without reading everything; its exit code says whether it failed.
      child.stdin.on('error', () => {});
      child.stdin.end(message);
      child.on('close', (code, signal) => {
        if (!failure && signal) failure = `it was stopped by ${signal}`;
        if (!failure && code !== 0) failure = `it exited with ${code}`;
        resolve({ answer: Buffer.concat(output), failure });
      });
    });
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const [folder, file, page, ...also] = process.argv.slice(2);
  if (!folder || !file || !page) throw new Error(usage);

  const command = process.env.BUILDER?.trim();
  if (!command) {
    throw new Error(
      'Set BUILDER to a command that reads a message from its input and prints an answer.\n' +
        "For example: BUILDER='claude -p' node canon/build.mjs out index.html website",
    );
  }

  const message = compose(await gather(page, also), process.env.ASK);

  await mkdir(folder, { recursive: true });
  const messageFile = path.join(folder, 'message.md');
  const answerFile = path.join(folder, 'answer.md');
  await writeFile(messageFile, message);
  // An answer left from an earlier run must not pass for this one.
  await rm(answerFile, { force: true });

  const { answer, failure } = await consult(command, message);
  if (answer.length) await writeFile(answerFile, answer);
  const saved = answer.length ? ` Its answer is in ${answerFile}.` : '';
  if (failure) throw new Error(`The AI failed: ${failure}.${saved}`);

  const longest = markdown(answer.toString('utf8')).blocks.reduce(
    (best, block) => (block.length > best.length ? block : best),
    '',
  );
  if (!longest) throw new Error(`The answer has no code block.${saved}`);

  const target = path.join(folder, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, longest);
  console.log(`Wrote ${target}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
```