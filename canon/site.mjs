// Put Canon's own pages into a built website. Usage: node canon/site.mjs BUILT.html OUT.html
import fs from 'node:fs'; import path from 'node:path';
const [built, out] = process.argv.slice(2), tree = path.join(import.meta.dirname, 'tree'), slot = '<script type="application/json" id="pages">{}</script>';
const pages = Object.fromEntries(fs.readdirSync(tree, { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => f.split(path.sep).join('/')).sort().map((f) => [f, fs.readFileSync(path.join(tree, f), 'utf8')]));
const html = fs.readFileSync(built, 'utf8'), parts = html.split(slot); if (parts.length !== 2) throw Error(`expected one empty pages slot, found ${parts.length - 1}`);
for (const [f, text] of Object.entries(pages)) for (const [, l] of text.matchAll(/\]\(([^)#]+)\)/g)) if (!/^https?:/.test(l) && !fs.existsSync(path.join(tree, path.dirname(f), l))) throw Error(`${f} links to ${l}, which is missing`);
fs.writeFileSync(out, parts.join(slot.replace('{}', () => JSON.stringify(pages).replaceAll('<', '\\u003c')))); console.log(Object.keys(pages).length, 'pages');
