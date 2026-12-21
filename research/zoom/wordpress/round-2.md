# Publishing site

Let a group of people with different levels of trust write, publish and organise articles and pages, and let visitors read them and comment.

## Rules

- Refuse to save an item that has no title, content or excerpt.
- A restored item comes back as a draft, whatever it was before.
- When nothing usable is left of a title, the slug is the item’s ID.
- The words the site uses in its own addresses count as slugs already taken: `feed`, `rss`, `rss2`, `rdf`, `atom` and `embed`.
- A draft or pending item has an empty slug until it is published, unless one was given.
- An item in the trash has `__trashed` added to its slug. Restoring it removes that.
- An update that would make an item its own ancestor is saved with no parent instead.
- A search word that starts with `-` leaves out items containing the rest of it.
- Search results put items that match in the title first, then follow the usual order.
- The answer for `publish` depends only on the role. It does not matter who wrote the item.
- When an author or contributor saves an item, scripts are removed from it, contents and all. Editors and administrators may save any markup.
- Comments may use the tags `a`, `abbr`, `b`, `blockquote`, `cite`, `code`, `del`, `em`, `i`, `q`, `s`, `strike` and `strong`. Other tags are removed and the text inside them stays, except that scripts go, contents and all.
- A visitor must give a name and a valid email to comment.
- Refuse a comment from a visitor who commented less than 15 seconds ago.
- Pages do not take comments from anyone.
- Trashing an item trashes its comments, and restoring it puts them back as they were.
- History gains an entry when an update changes the title, content or excerpt, and the entry holds the item as it is after that update. Creating an item adds nothing.
- Without an excerpt, the summary is the first 55 words of the content, followed by ` […]` if there were more.
- The summary of an item with a password is `There is no excerpt because this is a protected post.`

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
