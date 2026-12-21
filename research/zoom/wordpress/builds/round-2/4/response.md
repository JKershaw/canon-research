This is an in-memory module that needs only the language itself. I haven't run it or tested it.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const SAVE_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const RESERVED_SLUGS = ['feed', 'rss', 'rss2', 'rdf', 'atom', 'embed'];

const TRASH_SUFFIX = '__trashed';
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';
const MAX_SLUG_LENGTH = 200;
const COMMENT_INTERVAL = 15_000;
const MAX_UNMODERATED_LINKS = 1;

/* ------------------------------------------------------------------ */
/* Markup                                                              */
/* ------------------------------------------------------------------ */

const COMMENT_TAGS = new Map([
  ['a', ['href', 'title']],
  ['abbr', ['title']],
  ['b', []],
  ['blockquote', ['cite']],
  ['cite', []],
  ['code', []],
  ['del', ['datetime']],
  ['em', []],
  ['i', []],
  ['q', ['cite']],
  ['s', []],
  ['strike', []],
  ['strong', []],
]);

// Tags that separate words when markup is reduced to plain text.
const BREAKING_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'option', 'p', 'pre', 'section',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
]);

const URL_ATTRIBUTES = new Set([
  'action', 'background', 'cite', 'data', 'formaction', 'href', 'poster', 'src', 'xlink:href',
]);
const ANIMATION_ATTRIBUTES = new Set(['by', 'from', 'to', 'values']);

const ENTITIES = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  copy: '©', reg: '®', trade: '™', colon: ':', Tab: '\t', NewLine: '\n',
}));

function decodeEntities(text) {
  return text.replace(
    /&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z]+);)/gi,
    (whole, hex, decimal, name) => {
      if (name) return ENTITIES.get(name) ?? whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : '\ufffd';
    },
  );
}

// Reads the tag starting at `start`, following the way browsers tokenise tags.
// Returns null when there is no complete, well-formed tag there.
function readTag(html, start) {
  const open = /<(\/?)([a-z][^\t\n\f\r \/<>]*)/iy;
  open.lastIndex = start;
  const head = open.exec(html);
  if (!head) return null;

  let at = open.lastIndex;
  const attributes = [];
  const take = (pattern) => {
    pattern.lastIndex = at;
    const match = pattern.exec(html);
    if (match) at = pattern.lastIndex;
    return match;
  };

  for (;;) {
    take(/[\t\n\f\r \/]*/y);
    if (at >= html.length) return null;
    if (html[at] === '>') break;
    const name = take(/[^\t\n\f\r \/>][^\t\n\f\r \/>=]*/y)[0];
    if (name.includes('<')) return null;
    let value = null;
    if (take(/[\t\n\f\r ]*=[\t\n\f\r ]*/y)) {
      const quote = html[at];
      if (quote === '"' || quote === "'") {
        const close = html.indexOf(quote, at + 1);
        if (close < 0) return null;
        value = html.slice(at + 1, close);
        at = close + 1;
      } else {
        value = take(/[^\t\n\f\r >]*/y)[0];
      }
    }
    attributes.push({ name, value });
  }

  return {
    name: head[2].toLowerCase(),
    closing: head[1] === '/',
    attributes,
    raw: html.slice(start, at + 1),
    end: at + 1,
  };
}

// Position just after the end tag of a raw-text element such as <script>.
function endOfElement(html, name, from) {
  const pattern = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  pattern.lastIndex = from;
  if (!pattern.exec(html)) return html.length;
  const close = html.indexOf('>', pattern.lastIndex);
  return close < 0 ? html.length : close + 1;
}

// Copies markup, replacing each tag with whatever `onTag` returns for it.
// Elements named in `drop` disappear together with their contents.
function rewrite(html, { onTag, drop, dropComments }) {
  let out = '';
  let at = 0;
  const emit = (text) => {
    // Removing something must not let a stray "<" join up with what follows.
    if (text === '' && out.endsWith('<')) out = `${out.slice(0, -1)}&lt;`;
    out += text;
  };

  while (at < html.length) {
    const lt = html.indexOf('<', at);
    if (lt < 0) {
      out += html.slice(at);
      break;
    }
    out += html.slice(at, lt);

    if (dropComments && (html[lt + 1] === '!' || html[lt + 1] === '?')) {
      const isComment = html.startsWith('<!--', lt);
      const end = isComment ? html.indexOf('-->', lt + 2) : html.indexOf('>', lt);
      at = end < 0 ? html.length : end + (isComment ? 3 : 1);
      emit('');
      continue;
    }

    const tag = readTag(html, lt);
    if (!tag) {
      out += /^<\/?[a-z]/i.test(html.slice(lt, lt + 3)) ? '&lt;' : '<';
      at = lt + 1;
      continue;
    }

    at = tag.end;
    if (drop.includes(tag.name)) {
      if (!tag.closing) at = endOfElement(html, tag.name, at);
      emit('');
    } else {
      emit(onTag(tag));
    }
  }
  return out;
}

// Writes a tag back, untouched if possible. "<" never survives inside an
// attribute, so every "<" + letter in the output is a tag that was examined.
function renderTag(tag, keep) {
  const kept = tag.attributes.filter(keep);
  if (kept.length === tag.attributes.length && !tag.raw.includes('<', 1)) return tag.raw;
  const attributes = kept.map(({ name, value }) => {
    if (value === null) return ` ${name}`;
    return ` ${name}="${value.replace(/</g, '&lt;').replace(/"/g, '&quot;')}"`;
  });
  const end = tag.raw.endsWith('/>') ? ' />' : '>';
  return `<${tag.closing ? '/' : ''}${tag.name}${attributes.join('')}${end}`;
}

// What a browser would make of a URL: entities decoded, padding ignored.
function normaliseUrl(value) {
  return decodeEntities(value ?? '').replace(/[\u0000-\u0020\u007f-\u00a0]/g, '').toLowerCase();
}

function isScriptFree({ name, value }) {
  const attribute = name.toLowerCase();
  if (attribute.startsWith('on') || attribute === 'srcdoc') return false;
  if (URL_ATTRIBUTES.has(attribute)) {
    const url = normaliseUrl(value);
    if (/^(javascript|vbscript):/.test(url)) return false;
    return !url.startsWith('data:') || /^data:image\/(png|gif|jpe?g|webp|avif)[;,]/.test(url);
  }
  if (ANIMATION_ATTRIBUTES.has(attribute)) {
    return !/(javascript|vbscript|data):/.test(normaliseUrl(value));
  }
  return true;
}

// Removes script elements, inline event handlers and script URLs.
function removeScripts(html) {
  return rewrite(html, {
    drop: ['script'],
    dropComments: false,
    onTag: (tag) => renderTag(tag, isScriptFree),
  });
}

function cleanComment(html) {
  return rewrite(html, {
    drop: ['script'],
    dropComments: true,
    onTag: (tag) => {
      const allowed = COMMENT_TAGS.get(tag.name);
      if (!allowed) return '';
      return renderTag(tag, ({ name, value }) => {
        const attribute = name.toLowerCase();
        if (tag.closing || !allowed.includes(attribute)) return false;
        if (!URL_ATTRIBUTES.has(attribute)) return true;
        const scheme = /^([^/?#:]*):/.exec(normaliseUrl(value));
        return !scheme || ['http', 'https', 'mailto'].includes(scheme[1]);
      });
    },
  }).trim();
}

function plainText(html) {
  const text = rewrite(html, {
    drop: ['script', 'style'],
    dropComments: true,
    onTag: (tag) => (BREAKING_TAGS.has(tag.name) ? ' ' : ''),
  });
  return decodeEntities(text).replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const LETTERS = new Map(Object.entries({
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i',
}));

function toText(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function toKey(id) {
  return typeof id === 'string' || typeof id === 'number' ? String(id) : null;
}

function stripAccents(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
}

// Form used for searching, ignoring case and accents.
function fold(text) {
  return stripAccents(text).toLowerCase();
}

function shorten(slug, length) {
  return Array.from(slug).slice(0, length).join('').replace(/[-_]+$/, '');
}

function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/[ßæœøđðłþı]/g, (letter) => LETTERS.get(letter))
    .replace(/[\s/.\u2010-\u2015]+/g, '-')
    .replace(/[^\p{L}\p{N}\p{M}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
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

function isEmail(text) {
  if (text.length > 254) return false;
  const parts = text.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!/^[^\s<>(),;:"\\[\]]+$/.test(local) || /^\.|\.$|\.\./.test(local)) return false;
  const labels = domain.split('.');
  return labels.length > 1
    && labels.every((label) => /^[\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?$/u.test(label));
}

// Splits a search into words and "quoted phrases", wanted and unwanted.
function parseSearch(search) {
  const wanted = [];
  const unwanted = [];
  for (const [token] of toText(search).matchAll(/-?"[^"]+"|\S+/g)) {
    const negative = token.startsWith('-');
    const word = fold(token.slice(negative ? 1 : 0).replace(/^"+|"+$/g, ''))
      .replace(/\s+/g, ' ')
      .trim();
    if (word) (negative ? unwanted : wanted).push(word);
  }
  return { wanted, unwanted, active: wanted.length + unwanted.length > 0 };
}

function countLinks(html) {
  const text = html.replace(/<a[\s>].*?(?:<\/a>|$)/gis, ' http:// ');
  return (text.match(/https?:\/\//gi) ?? []).length;
}

/* ------------------------------------------------------------------ */
/* Site                                                                */
/* ------------------------------------------------------------------ */

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // lower-cased name -> { name, slug }
  const lastVisitorComment = new Map(); // email -> time
  let lastUserId = 0;
  let lastItemId = 0;
  let lastCommentId = 0;

  const findUser = (id) => users.get(toKey(id)) ?? null;
  const findItem = (id) => items.get(toKey(id)) ?? null;
  const findComment = (id) => comments.get(toKey(id)) ?? null;
  const isStaff = (user) => user?.role === 'administrator' || user?.role === 'editor';
  const isUnpublished = (status) => status === 'draft' || status === 'pending';

  // A scheduled item becomes published simply by its time arriving.
  function statusOf(item) {
    return item.status === 'scheduled' && item.date <= now() ? 'published' : item.status;
  }

  function commentsOn(item) {
    return [...comments.values()].filter((comment) => comment.item === item.id);
  }

  function showItem(item) {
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
      comments: commentsOn(item).filter((comment) => comment.status === 'approved').length,
    };
  }

  function showComment({ id, item, text, status, parent }) {
    return { id, item, text, status, parent };
  }

  /* Slugs and tags */

  // Articles share one set of addresses; pages only compete with siblings.
  // Drafts, pending and trashed items have no address, so they reserve nothing.
  function availableSlug(base, item) {
    const taken = new Set(RESERVED_SLUGS);
    for (const other of items.values()) {
      if (other.id === item.id || other.type !== item.type) continue;
      if (isUnpublished(other.status) || other.status === 'trashed') continue;
      if (item.type === 'page' && other.parent !== item.parent) continue;
      taken.add(other.slug);
    }
    return firstFreeSlug(base, taken);
  }

  const tagName = (name) => plainText(toText(name));
  const tagKey = (name) => tagName(name).toLowerCase();

  function registerTags(names) {
    const keys = new Set();
    for (const given of names) {
      const name = tagName(given);
      if (!name) continue;
      const key = name.toLowerCase();
      if (!tags.has(key)) {
        const taken = new Set([...tags.values()].map((tag) => tag.slug));
        const base = slugify(name) || String(tags.size + 1);
        tags.set(key, { name, slug: firstFreeSlug(base, taken) });
      }
      keys.add(key);
    }
    return [...keys];
  }

  // The parent to store: null if it is unknown or would create a loop.
  function resolveParent(parentId, ownId) {
    const parent = findItem(parentId);
    for (let at = parent; at; at = findItem(at.parent)) {
      if (at.id === ownId) return null;
    }
    return parent ? parent.id : null;
  }

  /* Permissions */

  function allows(user, action, item) {
    if (action === 'publish') return isStaff(user) || user?.role === 'author';
    if (!['read', 'edit', 'delete'].includes(action)) return false;
    if (isStaff(user)) return true;

    const status = statusOf(item);
    const own = user !== null && item.author === user.id;
    if (action === 'read') {
      if (status === 'published') return true;
      if (status === 'private' && own) return true;
    }

    // Unpublished items can be read by the people who can edit them.
    if (!own || item.type === 'page') return false;
    if (user.role === 'author') return true;
    if (user.role !== 'contributor') return false;
    const effective = status === 'trashed' ? item.statusBeforeTrash : status;
    return effective !== 'published' && effective !== 'scheduled';
  }

  /* Trash */

  function moveToTrash(item) {
    item.statusBeforeTrash = statusOf(item);
    item.status = 'trashed';
    item.slug += TRASH_SUFFIX;
    for (const comment of commentsOn(item)) {
      comment.statusBeforeTrash = comment.status;
      comment.status = 'trashed';
    }
  }

  /* Comments */

  function initialCommentStatus(item, user, name, email, text) {
    if (user && (isStaff(user) || user.id === item.author)) return 'approved';
    if (countLinks(text) > MAX_UNMODERATED_LINKS) return 'held';
    const known = [...comments.values()].some((comment) => comment.status === 'approved'
      && (user
        ? comment.user === user.id
        : comment.user === null && comment.name === name && comment.email === email));
    return known ? 'approved' : 'held';
  }

  return {
    addUser(options) {
      const { role } = options ?? {};
      if (!ROLES.has(role)) return null;
      lastUserId += 1;
      const user = { id: String(lastUserId), role };
      users.set(user.id, user);
      return { ...user };
    },

    // Without someone to give them to, the user's items go to the trash.
    removeUser(id, options) {
      const { giveTo } = options ?? {};
      const user = findUser(id);
      if (!user) return null;
      const heir = findUser(giveTo);
      if (giveTo !== undefined && giveTo !== null && (!heir || heir === user)) return null;

      for (const item of items.values()) {
        if (item.author !== user.id) continue;
        if (heir) item.author = heir.id;
        else if (item.status !== 'trashed') moveToTrash(item);
      }
      users.delete(user.id);
      return { id: user.id };
    },

    save(options) {
      const input = options ?? {};
      const creating = input.id === undefined || input.id === null;
      const old = creating ? null : findItem(input.id);
      // Items in the trash have to be restored before they can be changed.
      if (!creating && (!old || old.status === 'trashed')) return null;

      const type = input.type ?? old?.type ?? 'article';
      let status = input.status ?? (old ? statusOf(old) : 'draft');
      if (!TYPES.has(type) || !SAVE_STATUSES.has(status)) return null;

      const hasDate = input.date !== undefined && input.date !== null;
      if (hasDate && !Number.isFinite(input.date)) return null;

      const hasAuthor = input.author !== undefined && input.author !== null;
      const author = hasAuthor ? findUser(input.author) : findUser(old?.author);
      if (!author && (creating || hasAuthor)) return null;

      const hasTags = input.tags !== undefined && input.tags !== null;
      if (hasTags && !Array.isArray(input.tags)) return null;

      const field = (name) => {
        const text = input[name] === undefined ? old?.[name] ?? '' : toText(input[name]);
        return isStaff(author) ? text : removeScripts(text);
      };
      const title = field('title').trim();
      const content = field('content');
      const excerpt = field('excerpt');
      if (!title && !content.trim() && !excerpt.trim()) return null;

      // Until an item is published its date floats, unless one was chosen.
      const time = now();
      const dateChosen = hasDate || (old?.dateChosen ?? false);
      let date = time;
      if (hasDate) date = input.date;
      else if (dateChosen) date = old.date;
      if (status === 'published' || status === 'scheduled') {
        status = date > time ? 'scheduled' : 'published';
      }

      if (creating) lastItemId += 1;
      const id = old?.id ?? String(lastItemId);
      const item = {
        id,
        order: old?.order ?? lastItemId,
        type,
        title,
        content,
        excerpt,
        slug: input.slug === undefined ? old?.slug ?? '' : slugify(toText(input.slug)),
        status,
        statusBeforeTrash: null,
        date,
        dateChosen: dateChosen || !isUnpublished(status),
        author: author?.id ?? old.author,
        parent: input.parent === undefined ? old?.parent ?? null : resolveParent(input.parent, id),
        tags: hasTags ? registerTags(input.tags) : old?.tags ?? [],
        sticky: input.sticky === undefined ? old?.sticky ?? false : Boolean(input.sticky),
        password: input.password === undefined ? old?.password ?? '' : toText(input.password),
        history: old?.history ?? [],
      };
      if (input.tags === null) item.tags = [];

      if (!isUnpublished(status)) {
        item.slug = availableSlug(item.slug || slugify(title) || id, item);
      }
      if (old && (old.title !== title || old.content !== content || old.excerpt !== excerpt)) {
        item.history.push({ title, content });
      }

      items.set(id, item);
      return showItem(item);
    },

    get(id) {
      const item = findItem(id);
      return item && showItem(item);
    },

    trash(id) {
      const item = findItem(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return showItem(item);
    },

    restore(id) {
      const item = findItem(id);
      if (!item || item.status !== 'trashed') return null;
      item.status = 'draft';
      item.statusBeforeTrash = null;
      item.slug = item.slug.slice(0, -TRASH_SUFFIX.length);
      for (const comment of commentsOn(item)) {
        comment.status = comment.statusBeforeTrash ?? comment.status;
        comment.statusBeforeTrash = null;
      }
      return showItem(item);
    },

    erase(id) {
      const item = findItem(id);
      if (!item) return null;
      const result = showItem(item);
      for (const comment of commentsOn(item)) comments.delete(comment.id);
      items.delete(item.id);

      // Children move up a level, where their slug may already be in use.
      for (const child of items.values()) {
        if (child.parent !== item.id) continue;
        child.parent = item.parent;
        if (!isUnpublished(child.status) && child.status !== 'trashed') {
          child.slug = availableSlug(child.slug, child);
        }
      }
      return result;
    },

    list(options) {
      const { search, tag, page } = options ?? {};
      const query = parseSearch(search);
      const byTag = tag !== undefined && tag !== null && tag !== '';
      const wantedTag = byTag ? tagKey(tag) : null;

      const found = [];
      for (const item of items.values()) {
        if (item.type !== 'article' || statusOf(item) !== 'published') continue;
        if (byTag && !item.tags.includes(wantedTag)) continue;

        let rank = 0;
        if (query.active) {
          // A search must not reveal what a protected item says.
          if (item.password) continue;
          const title = fold(plainText(item.title));
          const texts = [title, fold(plainText(item.excerpt)), fold(plainText(item.content))];
          const contains = (word) => texts.some((text) => text.includes(word));
          if (!query.wanted.every(contains) || query.unwanted.some(contains)) continue;
          rank = query.wanted.every((word) => title.includes(word)) ? 0 : 1;
        } else if (!byTag) {
          rank = item.sticky ? 0 : 1;
        }
        found.push({ item, rank });
      }

      found.sort((a, b) => a.rank - b.rank
        || b.item.date - a.item.date
        || b.item.order - a.item.order);

      const number = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
      return found
        .slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE)
        .map(({ item }) => item.id);
    },

    can(user, action, item) {
      const target = findItem(item);
      return target !== null && allows(findUser(user), action, target);
    },

    comment(options) {
      const input = options ?? {};
      const item = findItem(input.item);
      if (!item || item.type === 'page') return null;

      const isVisitor = input.user === undefined || input.user === null;
      const user = findUser(input.user);
      if (!isVisitor && !user) return null;

      const status = statusOf(item);
      if (status !== 'published' && status !== 'private') return null;
      if (!allows(user, 'read', item)) return null;
      if (item.password && !allows(user, 'edit', item)) return null;

      const text = cleanComment(toText(input.text));
      if (!plainText(text)) return null;

      let parent = null;
      if (input.parent !== undefined && input.parent !== null) {
        parent = findComment(input.parent);
        if (!parent || parent.item !== item.id || parent.status !== 'approved') return null;
      }

      let name = null;
      let email = null;
      const time = now();
      if (isVisitor) {
        name = plainText(toText(input.name));
        email = toText(input.email).trim().toLowerCase();
        if (!name || !isEmail(email)) return null;
        const last = lastVisitorComment.get(email);
        if (last !== undefined && time - last < COMMENT_INTERVAL) return null;
        lastVisitorComment.set(email, time);
      }

      lastCommentId += 1;
      const comment = {
        id: String(lastCommentId),
        item: item.id,
        user: user?.id ?? null,
        name,
        email,
        text,
        status: initialCommentStatus(item, user, name, email, text),
        statusBeforeTrash: null,
        parent: parent?.id ?? null,
      };
      comments.set(comment.id, comment);
      return showComment(comment);
    },

    moderate(commentId, status) {
      const comment = findComment(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      // Comments on a trashed item stay as they are until it is restored.
      if (findItem(comment.item).status === 'trashed') return null;
      comment.status = status;
      return showComment(comment);
    },

    getComment(id) {
      const comment = findComment(id);
      return comment && showComment(comment);
    },

    tag(name) {
      const key = tagKey(name);
      const tag = tags.get(key);
      if (!tag) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.type === 'article' && item.tags.includes(key) && statusOf(item) === 'published') {
          count += 1;
        }
      }
      return { name: tag.name, slug: tag.slug, count };
    },

    history(id) {
      const item = findItem(id);
      return item && item.history.map((entry) => ({ ...entry }));
    },

    summary(id) {
      const item = findItem(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;
      const excerpt = plainText(item.excerpt);
      if (excerpt) return excerpt;
      const words = plainText(item.content).split(' ');
      const start = words.slice(0, SUMMARY_WORDS).join(' ');
      return words.length > SUMMARY_WORDS ? `${start} […]` : start;
    },
  };
}
```

These are the choices I made where the definition was open:

**Saving and scheduling**
- **Who is saving:** `save` isn't told who is saving, so script removal depends on the role of the item's author. It also removes inline event handlers and `javascript:` URLs.
- **Scheduling:** the date decides. A published item with a future date is scheduled, and becomes published when that time arrives. A draft's date floats until it is published, unless you set one.
- **Trashed items:** these must be restored before they can be saved again.

**Slugs and structure**
- **Slugs:** duplicates get `-2`, `-3` and so on. Articles are unique among articles, and pages among pages with the same parent. Drafts don't reserve a slug.
- **Erasing a parent:** its children move up to its own parent.

**Users and permissions**
- **Removing a user:** without `giveTo`, their items go to the trash rather than being erased.
- **Editing and deleting:** authors can edit and delete their own articles. Contributors can do so only until the article is published or scheduled. Only editors and administrators manage pages.

**Comments**
- **Approval:** comments from editors, administrators and the item's author are approved at once. Anyone else is held until they have one approved comment, and any comment with two or more links is held.
- **Where comments are accepted:** only on published items, or private ones the user can read. Password-protected items take comments only from people who can edit them.

**Lists**
- **Order and paging:** there are 10 articles per page, newest first. Sticky articles lead the main list, but not search or tag results.
- **Search:** every word must match, and quoted phrases work. Password-protected items are left out of search results.

All IDs are strings.