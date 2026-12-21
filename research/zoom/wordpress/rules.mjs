// One rule per behaviour that some round 1 build missed on form a. Written from form a only.
// Usage: node rules.mjs round-1|named-1   prints that page plus the rules it needs
import fs from 'node:fs'; import path from 'node:path';
const R = [
 [['empty-item'], 'Refuse to save an item that has no title, content or excerpt.'],
 [['restore-status'], 'A restored item comes back as a draft, whatever it was before.'],
 [['slug-untitled'], 'When nothing usable is left of a title, the slug is the item’s ID.'],
 [['slug-reserved'], 'The words the site uses in its own addresses count as slugs already taken: `feed`, `rss`, `rss2`, `rdf`, `atom` and `embed`.'],
 [['slug-of-draft'], 'A draft or pending item has an empty slug until it is published, unless one was given.'],
 [['slug-trashed'], 'An item in the trash has `__trashed` added to its slug. Restoring it removes that.'],
 [['own-parent', 'parent-loop'], 'An update that would make an item its own ancestor is saved with no parent instead.'],
 [['search-exclude'], 'A search word that starts with `-` leaves out items containing the rest of it.'],
 [['search-order'], 'Search results put items that match in the title first, then follow the usual order.'],
 [['author-others-publish'], 'The answer for `publish` depends only on the role. It does not matter who wrote the item.'],
 [['content-markup'], 'When an author or contributor saves an item, scripts are removed from it, contents and all. Editors and administrators may save any markup.'],
 [['comment-markup'], 'Comments may use the tags `a`, `abbr`, `b`, `blockquote`, `cite`, `code`, `del`, `em`, `i`, `q`, `s`, `strike` and `strong`. Other tags are removed and the text inside them stays, except that scripts go, contents and all.'],
 [['comment-anonymous'], 'A visitor must give a name and a valid email to comment.'],
 [['comment-flood'], 'Refuse a comment from a visitor who commented less than 15 seconds ago.'],
 [['comment-page'], 'Pages do not take comments from anyone.'],
 [['comments-follow-trash'], 'Trashing an item trashes its comments, and restoring it puts them back as they were.'],
 [['history-first', 'history-edits', 'history-unchanged'], 'History gains an entry when an update changes the title, content or excerpt, and the entry holds the item as it is after that update. Creating an item adds nothing.'],
 [['summary-length'], 'Without an excerpt, the summary is the first 55 words of the content, followed by ` […]` if there were more.'],
 [['summary-protected'], 'The summary of an item with a password is `There is no excerpt because this is a protected post.`'],
];
const from = process.argv[2], r = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, from + '.json'))), missed = new Set(r.rows.filter((x) => x.form === 'a' && x.right < r.builds).map((x) => x.id));
const all = new Set(R.flatMap((x) => x[0])); for (const m of missed) if (!all.has(m)) throw Error('no rule for ' + m);
const page = fs.readFileSync(path.join(import.meta.dirname, from + '.md'), 'utf8'), pick = R.filter(([ids]) => ids.some((i) => missed.has(i))).map(([, t]) => '- ' + t);
process.stdout.write(page.replace('## Interface\n', '## Rules\n\n' + pick.join('\n') + '\n\n## Interface\n')); console.error(from, missed.size, 'behaviours missed,', pick.length, 'rules,', pick.join(' ').split(/\s+/).length, 'words');
