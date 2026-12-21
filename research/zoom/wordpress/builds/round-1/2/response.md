This is an in-memory implementation that follows WordPress-style conventions where the definition is open. I have not run it.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const ITEM_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG_LENGTH = 200;
const LINKS_BEFORE_HOLD = 2;
const PROTECTED_SUMMARY = 'There is no summary because this item is protected.';

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
};

const LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ı: 'i' };

const BLOCK_TAGS =
  /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const ANY_TAG = /<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(ENTITIES, key) ? ENTITIES[key] : whole;
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function plainText(html) {
  const stripped = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(BLOCK_TAGS, ' ')
    .replace(ANY_TAG, '');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

// Lower case without Latin accents, for comparing and for slugs.
function fold(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
}

function clip(text, length) {
  // Avoid leaving half of a surrogate pair, or a dangling hyphen.
  return text.slice(0, length).replace(/[\ud800-\udbff]$/, '').replace(/-+$/, '');
}

function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/[ßæœøđðþłı]/g, (letter) => LETTERS[letter])
    .replace(/[\s./\u2010-\u2015]+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-/, '');
  return clip(slug, MAX_SLUG_LENGTH);
}

function firstFree(base, taken) {
  let slug = base;
  for (let n = 2; taken.has(slug); n++) {
    const suffix = `-${n}`;
    slug = clip(base, MAX_SLUG_LENGTH - suffix.length) + suffix;
  }
  return slug;
}

const cleanTagName = (name) => name.normalize('NFC').replace(/\s+/g, ' ').trim();
const isUnpublished = (status) => status === 'draft' || status === 'pending';
const isStaff = (user) => user?.role === 'administrator' || user?.role === 'editor';
const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // lower-case name -> { name, slug }
  let lastId = 0;

  // ---- Lookups ----------------------------------------------------------

  // Scheduled items go live lazily, the first time they are seen after their date.
  function settle(item) {
    if (item.status === 'scheduled' && item.date <= now()) item.status = 'published';
    return item;
  }

  function find(id) {
    const item = items.get(id);
    return item ? settle(item) : null;
  }

  function publishedArticles() {
    return [...items.values()].filter(
      (item) => item.type === 'article' && settle(item).status === 'published',
    );
  }

  function findTag(name) {
    if (typeof name !== 'string') return null;
    const key = cleanTagName(name).toLowerCase();
    if (tags.has(key)) return { key, ...tags.get(key) };
    for (const [otherKey, tag] of tags) {
      if (tag.slug === key) return { key: otherKey, ...tag };
    }
    return null;
  }

  // Comments on a trashed item are in the trash with it, and come back with it.
  function commentStatus(comment) {
    return items.get(comment.item).status === 'trashed' ? 'trashed' : comment.status;
  }

  // ---- What callers see -------------------------------------------------

  function viewItem(item) {
    let count = 0;
    for (const comment of comments.values()) {
      if (comment.item === item.id && commentStatus(comment) === 'approved') count++;
    }
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      content: item.content,
      slug: item.slug,
      status: item.status,
      date: item.date,
      author: item.author,
      parent: item.parent,
      tags: item.tags.map((key) => tags.get(key).name),
      comments: count,
    };
  }

  function viewComment(comment) {
    return {
      id: comment.id,
      item: comment.item,
      text: comment.text,
      status: commentStatus(comment),
      parent: comment.parent,
    };
  }

  // ---- Slugs ------------------------------------------------------------

  // Articles share one set of slugs; pages only need to differ from their siblings.
  // Trashed items give theirs up.
  function slugRivals(item) {
    return [...items.values()].filter(
      (other) =>
        other !== item &&
        other.status !== 'trashed' &&
        other.type === item.type &&
        (item.type === 'article' || other.parent === item.parent),
    );
  }

  // Until an item is first published, a slug made from its title is provisional:
  // it follows the title and yields to any item that needs it for real.
  function refreshSlug(item) {
    const base = item.slugFixed ? item.slug : slugify(item.title) || String(item.id);
    const rivals = slugRivals(item);
    const blocking = item.slugFixed ? rivals.filter((other) => other.slugFixed) : rivals;
    item.slug = firstFree(base, new Set(blocking.map((other) => other.slug)));
    if (item.slugFixed) {
      for (const other of rivals) {
        if (!other.slugFixed && other.slug === item.slug) refreshSlug(other);
      }
    }
  }

  // ---- Shared changes ---------------------------------------------------

  function internTags(names) {
    const keys = new Set();
    for (const raw of names) {
      const name = cleanTagName(raw);
      if (!name) continue;
      const key = name.toLowerCase();
      if (!tags.has(key)) {
        const taken = new Set([...tags.values()].map((tag) => tag.slug));
        tags.set(key, { name, slug: firstFree(slugify(name) || 'tag', taken) });
      }
      keys.add(key);
    }
    return [...keys];
  }

  function moveToTrash(item) {
    item.statusBeforeTrash = item.status;
    item.status = 'trashed';
  }

  // Hand a page's children to its own parent.
  function releaseChildren(item, newParent) {
    for (const child of items.values()) {
      if (child.parent !== item.id) continue;
      child.parent = newParent;
      if (child.status !== 'trashed') refreshSlug(child);
    }
  }

  function isValidParent(parentId, item) {
    const parent = find(parentId);
    if (!parent || parent.type !== 'page' || parent.status === 'trashed') return false;
    for (let page = parent; page; page = items.get(page.parent)) {
      if (page === item) return false;
    }
    return true;
  }

  // ---- Users ------------------------------------------------------------

  function addUser(input) {
    const role = input?.role;
    if (!ROLES.has(role)) return null;
    const user = { id: ++lastId, role };
    users.set(user.id, user);
    return { ...user };
  }

  function removeUser(id, options) {
    const giveTo = options?.giveTo ?? null;
    if (!users.has(id)) return null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
    for (const item of items.values()) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (settle(item).status !== 'trashed') moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  function can(userId, action, itemId) {
    const item = find(itemId);
    if (!item) return false;
    const user = users.get(userId);
    const own = user !== undefined && item.author === user.id;
    const status = item.status === 'trashed' ? item.statusBeforeTrash : item.status;

    const mayEdit =
      isStaff(user) ||
      (own &&
        item.type === 'article' &&
        (user.role === 'author' || (user.role === 'contributor' && isUnpublished(status))));

    switch (action) {
      case 'read':
        return own || mayEdit || (item.status === 'published' && !item.password);
      case 'edit':
      case 'delete':
        return mayEdit;
      case 'publish':
        return mayEdit && user.role !== 'contributor';
      default:
        return false;
    }
  }

  // ---- Items ------------------------------------------------------------

  function save(input) {
    const fields = input ?? {};
    const time = now();
    const updating = fields.id !== undefined && fields.id !== null;
    const old = updating ? find(fields.id) : null;
    if (updating && (!old || old.status === 'trashed')) return null;

    // Check everything first, so that a refused save changes nothing.
    const type = fields.type ?? old?.type ?? 'article';
    if (!TYPES.has(type)) return null;

    let status = fields.status ?? old?.status ?? 'draft';
    if (!ITEM_STATUSES.has(status)) return null;
    const toTrash = status === 'trashed';
    if (toTrash) status = old?.status ?? 'draft';

    const text = {};
    for (const key of ['title', 'content', 'excerpt', 'password']) {
      const value = fields[key] === undefined ? (old?.[key] ?? '') : (fields[key] ?? '');
      if (typeof value !== 'string') return null;
      text[key] = value;
    }

    const author = fields.author ?? old?.author;
    if (!(old && author === old.author) && !users.has(author)) return null;

    let parent = fields.parent === undefined ? (old?.parent ?? null) : fields.parent;
    if (type === 'article') {
      if (fields.parent !== undefined && fields.parent !== null) return null;
      parent = null;
    } else if (parent !== null && parent !== old?.parent && !isValidParent(parent, old)) {
      return null;
    }

    const newTags = fields.tags;
    if (newTags !== undefined) {
      if (!Array.isArray(newTags)) return null;
      for (const name of newTags) if (typeof name !== 'string') return null;
    }

    const sticky = fields.sticky === undefined ? (old?.sticky ?? false) : Boolean(fields.sticky);

    // An unpublished item with no chosen date is dated when it is published.
    let date = old?.date ?? time;
    let dateFixed = old?.dateFixed ?? false;
    if (fields.date === null) {
      dateFixed = false;
    } else if (fields.date !== undefined && fields.date !== old?.date) {
      if (!Number.isFinite(fields.date)) return null;
      date = fields.date;
      dateFixed = true;
    }
    if (!dateFixed) date = time;
    if (!isUnpublished(status)) dateFixed = true;
    if (status === 'published' || status === 'scheduled') {
      status = date > time ? 'scheduled' : 'published';
    }

    let slug = old?.slug ?? '';
    let slugFixed = old?.slugFixed ?? false;
    if (fields.slug !== undefined && fields.slug !== old?.slug) {
      if (fields.slug !== null && typeof fields.slug !== 'string') return null;
      slug = slugify(fields.slug ?? '');
      slugFixed = slug !== '';
    }

    // Nothing below can refuse.
    const item = old ?? { id: ++lastId, tags: [], revisions: [], statusBeforeTrash: null };
    if (old && old.type === 'page' && type === 'article') releaseChildren(old, old.parent);
    Object.assign(item, text, {
      type, status, author, parent, sticky, date, dateFixed, slug, slugFixed,
    });
    if (newTags !== undefined) item.tags = internTags(newTags);
    items.set(item.id, item);

    if (!isUnpublished(status) && !item.slugFixed) {
      // Going live: settle on a slug made from the title.
      item.slug = slugify(item.title) || String(item.id);
      item.slugFixed = true;
    }
    refreshSlug(item);

    const last = item.revisions.at(-1);
    if (!last || last.title !== item.title || last.content !== item.content) {
      item.revisions.push({ title: item.title, content: item.content });
    }

    if (toTrash) moveToTrash(item);
    return viewItem(item);
  }

  function get(id) {
    const item = find(id);
    return item && viewItem(item);
  }

  function trash(id) {
    const item = find(id);
    if (!item || item.status === 'trashed') return null;
    moveToTrash(item);
    return viewItem(item);
  }

  // Restored items come back as drafts, so nothing goes public by surprise.
  function restore(id) {
    const item = find(id);
    if (!item || item.status !== 'trashed') return null;
    item.status = 'draft';
    item.statusBeforeTrash = null;
    refreshSlug(item);
    return viewItem(item);
  }

  function erase(id) {
    const item = find(id);
    if (!item) return null;
    const view = viewItem(item);
    items.delete(id);
    for (const comment of [...comments.values()]) {
      if (comment.item === id) comments.delete(comment.id);
    }
    releaseChildren(item, item.parent);
    return view;
  }

  function history(id) {
    const item = find(id);
    return item && item.revisions.map((revision) => ({ ...revision }));
  }

  function summary(id) {
    const item = find(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    const excerpt = plainText(item.excerpt);
    if (excerpt) return excerpt;
    const teaser = item.content.split(/<!--\s*more\b[\s\S]*?-->/i)[0];
    const words = plainText(teaser).split(' ');
    if (words.length <= SUMMARY_WORDS) return words.join(' ');
    return `${words.slice(0, SUMMARY_WORDS).join(' ')} […]`;
  }

  // ---- Lists and tags ---------------------------------------------------

  // Every word must appear; "quoted phrases" stay together and -word excludes.
  // Matches in the title come first, then the newest.
  function searchArticles(articles, query) {
    const wanted = [];
    const unwanted = [];
    for (const [, minus, phrase, word] of query.matchAll(/(-?)(?:"([^"]+)"|(\S+))/g)) {
      const term = fold(phrase ?? word).replace(/\s+/g, ' ').trim();
      if (term) (minus ? unwanted : wanted).push(term);
    }
    const inTitle = [];
    const elsewhere = [];
    for (const item of articles) {
      if (item.password) continue; // a match would give away hidden text
      const title = fold(plainText(item.title));
      const all = [title, fold(plainText(item.excerpt)), fold(plainText(item.content))].join('\n');
      if (!wanted.every((term) => all.includes(term))) continue;
      if (unwanted.some((term) => all.includes(term))) continue;
      (wanted.every((term) => title.includes(term)) ? inTitle : elsewhere).push(item);
    }
    return [...inTitle, ...elsewhere];
  }

  function list(options) {
    const { search, tag: tagName, page } = options ?? {};
    const query = typeof search === 'string' ? search.trim() : '';
    const filteringByTag = tagName !== undefined && tagName !== null && tagName !== '';

    let found = publishedArticles().sort(newestFirst);
    if (filteringByTag) {
      const wanted = findTag(tagName);
      found = wanted ? found.filter((item) => item.tags.includes(wanted.key)) : [];
    }
    if (query) found = searchArticles(found, query);

    // Sticky articles lead the main list only, not searches or tag lists.
    if (!query && !filteringByTag) {
      found = [...found.filter((item) => item.sticky), ...found.filter((item) => !item.sticky)];
    }

    const number = Number.isInteger(page) && page > 0 ? page : 1;
    return found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE).map((item) => item.id);
  }

  // The count matches what a visitor finds by following the tag.
  function tag(name) {
    const found = findTag(name);
    if (!found) return null;
    const count = publishedArticles().filter((item) => item.tags.includes(found.key)).length;
    return { name: found.name, slug: found.slug, count };
  }

  // ---- Comments ---------------------------------------------------------

  function comment(input) {
    const fields = input ?? {};
    const item = find(fields.item);
    const userId = fields.user ?? null;
    const user = userId === null ? null : users.get(userId);
    if (!item || user === undefined) return null;
    if (item.status !== 'published' && item.status !== 'private') return null;
    if (!can(userId, 'read', item.id)) return null;

    const text = typeof fields.text === 'string' ? fields.text.trim() : '';
    if (!text) return null;

    const trusted = user !== null && (isStaff(user) || user.id === item.author);

    const parentId = fields.parent ?? null;
    if (parentId !== null) {
      const parent = comments.get(parentId);
      if (!parent || parent.item !== item.id) return null;
      if (parent.status !== 'approved' && !(trusted && parent.status === 'held')) return null;
    }

    const name = !user && typeof fields.name === 'string' ? fields.name.trim() : '';
    const email = !user && typeof fields.email === 'string' ? fields.email.trim().toLowerCase() : '';

    // Visitors who leave no details cannot be recognised as the same person.
    const samePerson = (other) =>
      user
        ? other.user === user.id
        : other.user === null &&
          (name !== '' || email !== '') &&
          other.name === name &&
          other.email === email;

    const earlier = [...comments.values()].filter(samePerson);
    const duplicate = earlier.some(
      (other) =>
        other.item === item.id &&
        other.parent === parentId &&
        other.text === text &&
        other.status !== 'trashed',
    );
    if (duplicate) return null;

    // Newcomers wait for a moderator, as does anything full of links.
    const links = text.match(/https?:\/\//gi)?.length ?? 0;
    const known =
      (user !== null || email !== '') && earlier.some((other) => other.status === 'approved');
    const approved = trusted || (known && links < LINKS_BEFORE_HOLD);

    const created = {
      id: ++lastId,
      item: item.id,
      user: userId,
      name,
      email,
      text,
      parent: parentId,
      status: approved ? 'approved' : 'held',
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  function moderate(commentId, status) {
    const found = comments.get(commentId);
    if (!found || !COMMENT_STATUSES.has(status)) return null;
    if (items.get(found.item).status === 'trashed') return null;
    found.status = status;
    return viewComment(found);
  }

  function getComment(id) {
    const found = comments.get(id);
    return found ? viewComment(found) : null;
  }

  return {
    addUser,
    removeUser,
    save,
    get,
    trash,
    restore,
    erase,
    list,
    can,
    comment,
    moderate,
    getComment,
    tag,
    history,
    summary,
  };
}
```

These are the choices most likely to affect you:

- **Permissions:**
  - Administrators and editors can do everything.
  - Authors manage their own articles, but not pages.
  - Contributors can edit or delete their own articles only before publication, and can never publish.
- **Dates:** Publishing with a future date schedules the item, and it goes live once that time arrives. A draft with no chosen date is dated when it is published.
- **Slugs:**
  - A slug follows the title until first publication, then stays fixed unless you change it.
  - Clashes get `-2`, `-3` and so on. Pages only need to differ from their siblings.
- **Trash:**
  - Restored items come back as drafts, so nothing goes public by accident.
  - Comments leave and return with their item.
  - A trashed item can't be saved until it is restored.
- **Removing a user:** Without `giveTo`, their items go to the trash.
- **Passwords:**
  - Protected articles still appear in lists, but searches skip them and their summary hides the content.
  - `can(…, "read", …)` is false for anyone who isn't the item's author, an editor or an administrator. The interface has no way to submit a password, so your caller must handle unlocking.
- **Lists:** There are ten articles per page, newest first. Sticky articles lead the main list only, and searches put title matches first.
- **Comments:**
  - A first-time commenter is held until one of their comments has been approved. Comments with two or more links are also held, but staff and the item's author skip both checks.
  - Repeats from the same identifiable person are refused.

Titles, content, summaries and comment text are not sanitised for HTML, so escape or sanitise them when you render.