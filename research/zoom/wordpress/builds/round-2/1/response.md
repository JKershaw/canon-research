This module follows the rules as written. I haven't run it.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);

/** Statuses in which an item has no address or fixed date yet. */
const UNFINISHED = new Set(['draft', 'pending']);
/** Statuses a contributor can no longer touch, even on their own item. */
const LIVE = new Set(['published', 'scheduled', 'private']);

const RESERVED_SLUGS = new Set(['feed', 'rss', 'rss2', 'rdf', 'atom', 'embed']);
const TRASH_SUFFIX = '__trashed';
const MAX_SLUG_LENGTH = 200;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';
const COMMENT_INTERVAL = 15_000;
const LINKS_BEFORE_HOLDING = 2;

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

/** Tags allowed in comments, with the attributes each may carry. */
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
const URL_ATTRIBUTES = new Set(['href', 'cite']);
const COMMENT_SCHEMES = new Set(['http', 'https', 'mailto']);

/** Tags that separate words when markup is turned into plain text. */
const BLOCK_TAGS = new Set((
  'address article aside blockquote br dd div dl dt figcaption figure footer ' +
  'h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tbody td ' +
  'tfoot th thead tr ul'
).split(' '));

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  colon: ':', tab: '\t', newline: '\n', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™',
};

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi, (whole, hex, dec, name) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(ENTITIES, key) ? ENTITIES[key] : whole;
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

/**
 * Reads the tag starting at `start` the way a browser would, so that quotes
 * and stray characters cannot hide where it really ends. Returns null when
 * there is no complete tag there.
 */
function readTag(html, start) {
  const opening = /<(\/?)([a-z][^\t\n\f\r \/><]*)/iy;
  opening.lastIndex = start;
  const match = opening.exec(html);
  if (!match) return null;

  let pos = opening.lastIndex;
  if (html[pos] === '<') return null;

  const attribute =
    /([^\t\n\f\r \/>][^\t\n\f\r \/>=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|(?![\t\n\f\r "'])([^\t\n\f\r >]*)))?/y;
  const equals = /[\t\n\f\r ]*=/y;
  const attrs = [];

  for (;;) {
    while (pos < html.length && ' \t\n\f\r/'.includes(html[pos])) pos++;
    if (pos >= html.length) return null;
    if (html[pos] === '>') {
      const end = pos + 1;
      return {
        kind: 'tag',
        closing: match[1] === '/',
        name: match[2].toLowerCase(),
        attrs,
        raw: html.slice(start, end),
        end,
      };
    }
    attribute.lastIndex = pos;
    const found = attribute.exec(html);
    if (!found) return null;
    pos = attribute.lastIndex;
    const value = found[2] ?? found[3] ?? found[4] ?? null;
    if (value === null) {
      // An equals sign with no readable value means a quote is never closed.
      equals.lastIndex = pos;
      if (equals.test(html)) return null;
    }
    attrs.push({ name: found[1].toLowerCase(), value });
  }
}

function readMarkupComment(html, start) {
  const pattern =
    /<!--(?:-?>|[\s\S]*?(?:--!?>|$))|<[!?][^>]*>|<\/(?![a-z])[^>]*>/iy;
  pattern.lastIndex = start;
  const match = pattern.exec(html);
  return match && { kind: 'comment', raw: match[0], end: pattern.lastIndex };
}

/**
 * Splits markup into text, tags, comments and loose "<" characters.
 * Elements named in `dropped` are skipped together with their contents.
 */
function* tokens(html, dropped = ['script']) {
  const lastClose = html.lastIndexOf('>');
  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      yield { kind: 'text', raw: html.slice(pos) };
      return;
    }
    if (lt > pos) yield { kind: 'text', raw: html.slice(pos, lt) };

    const token = lt < lastClose ? readTag(html, lt) ?? readMarkupComment(html, lt) : null;
    if (!token) {
      yield { kind: 'loose', raw: '<', next: html[lt + 1] ?? '' };
      pos = lt + 1;
      continue;
    }
    pos = token.end;
    if (token.kind === 'tag' && dropped.includes(token.name)) {
      if (!token.closing) pos = endOfElement(html, token.name, pos);
      continue;
    }
    yield token;
  }
}

function endOfElement(html, name, from) {
  const closing = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
  closing.lastIndex = from;
  const match = closing.exec(html);
  if (!match) return html.length;
  return readTag(html, match.index)?.end ?? html.length;
}

/** A loose "<" is escaped if removing what follows could turn it into a tag. */
function looseBracket(token) {
  return /[\s\d=]/.test(token.next) ? '<' : '&lt;';
}

function writeTag(name, attrs, selfClosing = false) {
  const written = attrs.map(({ name: key, value }) => {
    if (value === null) return ` ${key}`;
    const safe = value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return ` ${key}="${safe}"`;
  });
  return `<${name}${written.join('')}${selfClosing ? ' /' : ''}>`;
}

/** An attribute value as a browser would see it when using it as a URL. */
function asUrl(value) {
  return decodeEntities(value).replace(/[\u0000-\u0020]+/g, '');
}

function isScriptAttribute({ name, value }) {
  if (name.startsWith('on') || name === 'srcdoc' || name.includes('<')) return true;
  return value !== null && /(?:^|;)(?:javascript:|vbscript:|data:(?!image\/))/i.test(asUrl(value));
}

/** Removes everything that can run as script and leaves other markup alone. */
function removeScripts(html) {
  let out = '';
  for (const token of tokens(html)) {
    if (token.kind === 'text') {
      out += token.raw;
    } else if (token.kind === 'loose') {
      out += looseBracket(token);
    } else if (token.kind === 'comment') {
      // Tags hidden in a comment can come alive inside elements such as <style>.
      if (!token.raw.includes('<', 1)) out += token.raw;
    } else if (token.closing) {
      out += token.attrs.length ? `</${token.name}>` : token.raw;
    } else {
      const kept = token.attrs.filter((attr) => !isScriptAttribute(attr));
      const untouched =
        kept.length === token.attrs.length &&
        kept.every(({ value }) => value === null || !/[<>]/.test(value));
      out += untouched ? token.raw : writeTag(token.name, kept, token.raw.endsWith('/>'));
    }
  }
  return out;
}

function isAllowedInComment(tag, { name, value }) {
  if (value === null || !COMMENT_TAGS.get(tag).includes(name)) return false;
  if (!URL_ATTRIBUTES.has(name)) return true;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(asUrl(value));
  return !scheme || COMMENT_SCHEMES.has(scheme[1].toLowerCase());
}

function cleanComment(html) {
  let out = '';
  for (const token of tokens(html)) {
    if (token.kind === 'text') {
      out += token.raw;
    } else if (token.kind === 'loose') {
      out += looseBracket(token);
    } else if (token.kind === 'tag' && COMMENT_TAGS.has(token.name)) {
      out += token.closing
        ? `</${token.name}>`
        : writeTag(token.name, token.attrs.filter((attr) => isAllowedInComment(token.name, attr)));
    }
  }
  return out.trim();
}

/** Markup as readable text, on one line. */
function plainText(html) {
  let out = '';
  for (const token of tokens(html, ['script', 'style'])) {
    if (token.kind === 'text' || token.kind === 'loose') out += token.raw;
    else if (token.kind === 'tag' && BLOCK_TAGS.has(token.name)) out += ' ';
  }
  return decodeEntities(out).replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Words and slugs
// ---------------------------------------------------------------------------

const LETTERS = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', þ: 'th', ł: 'l', ı: 'i',
};

/** Lower case, with accents taken off Latin letters only. */
function fold(text) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .replace(/[ßæœøđðþłı]/g, (letter) => LETTERS[letter]);
}

function shorten(slug, length) {
  return [...slug].slice(0, length).join('').replace(/-+$/, '');
}

/** Returns an empty string when nothing usable is left. */
function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/[\s./\u2010-\u2015-]+/gu, '-')
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-/, '');
  return /[\p{L}\p{N}]/u.test(slug) ? shorten(slug, MAX_SLUG_LENGTH) : '';
}

/** Adds -2, -3 and so on until the slug is free. */
function uniqueSlug(slug, isTaken) {
  let candidate = slug;
  for (let n = 2; RESERVED_SLUGS.has(candidate) || isTaken(candidate); n++) {
    const suffix = `-${n}`;
    candidate = shorten(slug, MAX_SLUG_LENGTH - suffix.length) + suffix;
  }
  return candidate;
}

/** Splits a search into wanted and unwanted terms. Quotes make a phrase. */
function parseSearch(search) {
  const wanted = [];
  const unwanted = [];
  for (const [whole, minus, phrase] of search.matchAll(/(-?)"([^"]*)"|\S+/g)) {
    let word = phrase;
    let exclude = minus === '-';
    if (phrase === undefined) {
      exclude = whole.startsWith('-');
      word = (exclude ? whole.slice(1) : whole).replace(/"/g, '');
    }
    word = fold(word).replace(/\s+/g, ' ').trim();
    if (word) (exclude ? unwanted : wanted).push(word);
  }
  return { wanted, unwanted };
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

const asObject = (value) => (value !== null && typeof value === 'object' ? value : {});

/** Text input as a string, or undefined if it is not text at all. */
function asText(value) {
  if (value === null) return '';
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : undefined;
}

function isEmail(text) {
  return (
    text.length <= 254 &&
    /^[^\s@<>()[\]\\,;:"]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u.test(text) &&
    !/^\.|\.\.|\.@/.test(text)
  );
}

// ---------------------------------------------------------------------------
// Site
// ---------------------------------------------------------------------------

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // folded name -> { name, slug }
  const lastCommentAt = new Map(); // visitor email -> time
  let nextUserId = 1;
  let nextItemId = 1;
  let nextCommentId = 1;

  /** Publishes scheduled items whose time has come. */
  function publishDue() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
    return time;
  }

  // --- Views -------------------------------------------------------------

  function viewItem(item) {
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      content: item.content,
      slug: item.status === 'trashed' ? item.slug + TRASH_SUFFIX : item.slug,
      status: item.status,
      date: item.date,
      author: item.author,
      parent: item.parent,
      tags: item.tags.map((key) => tags.get(key).name),
      comments: item.thread.filter(({ status }) => status === 'approved').length,
    };
  }

  function viewComment({ id, item, text, status, parent }) {
    return { id, item, text, status, parent };
  }

  // --- Permissions -------------------------------------------------------

  function mayEdit(user, item) {
    if (!user) return false;
    if (user.role === 'administrator' || user.role === 'editor') return true;
    if (item.type === 'page' || item.author !== user.id) return false;
    if (user.role === 'author') return true;
    const status = item.status === 'trashed' ? item.statusBeforeTrash : item.status;
    return user.role === 'contributor' && !LIVE.has(status);
  }

  function mayRead(user, item) {
    if (item.status === 'published') return true;
    return Boolean(user) && (item.author === user.id || mayEdit(user, item));
  }

  const mayPublish = (user) =>
    Boolean(user) && ['administrator', 'editor', 'author'].includes(user.role);

  // --- Helpers for items -------------------------------------------------

  /** Items in the trash do not hold on to their slugs. */
  function freeSlug(slug, ownId) {
    return uniqueSlug(slug, (candidate) => {
      for (const item of items.values()) {
        if (item.id !== ownId && item.status !== 'trashed' && item.slug === candidate) return true;
      }
      return false;
    });
  }

  function isWithin(id, ancestorId) {
    for (let at = id; at !== null; at = items.get(at)?.parent ?? null) {
      if (at === ancestorId) return true;
    }
    return false;
  }

  const tagKey = (name) => name.toLowerCase();

  function registerTag(name) {
    const key = tagKey(name);
    if (!tags.has(key)) {
      const slug = uniqueSlug(slugify(name) || String(tags.size + 1), (candidate) =>
        [...tags.values()].some((tag) => tag.slug === candidate));
      tags.set(key, { name, slug });
    }
    return key;
  }

  function moveToTrash(item) {
    item.statusBeforeTrash = item.status;
    item.status = 'trashed';
    for (const comment of item.thread) {
      comment.statusBeforeTrash = comment.status;
      comment.status = 'trashed';
    }
  }

  function restoreComments(item) {
    for (const comment of item.thread) {
      comment.status = comment.statusBeforeTrash;
      comment.statusBeforeTrash = null;
    }
  }

  // --- Users -------------------------------------------------------------

  function addUser(input) {
    const { role } = asObject(input);
    if (!ROLES.has(role)) return null;
    const user = { id: nextUserId++, role };
    users.set(user.id, user);
    return { ...user };
  }

  /** Without someone to give them to, the user's items go to the trash. */
  function removeUser(id, options) {
    const giveTo = asObject(options).giveTo ?? null;
    if (!users.has(id)) return null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;

    publishDue();
    for (const item of items.values()) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (item.status !== 'trashed') moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  // --- Items -------------------------------------------------------------

  function save(input) {
    const fields = asObject(input);
    const time = publishDue();
    const isUpdate = fields.id !== undefined && fields.id !== null;
    const existing = isUpdate ? items.get(fields.id) : null;
    if (isUpdate && !existing) return null;

    const next = existing
      ? { ...existing }
      : {
          id: nextItemId,
          type: 'article',
          title: '',
          content: '',
          excerpt: '',
          slug: '',
          status: 'draft',
          statusBeforeTrash: null,
          date: time,
          dateFixed: false, // an unfinished item takes its date when published
          author: null,
          parent: null,
          tags: [],
          sticky: false,
          password: '',
          thread: [],
          history: [],
        };

    for (const key of ['title', 'content', 'excerpt', 'password']) {
      if (fields[key] === undefined) continue;
      const text = asText(fields[key]);
      if (text === undefined) return null;
      next[key] = text;
    }

    if (fields.type !== undefined) {
      if (!TYPES.has(fields.type)) return null;
      next.type = fields.type;
    }

    if (fields.author !== undefined && fields.author !== existing?.author) {
      if (!users.has(fields.author)) return null;
      next.author = fields.author;
    }
    if (next.author === null) return null;

    const role = users.get(next.author)?.role;
    if (role !== 'administrator' && role !== 'editor') {
      for (const key of ['title', 'content', 'excerpt']) next[key] = removeScripts(next[key]);
    }
    if (![next.title, next.content, next.excerpt].some((text) => text.trim())) return null;

    if (fields.parent !== undefined) {
      const usable = items.has(fields.parent) && !(existing && isWithin(fields.parent, next.id));
      next.parent = usable ? fields.parent : null;
    }

    if (fields.sticky !== undefined) next.sticky = Boolean(fields.sticky);

    let tagNames = null;
    if (fields.tags !== undefined) {
      const given = fields.tags ?? [];
      if (!Array.isArray(given)) return null;
      const texts = Array.from(given, asText);
      if (texts.includes(undefined)) return null;
      tagNames = texts.map(plainText).filter(Boolean);
    }

    if (fields.date !== undefined && fields.date !== null) {
      if (!Number.isFinite(fields.date)) return null;
      // Saving back an unchanged date is not the same as choosing one.
      if (!existing || fields.date !== existing.date) next.dateFixed = true;
      next.date = fields.date;
    }

    if (fields.status !== undefined && !STATUSES.has(fields.status)) return null;
    const wasTrashed = existing?.status === 'trashed';
    const wanted = fields.status ?? next.status;
    const entersTrash = wanted === 'trashed' && !wasTrashed;
    const leavesTrash = wanted !== 'trashed' && wasTrashed;
    if (!entersTrash) next.status = wanted;
    if (leavesTrash) next.statusBeforeTrash = null;

    if (LIVE.has(next.status)) {
      if (!next.dateFixed) {
        next.date = time;
        next.dateFixed = true;
      }
      if (next.status !== 'private') {
        next.status = next.date > time ? 'scheduled' : 'published';
      }
    }

    if (fields.slug !== undefined) {
      let slug = asText(fields.slug);
      if (slug === undefined) return null;
      if (wasTrashed && slug.endsWith(TRASH_SUFFIX)) slug = slug.slice(0, -TRASH_SUFFIX.length);
      next.slug = slugify(slug);
    }
    if (!next.slug && LIVE.has(next.status)) {
      next.slug = slugify(next.title) || String(next.id);
    }
    if (next.slug && next.status !== 'trashed') next.slug = freeSlug(next.slug, next.id);

    // Nothing is refused from here on.
    if (tagNames) next.tags = [...new Set(tagNames.map(registerTag))];

    let item = next;
    if (existing) {
      const changed = ['title', 'content', 'excerpt'].some((key) => existing[key] !== next[key]);
      item = Object.assign(existing, next);
      if (changed) item.history.push({ title: item.title, content: item.content });
    } else {
      nextItemId++;
      items.set(item.id, item);
    }
    if (leavesTrash) restoreComments(item);
    if (entersTrash) moveToTrash(item);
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

  function restore(id) {
    publishDue();
    const item = items.get(id);
    if (!item || item.status !== 'trashed') return null;
    // The slug may have been taken while the item was in the trash.
    if (item.slug) item.slug = freeSlug(item.slug, item.id);
    item.status = 'draft';
    item.statusBeforeTrash = null;
    restoreComments(item);
    return viewItem(item);
  }

  /** Children of an erased item move up to its parent. */
  function erase(id) {
    publishDue();
    const item = items.get(id);
    if (!item) return null;
    const last = viewItem(item);
    for (const other of items.values()) {
      if (other.parent === id) other.parent = item.parent;
    }
    for (const comment of item.thread) comments.delete(comment.id);
    items.delete(id);
    return last;
  }

  function list(options) {
    const { search, tag: tagName, page } = asObject(options);
    publishDue();

    let found = [...items.values()].filter(
      (item) => item.type === 'article' && item.status === 'published');
    const newestFirst = (a, b) => b.date - a.date || b.id - a.id;
    let order = (a, b) => Number(b.sticky) - Number(a.sticky) || newestFirst(a, b);

    const wantedTag = plainText(asText(tagName ?? '') ?? '');
    if (wantedTag) {
      let key = tagKey(wantedTag);
      if (!tags.has(key)) key = [...tags].find(([, { slug }]) => slug === wantedTag)?.[0];
      found = found.filter((item) => item.tags.includes(key));
      order = newestFirst;
    }

    const { wanted, unwanted } = parseSearch(asText(search ?? '') ?? '');
    if (wanted.length || unwanted.length) {
      const inTitle = new Set();
      found = found.filter((item) => {
        // Finding a protected item would give away what it says.
        if (item.password) return false;
        const title = fold(plainText(item.title));
        const texts = [title, fold(plainText(item.content)), fold(plainText(item.excerpt))];
        const contains = (word) => texts.some((text) => text.includes(word));
        if (!wanted.every(contains) || unwanted.some(contains)) return false;
        if (wanted.every((word) => title.includes(word))) inTitle.add(item);
        return true;
      });
      order = (a, b) => Number(inTitle.has(b)) - Number(inTitle.has(a)) || newestFirst(a, b);
    }

    const number = Math.floor(Number(asText(page ?? 1)));
    const start = (number >= 1 ? number - 1 : 0) * PAGE_SIZE;
    return found.sort(order).slice(start, start + PAGE_SIZE).map(({ id }) => id);
  }

  function can(userId, action, itemId) {
    publishDue();
    const isVisitor = userId === null || userId === undefined;
    const user = isVisitor ? null : users.get(userId);
    if (user === undefined) return false;
    if (action === 'publish') return mayPublish(user);

    const item = items.get(itemId);
    if (!item) return false;
    if (action === 'read') return mayRead(user, item);
    if (action === 'edit' || action === 'delete') return mayEdit(user, item);
    return false;
  }

  // --- Comments ----------------------------------------------------------

  /**
   * Editors, administrators and the item's author are trusted. Anyone else is
   * held until they have a comment approved, or if they post several links.
   */
  function firstStatus(item, user, name, email, text) {
    if (user && (mayEdit(user, item) || user.id === item.author)) return 'approved';
    const links = text.match(/<a [^>]*href=/g)?.length ?? 0;
    if (links >= LINKS_BEFORE_HOLDING) return 'held';
    for (const other of comments.values()) {
      if (other.status !== 'approved') continue;
      const same = user
        ? other.user === user.id
        : other.user === null && other.email === email && other.name === name;
      if (same) return 'approved';
    }
    return 'held';
  }

  function comment(input) {
    const fields = asObject(input);
    const time = publishDue();
    const item = items.get(fields.item);
    if (!item || item.type === 'page') return null;
    if (item.status !== 'published' && item.status !== 'private') return null;

    const isVisitor = fields.user === undefined || fields.user === null;
    const user = isVisitor ? null : users.get(fields.user);
    if (user === undefined || !mayRead(user, item)) return null;
    if (item.password && !mayEdit(user, item)) return null;

    let name = '';
    let email = '';
    if (isVisitor) {
      name = plainText(asText(fields.name ?? '') ?? '');
      email = (asText(fields.email ?? '') ?? '').trim().toLowerCase();
      if (!name || !isEmail(email)) return null;
      if (lastCommentAt.has(email) && time - lastCommentAt.get(email) < COMMENT_INTERVAL) {
        return null;
      }
    }

    const text = cleanComment(asText(fields.text ?? '') ?? '');
    if (!plainText(text)) return null;

    const parent = fields.parent ?? null;
    if (parent !== null) {
      const replyTo = comments.get(parent);
      if (!replyTo || replyTo.item !== item.id || replyTo.status !== 'approved') return null;
    }

    const created = {
      id: nextCommentId++,
      item: item.id,
      user: user ? user.id : null,
      name,
      email,
      text,
      status: firstStatus(item, user, name, email, text),
      statusBeforeTrash: null,
      parent,
    };
    comments.set(created.id, created);
    item.thread.push(created);
    if (isVisitor) lastCommentAt.set(email, time);
    return viewComment(created);
  }

  /** Comments on an item in the trash stay as they are until it is restored. */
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

  // --- Tags, history and summaries ----------------------------------------

  /** The count covers the articles a visitor can find under the tag. */
  function tag(name) {
    publishDue();
    const key = tagKey(plainText(asText(name ?? '') ?? ''));
    const found = tags.get(key);
    if (!found) return null;
    let count = 0;
    for (const item of items.values()) {
      if (item.type === 'article' && item.status === 'published' && item.tags.includes(key)) count++;
    }
    return { name: found.name, slug: found.slug, count };
  }

  function history(id) {
    const item = items.get(id);
    return item ? item.history.map((entry) => ({ ...entry })) : null;
  }

  function summary(id) {
    const item = items.get(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    const excerpt = plainText(item.excerpt);
    if (excerpt) return excerpt;
    const words = plainText(item.content).split(' ');
    const start = words.slice(0, SUMMARY_WORDS).join(' ');
    return words.length > SUMMARY_WORDS ? `${start} […]` : start;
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

These are the main choices I made where the definition was open:

**Items**
- **Script removal:** `save` doesn't say who is saving, so it goes by the role of the item's author. It also strips event-handler attributes, `srcdoc` and `javascript:`-style URLs.
- **Slugs:** They are unique across articles and pages, with `-2`, `-3` and so on added to clashes. An item in the trash gives up its slug, so on restore it may come back with a number.
- **Dates:** A published item with a future date becomes scheduled, and goes live when its time arrives. A draft with no chosen date gets its date when it is published.
- **Removing a user:** Without `giveTo`, their items go to the trash rather than being erased.
- **Erasing a parent:** Its children move up to the erased item's own parent.

**Lists and permissions**
- **Lists:** There are 10 items per page, newest first. Sticky items lead the main list only, not tag or search results.
- **Search:** Password-protected items are left out, since finding one would reveal its content.
- **Permissions:** Authors and contributors can edit or delete only their own articles, not pages. Contributors lose that once the item is published, scheduled or private.

**Comments**
- **Approval:** Comments from editors, administrators and the item's author are approved at once. Anyone else is held until they have had a comment approved, or if a comment has two or more links.
- **15-second limit:** Visitors are recognised by email address.
- **Where comments are allowed:** Items must be published or private, and the commenter must be able to read them. On a password-protected item, only people who can edit it may comment.