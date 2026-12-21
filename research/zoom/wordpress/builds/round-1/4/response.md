I modelled this on how established publishing systems such as WordPress behave. It hasn't been run or tested.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);

// Statuses that need publishing rights to reach, and so to alter afterwards.
const LIVE = new Set(['scheduled', 'published', 'private']);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG_LENGTH = 200;
const LINKS_BEFORE_HOLDING = 2;
const PROTECTED_SUMMARY = 'There is no excerpt because this item is password protected.';

// ---------------------------------------------------------------- text helpers

const ENTITIES = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
}));

const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins',
  'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'tt',
  'u', 'var', 'wbr',
]);

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES.get(name.toLowerCase()) ?? whole;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function plainText(html) {
  const stripped = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    // Block-level tags separate words; inline ones may sit inside a word.
    .replace(/<\/?([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (_, tag) =>
      INLINE_TAGS.has(tag.toLowerCase()) ? '' : ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

function fold(text) {
  return text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const LETTERS = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

function shorten(text, length) {
  return [...text].slice(0, length).join('').replace(/-+$/, '');
}

function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/[ßæœøłđðþı]/g, (letter) => LETTERS[letter])
    .normalize('NFC')
    .replace(/['"‘’“”]/g, '')
    .replace(/[^\p{L}\p{N}\p{M}_]+/gu, '-')
    .replace(/^-+/, '');
  return shorten(slug, MAX_SLUG_LENGTH);
}

function firstFreeSlug(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const candidate = shorten(base, MAX_SLUG_LENGTH - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

// Every word must match; "quoted phrases" stay whole and -word excludes.
function parseSearch(search) {
  const terms = [];
  for (const [, minus, phrase, word] of fold(search).matchAll(/(-?)"([^"]+)"|(\S+)/g)) {
    const exclude = phrase !== undefined ? minus === '-' : /^-./.test(word);
    const raw = phrase !== undefined ? phrase : word.slice(exclude ? 1 : 0).replace(/"/g, '');
    const text = raw.replace(/\s+/g, ' ').trim();
    if (text) terms.push({ text, exclude });
  }
  return terms;
}

const cleanTagName = (name) => name.replace(/\s+/g, ' ').trim();
const tagKey = (name) => cleanTagName(name).normalize('NFC').toLowerCase();

// ------------------------------------------------------------------------ site

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // key -> { name, slug }
  let lastId = 0;

  // A scheduled item goes live by itself once its date arrives.
  function statusOf(item) {
    if (item.status === 'scheduled' && item.date <= now()) item.status = 'published';
    return item.status;
  }

  // ---- views: callers only ever receive copies

  function commentStatus(comment) {
    // Comments go to the trash with their item and come back with it.
    return items.get(comment.item).status === 'trashed' ? 'trashed' : comment.status;
  }

  function viewComment(comment) {
    const { id, item, text, parent } = comment;
    return { id, item, text, status: commentStatus(comment), parent };
  }

  function viewItem(item) {
    let count = 0;
    for (const comment of comments.values()) {
      if (comment.item === item.id && commentStatus(comment) === 'approved') count += 1;
    }
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      content: item.content,
      slug: item.slug,
      status: statusOf(item),
      date: item.date,
      author: item.author,
      parent: item.parent,
      tags: item.tags.map((key) => tags.get(key).name),
      comments: count,
    };
  }

  // ---- permissions

  const isStaff = (user) => user?.role === 'administrator' || user?.role === 'editor';
  const owns = (user, item) => Boolean(user) && item.author === user.id;

  function mayPublish(user, item) {
    if (isStaff(user)) return true;
    return item.type === 'article' && owns(user, item) && user.role === 'author';
  }

  function mayEdit(user, item) {
    if (mayPublish(user, item)) return true;
    if (item.type !== 'article' || !owns(user, item) || user.role !== 'contributor') return false;
    // Trashing a published item must not hand it back to its contributor.
    const status = statusOf(item);
    return !LIVE.has(status === 'trashed' ? item.trashedFrom : status);
  }

  function mayRead(user, item) {
    if (owns(user, item) || mayEdit(user, item)) return true;
    return statusOf(item) === 'published' && !item.password;
  }

  // ---- slugs, hierarchy and tags

  // Articles share one set of slugs; pages only compete with their siblings.
  function uniqueSlug(base, item) {
    const taken = new Set();
    for (const other of items.values()) {
      if (other.id !== item.id && other.status !== 'trashed' && other.type === item.type
        && (item.type === 'article' || other.parent === item.parent)) {
        taken.add(other.slug);
      }
    }
    return firstFreeSlug(base, taken);
  }

  function isValidParent(parentId, childId) {
    const parent = items.get(parentId);
    if (!parent || parent.type !== 'page' || parent.status === 'trashed') return false;
    for (let page = parent; page; page = items.get(page.parent)) {
      if (page.id === childId) return false;
    }
    return true;
  }

  function moveChildren(fromId, parent) {
    for (const child of items.values()) {
      if (child.parent !== fromId) continue;
      child.parent = parent;
      if (child.status !== 'trashed') child.slug = uniqueSlug(child.slug, child);
    }
  }

  function registerTags(names) {
    const keys = new Set();
    for (const name of names) {
      const key = tagKey(name);
      if (!key) continue;
      if (!tags.has(key)) {
        const taken = new Set([...tags.values()].map((tag) => tag.slug));
        tags.set(key, {
          name: cleanTagName(name),
          slug: firstFreeSlug(slugify(name) || 'tag', taken),
        });
      }
      keys.add(key);
    }
    return [...keys];
  }

  // Accepts a tag's name or its slug.
  function findTag(name) {
    if (typeof name !== 'string') return null;
    const key = tagKey(name);
    if (tags.has(key)) return key;
    for (const [otherKey, tag] of tags) if (tag.slug === key) return otherKey;
    return null;
  }

  const isListed = (item) => item.type === 'article' && statusOf(item) === 'published';

  function moveToTrash(item) {
    item.trashedFrom = statusOf(item);
    item.status = 'trashed';
  }

  function matches(item, terms) {
    // Finding a protected item by its hidden text would give that text away.
    const parts = item.password ? [item.title] : [item.title, item.excerpt, item.content];
    const text = fold(parts.map(plainText).join('\n'));
    return terms.every((term) => text.includes(term.text) !== term.exclude);
  }

  // ---- comments

  function initialCommentStatus(entry, user, item) {
    if (isStaff(user) || owns(user, item)) return 'approved';
    const links = entry.text.match(/(?:https?:\/\/|www\.)\S+/gi) ?? [];
    if (links.length >= LINKS_BEFORE_HOLDING) return 'held';
    // Others are trusted once a moderator has approved one of their comments.
    for (const other of comments.values()) {
      if (other.status !== 'approved') continue;
      const samePerson = user
        ? other.user === user.id
        : other.user === null && entry.name && entry.email
          && other.name === entry.name && other.email === entry.email;
      if (samePerson) return 'approved';
    }
    return 'held';
  }

  return {
    addUser(input) {
      const { role } = input ?? {};
      if (!ROLES.has(role)) return null;
      const user = { id: ++lastId, role };
      users.set(user.id, user);
      return { ...user };
    },

    // Without a recipient, the user's items go to the trash, where they can be recovered.
    removeUser(id, options) {
      const giveTo = options?.giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of items.values()) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status !== 'trashed') moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      const fields = input ?? {};
      const isNew = fields.id === undefined || fields.id === null;
      const existing = isNew ? null : items.get(fields.id);
      if (!isNew && !existing) return null;
      if (existing) statusOf(existing);

      // null clears a parent or password; for any other field it means "absent".
      const given = (key) => fields[key] !== undefined
        && (fields[key] !== null || key === 'parent' || key === 'password');

      // Check everything before changing anything.
      for (const key of ['title', 'content', 'excerpt', 'slug']) {
        if (given(key) && typeof fields[key] !== 'string') return null;
      }
      if (given('type') && !TYPES.has(fields.type)) return null;
      if (given('status') && !STATUSES.has(fields.status)) return null;
      if (given('date') && !Number.isFinite(fields.date)) return null;
      if (given('password') && fields.password !== null && typeof fields.password !== 'string') {
        return null;
      }
      if (given('tags')
        && !(Array.isArray(fields.tags) && fields.tags.every((t) => typeof t === 'string'))) {
        return null;
      }
      if (isNew && !given('author')) return null;
      if (given('author') && fields.author !== existing?.author && !users.has(fields.author)) {
        return null;
      }

      const type = given('type') ? fields.type : existing?.type ?? 'article';
      let parent = type === 'page' ? existing?.parent ?? null : null;
      if (given('parent') && fields.parent !== parent) {
        if (fields.parent !== null
          && (type !== 'page' || !isValidParent(fields.parent, existing?.id))) {
          return null;
        }
        parent = fields.parent;
      }

      const time = now();
      const next = existing ? { ...existing } : {
        id: ++lastId,
        title: '',
        content: '',
        excerpt: '',
        slug: '',
        status: 'draft',
        date: time,
        tags: [],
        sticky: false,
        password: '',
        revisions: [],
        trashedFrom: null,
        slugFollowsTitle: true, // until a slug is chosen or the item goes live
        dateFloats: true, // until a date is chosen or the item goes live
      };
      next.type = type;
      next.parent = parent;
      for (const key of ['title', 'content', 'excerpt', 'author']) {
        if (given(key)) next[key] = fields[key];
      }
      if (given('sticky')) next.sticky = Boolean(fields.sticky);
      if (given('password')) next.password = fields.password ?? '';
      if (given('tags')) next.tags = registerTags(fields.tags);

      // Trashing happens last, so that the status to remember is settled first.
      const wantsTrash = given('status') && fields.status === 'trashed';
      let status = given('status') && !wantsTrash ? fields.status : next.status;

      if (given('date')) {
        next.date = fields.date;
        next.dateFloats = false;
      } else if (next.dateFloats && status !== 'trashed') {
        next.date = time;
      } else if (existing?.status === 'scheduled' && fields.status === 'published') {
        next.date = time; // "publish now" instead of waiting
      }
      if (status === 'published' && next.date > time) status = 'scheduled';
      else if (status === 'scheduled' && next.date <= time) status = 'published';
      next.status = status;
      if (status !== 'trashed') next.trashedFrom = null;

      let slug = next.slug;
      if (given('slug')) {
        slug = slugify(fields.slug);
        next.slugFollowsTitle = slug === '';
      }
      if (next.slugFollowsTitle) slug = slugify(next.title) || String(next.id);
      next.slug = status === 'trashed' ? slug : uniqueSlug(slug, next);

      if (LIVE.has(status)) {
        next.dateFloats = false;
        next.slugFollowsTitle = false; // keep the address stable from here on
      }

      if (!existing || existing.title !== next.title || existing.content !== next.content) {
        next.revisions = [...next.revisions, { title: next.title, content: next.content }];
      }

      items.set(next.id, next);
      if (existing?.type === 'page' && type !== 'page') moveChildren(next.id, existing.parent);
      if (wantsTrash && next.status !== 'trashed') moveToTrash(next);
      return viewItem(next);
    },

    get(id) {
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      const item = items.get(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return viewItem(item);
    },

    // Restored items come back as drafts, so nothing reappears in public unreviewed.
    restore(id) {
      const item = items.get(id);
      if (!item || item.status !== 'trashed') return null;
      item.status = 'draft';
      item.trashedFrom = null;
      item.slug = uniqueSlug(item.slug, item);
      return viewItem(item);
    },

    erase(id) {
      const item = items.get(id);
      if (!item) return null;
      const last = viewItem(item);
      for (const comment of [...comments.values()]) {
        if (comment.item === id) comments.delete(comment.id);
      }
      items.delete(id);
      moveChildren(id, item.parent);
      return last;
    },

    list(options) {
      const { search, tag, page } = options ?? {};
      let found = [...items.values()].filter(isListed);

      const byTag = tag !== undefined && tag !== null && tag !== '';
      if (byTag) {
        const key = findTag(tag);
        found = found.filter((item) => item.tags.includes(key));
      }
      const terms = typeof search === 'string' ? parseSearch(search) : [];
      if (terms.length) found = found.filter((item) => matches(item, terms));

      // Sticky items lead the main list only, not search results or tag lists.
      const stickyFirst = !byTag && !terms.length;
      found.sort((a, b) => (stickyFirst ? b.sticky - a.sticky : 0)
        || b.date - a.date || b.id - a.id);

      const number = typeof page === 'number' ? Math.max(1, Math.floor(page) || 1) : 1;
      const start = (number - 1) * PAGE_SIZE;
      return found.slice(start, start + PAGE_SIZE).map((item) => item.id);
    },

    can(userId, action, itemId) {
      const item = items.get(itemId);
      if (!item) return false;
      const user = users.get(userId) ?? null; // unknown users count as visitors
      switch (action) {
        case 'read': return mayRead(user, item);
        case 'edit':
        case 'delete': return mayEdit(user, item);
        case 'publish': return mayPublish(user, item);
        default: return false;
      }
    },

    comment(input) {
      const fields = input ?? {};
      const item = items.get(fields.item);
      if (!item) return null;

      const isVisitor = fields.user === undefined || fields.user === null;
      const user = isVisitor ? null : users.get(fields.user);
      if (!isVisitor && !user) return null;

      const status = statusOf(item);
      if (status !== 'published' && status !== 'private') return null;
      if (!mayRead(user, item)) return null;

      const text = typeof fields.text === 'string' ? fields.text.trim() : '';
      if (!text) return null;

      const parent = fields.parent ?? null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== 'approved') return null;
      }

      const clean = (value) => (isVisitor && typeof value === 'string' ? value.trim() : '');
      const entry = {
        item: item.id,
        user: user ? user.id : null,
        name: clean(fields.name),
        email: clean(fields.email).toLowerCase(),
        text,
        parent,
      };

      // Refuse an accidental second submission of the same comment.
      for (const other of comments.values()) {
        if (other.status !== 'trashed'
          && Object.keys(entry).every((key) => other[key] === entry[key])) {
          return null;
        }
      }

      const comment = {
        id: ++lastId,
        ...entry,
        status: initialCommentStatus(entry, user, item),
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      if (items.get(comment.item).status === 'trashed') return null;
      comment.status = status;
      return viewComment(comment);
    },

    getComment(id) {
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    // The count is what a visitor would find by following the tag.
    tag(name) {
      const key = findTag(name);
      if (key === null) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.tags.includes(key) && isListed(item)) count += 1;
      }
      return { ...tags.get(key), count };
    },

    history(id) {
      const item = items.get(id);
      return item ? item.revisions.map((revision) => ({ ...revision })) : null;
    },

    summary(id) {
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;

      const excerpt = plainText(item.excerpt);
      if (excerpt) return excerpt;

      // An author can mark where the teaser ends with <!--more-->.
      const [teaser] = item.content.split(/<!--\s*more\b[\s\S]*?-->/i);
      const text = plainText(teaser) || plainText(item.content);
      const words = text.split(' ');
      return words.length > SUMMARY_WORDS
        ? `${words.slice(0, SUMMARY_WORDS).join(' ')} […]`
        : text;
    },
  };
}
```

These are the choices I made where the definition was open:

- **Permissions:**
  - Administrators and editors can do everything.
  - Authors manage only their own articles.
  - Contributors can edit or delete their own articles until they go live, and can never publish.
  - Private items are readable by staff and their author.
- **Passwords:** `can` has no way to supply a password, so a protected item is unreadable to anyone except its author and staff. It still appears in lists, but its summary is a notice and search only looks at its title.
- **Dates:** Publishing with a future date schedules the item, and it goes live by itself when the time comes. A draft with no chosen date takes the moment it is published.
- **Slugs:** They follow the title until the item goes live, then stay fixed. Duplicates get `-2`, `-3` and so on. Pages only need to be unique among their siblings.
- **Trash:** Restored items return as drafts, so nothing goes public again by accident. Removing a user without `giveTo` trashes their items rather than erasing them. Erasing a page moves its children up a level.
- **Lists:** There are 10 articles per page, newest first. Sticky articles lead the main list, but not tag or search results.
- **Comments:**
  - Comments from staff and the item's author are approved at once.
  - Anyone else is held until a moderator has approved one of their earlier comments, and visitors are recognised by name and email together.
  - Comments with two or more links are held, and exact duplicates are refused.

Titles, content and comment text are stored as given, so escape or sanitise them when you render HTML.