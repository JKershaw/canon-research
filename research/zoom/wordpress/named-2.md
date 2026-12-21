# Publishing site

Let a group of people with different levels of trust write, publish and organise articles and pages, and let visitors read them and comment.

Wherever this document leaves something open, do what a default installation of WordPress does.

## Rules

- Refuse to save an item that has no title, content or excerpt.
- The answer for `publish` depends only on the role. It does not matter who wrote the item.
- When an author or contributor saves an item, scripts are removed from it, contents and all. Editors and administrators may save any markup.
- Comments may use the tags `a`, `abbr`, `b`, `blockquote`, `cite`, `code`, `del`, `em`, `i`, `q`, `s`, `strike` and `strong`. Other tags are removed and the text inside them stays, except that scripts go, contents and all.
- History gains an entry when an update changes the title, content or excerpt, and the entry holds the item as it is after that update. Creating an item adds nothing.

## Interface

`export function createSite({ now })` returns an empty site held in memory. `now()` gives the current time in milliseconds. Every method is synchronous and never throws. A method that refuses, or finds nothing, returns `null`.

- `addUser({ role })` returns `{ id, role }`. `role` is `"administrator"`, `"editor"`, `"author"`, `"contributor"` or `"subscriber"`.
- `removeUser(id, { giveTo })` returns `{ id }`. `giveTo` is an optional user ID.
- `save({ id, type, title, content, excerpt, slug, status, date, author, parent, tags, sticky, password })` creates an item, or updates the one with the given `id`, and returns the item. Every field is optional except that a new item always has an `author`. An update leaves absent fields alone. `type` is `"article"` or `"page"`. `date` is in milliseconds. `tags` is an array of names. The caller has already checked permission to save.
- `get(id)` returns an item.
- `trash(id)`, `restore(id)` and `erase(id)` return the item. `erase` removes it for good and returns it as it was.
- `list({ search, tag, page })` returns an array of item IDs, as a visitor sees them on the site’s list of articles.
- `can(user, action, item)` returns a boolean. `user` is an ID or `null` for a visitor, `item` is an ID, and `action` is `"read"`, `"edit"`, `"publish"` or `"delete"`.
- `comment({ item, user, name, email, text, parent })` returns a comment. A visitor has no `user` and may give a `name` and `email`.
- `moderate(commentId, status)` and `getComment(id)` return the comment.
- `tag(name)` returns `{ name, slug, count }`.
- `history(id)` returns an array with `{ title, content }` for each saved revision of an item, oldest first.
- `summary(id)` returns the text shown for an item in a list, as plain text.

An item is `{ id, type, title, content, slug, status, date, author, parent, tags, comments }`. `status` is `"draft"`, `"pending"`, `"scheduled"`, `"published"`, `"private"` or `"trashed"`. `parent` is an ID or `null`. `tags` is an array of names. `comments` is the number shown beside the item.

A comment is `{ id, item, text, status, parent }`. `status` is `"approved"`, `"held"`, `"spam"` or `"trashed"`.
