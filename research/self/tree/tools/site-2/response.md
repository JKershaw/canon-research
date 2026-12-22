`canon/site.mjs`:

```js
#!/usr/bin/env node
// Puts the text of every page of canon/tree into Canon's website.
//   node canon/site.mjs BUILT OUT
// BUILT is the website's HTML file. OUT is where the filled copy is written.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TREE = join(dirname(fileURLToPath(import.meta.url)), 'tree');
const OPEN = '<script type="application/json" id="pages">';
const CLOSE = '</script>';
const SLOT = `${OPEN}{}${CLOSE}`;

// Paths of all the pages, relative to the tree, with forward slashes.
function findPages(folder = '') {
  return readdirSync(join(TREE, folder), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(folder, entry.name);
    if (entry.isDirectory()) return findPages(path);
    return entry.name.endsWith('.md') ? [path] : [];
  });
}

// The targets of the Markdown links in a page. Text in code is not a link.
function linksIn(text) {
  const prose = text.replace(/(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\r?\n)[\s\S])*?(?<!`)\1(?!`)/g, 'code');
  const link = /\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"\n]*")?\s*\)/g;
  return [...prose.matchAll(link)].map(([, target]) => target.replace(/^<|>$/g, ''));
}

// Whether a link from a page is a relative link that leads to nothing.
function isBroken(page, target) {
  // Web addresses, other schemes and links within the same page are not files.
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(target)) return false;
  let file = target.replace(/[?#].*$/, '');
  try {
    file = decodeURIComponent(file);
  } catch {
    // Not percent-encoded after all, so take it as written.
  }
  // Joined as text first, so that the folder of the page is where it starts.
  return !existsSync(join(TREE, posix.dirname(page), file));
}

// Where the one empty slot begins in the website.
function findSlot(html) {
  const found = [];
  for (let at = html.indexOf(SLOT); at !== -1; at = html.indexOf(SLOT, at + 1)) found.push(at);
  if (found.length !== 1) {
    throw new Error(`Expected exactly one empty slot, ${SLOT}, but found ${found.length}.`);
  }
  return found[0];
}

function main(args) {
  if (args.length !== 2) throw new Error('Usage: node canon/site.mjs BUILT OUT');
  const [built, out] = args.map((arg) => resolve(arg));

  // Read as bytes, so that everything outside the slot stays exactly as it was.
  const html = readFileSync(built);
  const at = findSlot(html);

  const paths = findPages().sort();
  if (paths.length === 0) throw new Error(`There are no pages in ${TREE}.`);

  const pages = {};
  const broken = [];
  for (const path of paths) {
    const text = readFileSync(join(TREE, path), 'utf8');
    pages[path] = text;
    for (const target of linksIn(text)) {
      if (isBroken(path, target)) broken.push(`  ${path}: ${target}`);
    }
  }
  if (broken.length > 0) {
    throw new Error(`These links lead to files that do not exist:\n${broken.join('\n')}`);
  }

  // With every "<" escaped, no page can close the script element or open a comment.
  // The JSON means the same either way.
  const json = JSON.stringify(pages).replaceAll('<', '\\u003c');

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.concat([
    html.subarray(0, at),
    Buffer.from(`${OPEN}${json}${CLOSE}`),
    html.subarray(at + Buffer.byteLength(SLOT)),
  ]));

  console.log(`Put ${paths.length} ${paths.length === 1 ? 'page' : 'pages'} in.`);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
```

Choices I made where the pages left things open:

- **`BUILT` and `OUT`** are both HTML files, not folders. Missing parent folders for `OUT` are created.
- **Pages** are the `.md` files under the `tree` folder next to the script, so it works from any current directory.
- **Links** written inside code are ignored. A `#section` or `?query` on a link is dropped before checking the file, and headings aren't checked. A link to a folder that exists is accepted.
- **Errors** list every broken link at once, with the page each one is on.

I haven't run it, as I have no way to run code here.