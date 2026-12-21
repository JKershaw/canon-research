```js
// Publishing site: an in-memory store of users, articles, pages, tags and comments.

const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const ITEM_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const TEXT_FIELDS = ['title', 'content', 'excerpt', 'slug', 'password'];

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG_LENGTH = 200;
const LINKS_TO_HOLD = 2;
const PROTECTED_SUMMARY = 'There is no summary because this item is password protected.';

/* ---------- text helpers ---------- */

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·',
  copy: '©', reg: '®', trade: '™', deg: '°', times: '×', euro: '€', pound: '£',
};

// Removing these joins the surrounding text; removing any other tag leaves a space.
const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins',
  'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u',
  'var', 'wbr',
]);

const SPECIAL_LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(ENTITIES, key) ? ENTITIES[key] : whole;
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

function plainText(html) {
  const stripped = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/?([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (_, tag) =>
      INLINE_TAGS.has(tag.toLowerCase()) ? '' : ' ')
    .replace(/<[!?][^>]*>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

// Lower case, without accents on Latin letters, for comparing text and building slugs.
function fold(text) {
  return text
    .normalize('NFKD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (letter) => SPECIAL_LETTERS[letter]);
}

function cutSlug(slug, length) {
  let out = '';
  for (const char of slug) {
    if (out.length + char.length > length) break;
    out += char;
  }
  return out.replace(/-+$/, '');
}

function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/['’‘]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}_]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return cutSlug(slug, MAX_SLUG_LENGTH);
}

function firstFree(base, isTaken) {
  if (!isTaken(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = cutSlug(base, MAX_SLUG_LENGTH - suffix.length) + suffix;
    if (!isTaken(candidate)) return candidate;
  }
}

// Words must all match; "quoted phrases" stay together; a leading minus excludes.
function parseSearch(search) {
  const terms = [];
  for (const [, minus, phrase, word] of fold(search).matchAll(/(-?)(?:"([^"]*)"|([^\s"]+))/g)) {
    const text = (phrase ?? word).replace(/\s+/g, ' ').trim();
    if (text) terms.push({ text, exclude: minus === '-' });
  }
  return terms;
}

const asObject = (value) => (value !== null && typeof value === 'object' ? value : {});
const asText = (value) => (typeof value === 'string' ? value.trim() : '');

/* ---------- the site ---------- */

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // folded name -> { name, slug }
  let lastId = 0;
  const nextId = () => ++lastId;

  // Scheduled items go live once their time comes; each method calls this first.
  function publishDue() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
    return time;
  }

  /* ----- views handed to callers ----- */

  // The comments of a trashed item are in the trash with it, and come back with it.
  function commentStatus(comment) {
    return items.get(comment.item).status === 'trashed' ? 'trashed' : comment.status;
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

  /* ----- permissions ----- */

  const isEditor = (user) => user?.role === 'administrator' || user?.role === 'editor';

  function canManage(user, item, action) {
    if (!user) return false;
    if (isEditor(user)) return true;
    if (item.type !== 'article' || item.author !== user.id) return false;
    if (user.role === 'author') return true;
    if (user.role !== 'contributor' || action === 'publish') return false;
    // Contributors lose control of their work once somebody has approved it.
    const status = item.status === 'trashed' ? item.statusBeforeTrash : item.status;
    return status === 'draft' || status === 'pending';
  }

  function canRead(user, item) {
    if (item.status === 'published' && !item.password) return true;
    if (!user) return false;
    return item.author === user.id || canManage(user, item, 'edit');
  }

  /* ----- slugs, tags and the page tree ----- */

  // Articles share one set of slugs; pages only need to differ from their siblings.
  function uniqueSlug(base, item) {
    return firstFree(base, (slug) => {
      for (const other of items.values()) {
        if (other.id !== item.id && other.status !== 'trashed' && other.slug === slug &&
            other.type === item.type && other.parent === item.parent) return true;
      }
      return false;
    });
  }

  const cleanTagName = (name) => name.replace(/\s+/g, ' ').trim();

  function findTagKey(name) {
    if (typeof name !== 'string') return null;
    const key = fold(cleanTagName(name));
    if (tags.has(key)) return key;
    for (const [otherKey, tag] of tags) {
      if (tag.slug === key) return otherKey;
    }
    return null;
  }

  function useTags(names) {
    const keys = new Set();
    for (const raw of names) {
      const name = cleanTagName(raw);
      if (!name) continue;
      const key = fold(name);
      if (!tags.has(key)) {
        const taken = new Set([...tags.values()].map((tag) => tag.slug));
        tags.set(key, { name, slug: firstFree(slugify(name) || 'tag', (slug) => taken.has(slug)) });
      }
      keys.add(key);
    }
    return [...keys];
  }

  function moveChildren(fromId, toId) {
    for (const child of items.values()) {
      if (child.parent !== fromId) continue;
      child.parent = toId;
      if (child.status !== 'trashed') child.slug = uniqueSlug(child.slug, child);
    }
  }

  function isValidParent(parentId, itemId, currentParent) {
    const parent = items.get(parentId);
    if (!parent || parent.type !== 'page') return false;
    if (parent.status === 'trashed' && parentId !== currentParent) return false;
    for (let page = parent; page; page = items.get(page.parent)) {
      if (page.id === itemId) return false;
    }
    return true;
  }

  function moveToTrash(item) {
    item.statusBeforeTrash = item.status;
    item.status = 'trashed';
  }

  /* ----- public methods ----- */

  function addUser(input) {
    const { role } = asObject(input);
    if (!ROLES.has(role)) return null;
    const user = { id: nextId(), role };
    users.set(user.id, user);
    return { ...user };
  }

  // Without someone to give them to, the user's items go to the trash, not away for good.
  function removeUser(id, options) {
    publishDue();
    const giveTo = asObject(options).giveTo ?? null;
    if (!users.has(id)) return null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
    for (const item of items.values()) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (item.status !== 'trashed') moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  function save(input) {
    const time = publishDue();
    const fields = asObject(input);
    const isNew = fields.id === undefined || fields.id === null;
    const old = isNew ? null : items.get(fields.id);
    if (!isNew && (!old || old.status === 'trashed')) return null;

    // Check everything before changing anything.
    const text = {};
    for (const name of TEXT_FIELDS) {
      if (fields[name] === undefined) continue;
      if (fields[name] !== null && typeof fields[name] !== 'string') return null;
      text[name] = fields[name] ?? '';
    }
    const type = fields.type ?? old?.type ?? 'article';
    const wanted = fields.status ?? old?.status ?? 'draft';
    const author = fields.author ?? old?.author;
    if (!TYPES.has(type) || !ITEM_STATUSES.has(wanted)) return null;
    if (!users.has(author) && !(old && author === old.author)) return null;
    if (fields.date !== undefined && fields.date !== null && !Number.isFinite(fields.date)) return null;
    if (fields.tags !== undefined && fields.tags !== null &&
        !(Array.isArray(fields.tags) && fields.tags.every((name) => typeof name === 'string'))) {
      return null;
    }
    let parent = null;
    if (type === 'page') {
      parent = fields.parent === undefined ? old?.parent ?? null : fields.parent;
      if (parent !== null && !isValidParent(parent, old?.id, old?.parent)) return null;
    }

    const item = old ?? {
      id: nextId(), type, title: '', content: '', excerpt: '', slug: '', password: '',
      status: 'draft', statusBeforeTrash: null, date: time, dateChosen: false,
      author, parent, tags: [], sticky: false, slugFollowsTitle: true, revisions: [],
    };
    const before = { title: item.title, content: item.content, type: item.type, parent: item.parent };

    for (const name of ['title', 'content', 'excerpt', 'password']) {
      if (text[name] !== undefined) item[name] = text[name];
    }
    item.type = type;
    item.author = author;
    item.parent = parent;
    if (fields.sticky !== undefined) item.sticky = Boolean(fields.sticky);
    if (fields.tags !== undefined) item.tags = useTags(fields.tags ?? []);
    if (before.type === 'page' && type === 'article') moveChildren(item.id, before.parent);

    // An unpublished item has no fixed date unless one was chosen: it is dated when it goes out.
    if (fields.date !== undefined) {
      item.dateChosen = fields.date !== null;
      if (item.dateChosen) item.date = fields.date;
    }
    if (!item.dateChosen) item.date = time;

    // The date decides between "published" and "scheduled".
    let status = wanted === 'trashed' ? item.status : wanted;
    if (status === 'published' || status === 'scheduled') {
      status = item.date > time ? 'scheduled' : 'published';
    }
    item.status = status;

    // The slug follows the title until it is chosen or the item goes out; then links must last.
    if (text.slug !== undefined) {
      const chosen = slugify(text.slug);
      item.slugFollowsTitle = chosen === '';
      item.slug = uniqueSlug(chosen || slugify(item.title) || String(item.id), item);
    } else if (isNew || (item.slugFollowsTitle && item.title !== before.title)) {
      item.slug = uniqueSlug(slugify(item.title) || String(item.id), item);
    } else if (item.type !== before.type || item.parent !== before.parent) {
      item.slug = uniqueSlug(item.slug, item);
    }
    if (status !== 'draft' && status !== 'pending') {
      item.slugFollowsTitle = false;
      item.dateChosen = true;
    }

    if (isNew || item.title !== before.title || item.content !== before.content) {
      item.revisions.push({ title: item.title, content: item.content });
    }
    items.set(item.id, item);
    if (wanted === 'trashed') moveToTrash(item);
    return viewItem(item);
  }

  function get(id) {
    publishDue();
    const item = items.get(id);
    return item ? viewItem(item) : null;
  }

  function trash(id) {
    publishDue();
    const item = items.get(id);
    if (!item || item.status === 'trashed') return null;
    moveToTrash(item);
    return viewItem(item);
  }

  // Restored items come back as drafts, so nothing goes public again by accident.
  function restore(id) {
    publishDue();
    const item = items.get(id);
    if (!item || item.status !== 'trashed') return null;
    item.status = 'draft';
    item.statusBeforeTrash = null;
    item.slug = uniqueSlug(item.slug, item);
    return viewItem(item);
  }

  function erase(id) {
    publishDue();
    const item = items.get(id);
    if (!item) return null;
    const view = viewItem(item);
    for (const comment of [...comments.values()]) {
      if (comment.item === id) comments.delete(comment.id);
    }
    items.delete(id);
    moveChildren(id, item.parent);
    return view;
  }

  function matches(item, terms) {
    // Only the title of a protected item is public, so searching must not reveal the rest.
    const parts = item.password ? [item.title] : [item.title, item.excerpt, item.content];
    const texts = parts.map((part) => fold(plainText(part)));
    return terms.every((term) => texts.some((text) => text.includes(term.text)) !== term.exclude);
  }

  function list(options) {
    publishDue();
    const { search, tag: tagName, page } = asObject(options);
    const terms = typeof search === 'string' ? parseSearch(search) : [];
    const byTag = tagName !== undefined && tagName !== null && tagName !== '';
    const tagKey = byTag ? findTagKey(tagName) : null;
    if (byTag && tagKey === null) return [];

    const found = [...items.values()].filter((item) =>
      item.type === 'article' && item.status === 'published' &&
      (!byTag || item.tags.includes(tagKey)) && matches(item, terms));

    // Sticky articles lead the main list only, not search results or tag lists.
    const stickyFirst = !byTag && terms.length === 0;
    found.sort((a, b) =>
      (stickyFirst ? Number(b.sticky) - Number(a.sticky) : 0) || b.date - a.date || b.id - a.id);

    const number = Number.isInteger(page) && page > 0 ? page : 1;
    return found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE).map((item) => item.id);
  }

  function can(userId, action, itemId) {
    publishDue();
    const item = items.get(itemId);
    if (!item) return false;
    const user = users.get(userId);
    if (action === 'read') return canRead(user, item);
    if (action === 'edit' || action === 'publish' || action === 'delete') {
      return canManage(user, item, action);
    }
    return false;
  }

  function comment(input) {
    publishDue();
    const fields = asObject(input);
    const item = items.get(fields.item);
    const text = asText(fields.text);
    const userId = fields.user ?? null;
    const parentId = fields.parent ?? null;
    const user = users.get(userId);
    if (!item || !text || (userId !== null && !user)) return null;
    if (item.status !== 'published' && item.status !== 'private') return null;
    if (!canRead(user, item)) return null;
    if (parentId !== null) {
      const parent = comments.get(parentId);
      if (!parent || parent.item !== item.id) return null;
      if (parent.status === 'spam' || parent.status === 'trashed') return null;
    }

    const name = user ? '' : asText(fields.name);
    const email = user ? '' : asText(fields.email).toLowerCase();
    const sameWriter = (other) => (user
      ? other.user === user.id
      : other.user === null && email !== '' && other.email === email && other.name === name);

    // Refuse an accidental second submission; trust people who have been approved before.
    let known = false;
    for (const other of comments.values()) {
      if (!sameWriter(other)) continue;
      if (other.item === item.id && other.parent === parentId && other.text === text &&
          other.status !== 'trashed') return null;
      if (other.status === 'approved' && (user || name)) known = true;
    }
    const links = (text.match(/https?:\/\//gi) ?? []).length;
    const approved = isEditor(user) || (user && user.id === item.author) ||
      (known && links < LINKS_TO_HOLD);

    const created = {
      id: nextId(), item: item.id, user: userId, name, email, text,
      status: approved ? 'approved' : 'held', parent: parentId,
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  function moderate(commentId, status) {
    publishDue();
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

  // The count is what a visitor would find by following the tag.
  function tag(name) {
    publishDue();
    const key = findTagKey(name);
    if (key === null) return null;
    let count = 0;
    for (const item of items.values()) {
      if (item.type === 'article' && item.status === 'published' && item.tags.includes(key)) count++;
    }
    return { ...tags.get(key), count };
  }

  function history(id) {
    const item = items.get(id);
    return item ? item.revisions.map((revision) => ({ ...revision })) : null;
  }

  function summary(id) {
    const item = items.get(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    const excerpt = plainText(item.excerpt);
    if (excerpt) return excerpt;
    // An author can mark where the summary ends with <!--more-->.
    const [opening] = item.content.split(/<!--\s*more\b[\s\S]*?-->/i);
    const words = plainText(opening).split(' ');
    return words.length > SUMMARY_WORDS
      ? `${words.slice(0, SUMMARY_WORDS).join(' ')}…`
      : words.join(' ');
  }

  return {
    addUser, removeUser, save, get, trash, restore, erase, list, can,
    comment, moderate, getComment, tag, history, summary,
  };
}
```

I haven't run this code. These are the main choices I made where the definition was open:

**Permissions**
- Administrators and editors manage everything.
- Authors manage and publish their own articles, but not pages.
- Contributors edit and delete their own articles only while they are drafts or pending, and never publish.
- Private items are readable by their author, editors and administrators.

**Passwords**
- `can` has no way to receive a password, so "read" on a protected item is true only for its author and people who can edit it. A caller who has checked the password separately should let the visitor through itself.
- Summaries never reveal protected text, and search matches only the title of a protected item.

**Dates and slugs**
- A future date makes a published item scheduled, and it goes live on its own when the time comes. A scheduled item whose date has passed, or that has no date, is published at once.
- A draft with no chosen date is dated when it is published.
- Slugs follow the title until an item is published, scheduled or made private, then stay fixed so links keep working.

**Trash and removal**
- Restored items come back as drafts. A trashed item can't be saved until it is restored.
- Removing a user without `giveTo` sends their items to the trash.
- Erasing a page moves its children up to its parent.

**Lists**
- There are ten articles per page, newest first. Sticky articles lead the main list, but not search or tag results.

**Comments**
- First-time commenters are held for moderation. Editors, administrators and the item's own author are approved immediately, as are people with an earlier approved comment, unless the new one has two or more links.
- An exact repeat from the same identified person is refused.

**Escaping**
- Content and comment text are stored as given, not sanitised. Whatever displays them must escape or sanitise the HTML.