```js
// Site: puts the text of every page of canon/tree into Canon's website.
//
//   node canon/site.mjs BUILT OUT

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TREE = join(dirname(fileURLToPath(import.meta.url)), 'tree');
const SLOT_OPEN = '<script type="application/json" id="pages">';
const SLOT_CLOSE = '</script>';
const EMPTY_SLOT = `${SLOT_OPEN}{}${SLOT_CLOSE}`;

// Every page as [path, text], in alphabetical order of path.
function readPages() {
  return readdirSync(TREE, { recursive: true })
    .filter((file) => file.endsWith('.md') && statSync(join(TREE, file)).isFile())
    .map((file) => [file.split(sep).join('/'), readFileSync(join(TREE, file), 'utf8')])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

// The target of every Markdown link in a page, ignoring anything in inline code.
function linkTargets(text) {
  const targets = [];
  // Inline code cannot run from one block into the next, so take blocks one at a
  // time. That way a stray backtick cannot hide the links further down the page.
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n(?=[ \t]*(?:\n|[-*+] |#|\|))/);
  for (const block of blocks) {
    const prose = block.replace(/(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, 'code');
    const links = prose.matchAll(
      /\]\(\s*(<[^<>\n]*>|(?:[^\s()]|\([^\s()]*\))+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g,
    );
    for (const [, target] of links) targets.push(target.replace(/^<(.*)>$/, '$1'));
  }
  return targets;
}

// Whether a link is fine: either it is not relative, or what it points to exists.
function linkWorks(page, target) {
  // Web addresses, mailto: and the like, and addresses starting with a slash.
  if (/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(target)) return true;

  let path = target.replace(/[?#].*$/s, '');
  if (path === '') return true; // a place on the same page
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not valid percent-encoding, so take it as it is written.
  }
  return existsSync(join(TREE, dirname(page), path));
}

// Where each empty slot starts. Works on bytes, so the rest of the website is
// carried over exactly as it was.
function findSlots(html) {
  const found = [];
  let at = html.indexOf(EMPTY_SLOT);
  while (at !== -1) {
    found.push(at);
    at = html.indexOf(EMPTY_SLOT, at + EMPTY_SLOT.length);
  }
  return found;
}

function main(args) {
  if (args.length !== 2) throw new Error('Usage: node canon/site.mjs BUILT OUT');
  const [built, out] = args;

  const html = readFileSync(built);
  const pages = readPages();
  const problems = [];

  const slots = findSlots(html);
  if (slots.length !== 1) {
    problems.push(`${built} should have exactly one empty slot for the pages, but it has ${slots.length}.`);
  }
  for (const [page, text] of pages) {
    for (const target of new Set(linkTargets(text))) {
      if (!linkWorks(page, target)) {
        problems.push(`${page} links to ${target}, which does not exist.`);
      }
    }
  }
  if (problems.length > 0) throw new Error(problems.join('\n'));

  // With every "<" escaped, no page can close the script element or open a
  // comment inside it. JSON.parse turns the escapes back into "<".
  const json = JSON.stringify(Object.fromEntries(pages)).replaceAll('<', '\\u003c');

  const result = Buffer.concat([
    html.subarray(0, slots[0]),
    Buffer.from(SLOT_OPEN + json + SLOT_CLOSE),
    html.subarray(slots[0] + EMPTY_SLOT.length),
  ]);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, result);

  console.log(`Put ${pages.length} ${pages.length === 1 ? 'page' : 'pages'} into ${out}.`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
```