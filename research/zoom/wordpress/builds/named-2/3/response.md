This is the complete module. I haven't run it or tested it.

```js
const MINUTE = 60_000;
const DAY = 86_400_000;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const TRASH_DAYS = 30;
const FLOOD_MS = 15_000;
const MAX_LINKS = 2;
const MAX_SLUG = 200;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';

const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TRUSTED = new Set(['administrator', 'editor']);
const PUBLISHERS = new Set(['administrator', 'editor', 'author']);
const TYPES = new Set(['article', 'page']);
const ITEM_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);

const words = (s) => s.trim().split(/\s+/);

const STOPWORDS = new Set(words(`about an are as at be by com for from how in is it of on or that
  the this to was what when where who will with www`));

/* ---------------------------------------------------------------- text --- */

function str(value) {
  if (typeof value === 'string') return value;
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
}

/** Case- and accent-insensitive form, used for matching. */
function fold(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sbquo: '‚',
  bdquo: '„', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', bull: '•',
  middot: '·', times: '×', divide: '÷', deg: '°', euro: '€', pound: '£', yen: '¥',
  cent: '¢', sect: '§', para: '¶', shy: '\u00ad', eacute: 'é', egrave: 'è', agrave: 'à',
  ccedil: 'ç', ntilde: 'ñ', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß',
  colon: ':', Tab: '\t', NewLine: '\n',
};

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi, (whole, hex, dec, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : '';
  });
}

/* ---------------------------------------------------------------- HTML --- */

const COMMENT_TAGS = new Map([
  ['a', new Set(['href', 'title'])],
  ['abbr', new Set(['title'])],
  ['blockquote', new Set(['cite'])],
  ['del', new Set(['datetime'])],
  ['q', new Set(['cite'])],
  ...['b', 'cite', 'code', 'em', 'i', 's', 'strike', 'strong'].map((t) => [t, new Set()]),
]);

const POST_ATTRS = new Set(words(`class id style title role dir lang xml:lang hidden align href
  rel rev name target download src srcset sizes alt border height width hspace vspace longdesc
  usemap loading decoding fetchpriority cite datetime valign bgcolor cellpadding cellspacing
  rules summary abbr axis char charoff colspan headers nowrap rowspan scope span start type
  reversed value controls loop muted poster preload autoplay playsinline kind srclang label
  default open color face size clear noshade disabled for cols rows readonly shape coords`));

const POST_TAGS = new Map(words(`a abbr acronym address area article aside audio b bdo big
  blockquote br button caption cite code col colgroup dd del details dfn div dl dt em fieldset
  figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label legend li
  main map mark menu nav ol p pre q rb rp rt rtc ruby s samp section small source span strike
  strong sub summary sup table tbody td textarea tfoot th thead tr track tt u ul var video`)
  .map((tag) => [tag, POST_ATTRS]));

const BLOCK_TAGS = new Set(words(`address article aside blockquote br caption dd details div dl
  dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main
  menu nav ol p pre section summary table tbody td tfoot th thead tr ul`));

const URL_ATTRS = new Set(['href', 'src', 'cite', 'poster', 'longdesc']);
const PROTOCOLS = new Set(words(`http https ftp ftps mailto news irc irc6 ircs gopher nntp feed
  telnet mms rtsp sms svn tel fax xmpp webcal urn`));

function safeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0\u00ad\u200b-\u200f]/g, '');
  const scheme = /^([^:/?#]*):/.exec(url);
  return !scheme || PROTOCOLS.has(scheme[1].toLowerCase());
}

function safeStyle(value) {
  return !/expression|javascript:|behavior|-moz-binding|[\\<]|\/\*/i.test(decodeEntities(value));
}

/** Index of the ">" ending the tag, honouring quoted attribute values; -1 if none. */
function tagEnd(html, from) {
  let quote = '';
  let previous = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if ((c === '"' || c === "'") && previous === '=') {
      quote = c;
    } else if (c === '>') {
      return i;
    }
    if (!/\s/.test(c)) previous = c;
  }
  return html.indexOf('>', from);
}

function cleanAttributes(source, allowed) {
  const pattern = /([^\s=\/>"'<]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const seen = new Set();
  let out = '';
  for (const [, rawName, double, single, bare] of source.matchAll(pattern)) {
    const name = rawName.toLowerCase();
    const permitted = allowed.has(name)
      || (allowed === POST_ATTRS && /^(?:aria|data)-[a-z0-9_.-]+$/.test(name));
    if (!permitted || seen.has(name)) continue;
    const value = double ?? single ?? bare;
    if (value !== undefined) {
      if (URL_ATTRS.has(name) && !safeUrl(value)) continue;
      if (name === 'style' && !safeStyle(value)) continue;
    }
    seen.add(name);
    out += value === undefined
      ? ` ${name}`
      : ` ${name}="${value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`;
  }
  return out;
}

/**
 * Rebuilds HTML from an allow list. Disallowed tags go and their text stays,
 * except for the elements in `drop`, which go contents and all.
 */
function filterHtml(html, {
  tags = new Map(), keepComments = false, drop = ['script'], rel = '', gaps = false,
} = {}) {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);

    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      if (close < 0) {
        out += '&lt;';
        i = lt + 1;
      } else {
        // Without angle brackets inside, nothing can end the comment early.
        if (keepComments) out += `<!--${html.slice(lt + 4, close).replace(/[<>]/g, '')}-->`;
        i = close + 3;
      }
      continue;
    }

    const open = /^<(\/?)([a-z][^\s\/>]*)/i.exec(html.slice(lt, lt + 100));
    if (!open) {
      // A "<" that could join up with later text to form a tag must be escaped.
      out += /[\s\d=]/.test(html[lt + 1] ?? '') ? '<' : '&lt;';
      i = lt + 1;
      continue;
    }

    const closing = open[1] === '/';
    const name = open[2].toLowerCase();
    const attrsFrom = lt + open[0].length;
    const end = tagEnd(html, attrsFrom);

    if (!closing && drop.includes(name)) {
      if (end < 0) break;
      const finder = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
      finder.lastIndex = end + 1;
      const match = finder.exec(html);
      const after = match ? html.indexOf('>', match.index) : -1;
      if (after < 0) break;
      i = after + 1;
      continue;
    }
    if (end < 0) {
      out += '&lt;';
      i = lt + 1;
      continue;
    }

    const allowed = tags.get(name);
    if (allowed && closing) {
      out += `</${name}>`;
    } else if (allowed) {
      const source = html.slice(attrsFrom, end);
      const attributes = cleanAttributes(source, allowed);
      const link = rel && name === 'a' && /\shref=/.test(attributes) ? ` rel="${rel}"` : '';
      out += `<${name}${attributes}${link}${/(?:^|[\s"'])\/$/.test(source) ? ' /' : ''}>`;
    } else if (gaps && BLOCK_TAGS.has(name)) {
      out += ' ';
    }
    i = end + 1;
  }
  return out;
}

const cleanTitle = (html) => filterHtml(html, { tags: COMMENT_TAGS });
const cleanBody = (html) => filterHtml(html, { tags: POST_TAGS, keepComments: true });
const cleanComment = (html) => filterHtml(html, { tags: COMMENT_TAGS, rel: 'nofollow ugc' });
const stripTags = (html, gaps = false) => filterHtml(html, { drop: ['script', 'style'], gaps });

/* --------------------------------------------------------------- slugs --- */

const LETTERS = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i', '×': 'x',
};

function cutSlug(slug, length) {
  return slug.slice(0, length).replace(/%[0-9a-f]?$/, '');
}

function slugify(text) {
  const plain = stripTags(text)
    .replace(/\p{Cs}/gu, '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/([a-z])[\u0300-\u036f]+/g, '$1')
    .normalize('NFC')
    .replace(/[ßæœøđðłþı×]/g, (c) => LETTERS[c])
    .replace(/&[a-z0-9#]+;/g, '')
    .replace(/[\u00a0\u2010-\u2015/.]/g, '-')
    .replace(/[\u0080-\u00bf\u02ca\u02cb\u200b-\u200f\u2018-\u2027\u2032\u2033\u2039\u203a\u2122\ufeff]/g, '')
    .replace(/%(?![0-9a-f]{2})/g, '')
    .replace(/[^\u0080-\u{10ffff}%a-z0-9_\s-]/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '');
  let slug = '';
  for (const c of plain) {
    const piece = c > '\u007f' ? encodeURIComponent(c).toLowerCase() : c;
    if (slug.length + piece.length > MAX_SLUG) break;
    slug += piece;
  }
  return cutSlug(slug, MAX_SLUG).replace(/-$/, '');
}

/* -------------------------------------------------------------- search --- */

function parseSearch(search) {
  const text = search.replace(/[\r\n]/g, '');
  const tokens = text.match(/".*?(?:"|$)|(?:(?<=[\t ",+])|^)[^\t ",+]+/g) ?? [];
  let terms = tokens
    .map((t) => t.replace(/^["' ]+|["' ]+$/g, ''))
    .filter((t) => t && !/^[a-z-]$/i.test(t) && !STOPWORDS.has(t.toLowerCase()));
  if (terms.length === 0 || terms.length > 9) terms = [text];
  const excluded = (t) => t.length > 1 && t.startsWith('-');
  return {
    include: terms.filter((t) => !excluded(t)).map(fold),
    exclude: terms.filter(excluded).map((t) => fold(t.slice(1))),
    sentence: /(?:\s|^)-/.test(text) ? null : fold(text.trim()),
    several: tokens.length > 1,
  };
}

/** Relevance of an item, lower being better, or null when it does not match. */
function searchRank(item, query) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const found = (t) => title.includes(t) || excerpt.includes(t) || content.includes(t);
  if (!query.include.every(found) || query.exclude.some(found)) return null;

  const inTitle = (t) => title.includes(t);
  if (query.include.length === 0) return 0;
  if (!query.several) return inTitle(query.include[0]) ? 0 : 1;
  const { sentence } = query;
  if (sentence !== null && title.includes(sentence)) return 1;
  if (query.include.length < 7) {
    if (query.include.every(inTitle)) return 2;
    if (query.include.some(inTitle)) return 3;
  }
  if (sentence !== null && excerpt.includes(sentence)) return 4;
  if (sentence !== null && content.includes(sentence)) return 5;
  return 6;
}

/* ------------------------------------------------------------ comments --- */

/** Counts links, including bare addresses that would be made clickable. */
function countLinks(html) {
  const anchors = html.match(/<a [^>]*href/gi)?.length ?? 0;
  const rest = html.replace(/<a [^>]*>[\s\S]*?(?:<\/a>|$)/gi, ' ').replace(/<[^>]*>/g, ' ');
  return anchors + (rest.match(/(?:https?|ftps?):\/\/[^\s<]+|\bwww\.[^\s<]+/gi)?.length ?? 0);
}

function validEmail(email) {
  return email.length >= 6 && email.length <= 100
    && /^[^\s@<>"(),:;]+@[^\s@.<>]+(?:\.[^\s@.<>]+)+$/.test(email);
}

/* ---------------------------------------------------------------- site --- */

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // folded name -> { name, slug }
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;

  const isUnfinished = (status) => status === 'draft' || status === 'pending';
  const commentsOn = (itemId) => [...comments.values()].filter((c) => c.item === itemId);
  const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

  /* ---- views ---- */

  function viewItem(item) {
    // Comments trashed along with their item still count as they did before.
    const shown = commentsOn(item.id).filter((c) => (c.before ?? c.status) === 'approved');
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
      tags: [...item.tags],
      comments: shown.length,
    };
  }

  const viewComment = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  /* ---- timed work ---- */

  /** Does whatever has fallen due: scheduled publishing and emptying the trash. */
  function catchUp() {
    const time = now();
    for (const item of [...items.values()]) {
      if (item.status === 'scheduled' && item.date <= time) {
        item.status = 'published';
      } else if (item.status === 'trashed' && time - item.trashedAt > TRASH_DAYS * DAY) {
        eraseItem(item);
      }
    }
    for (const comment of [...comments.values()]) {
      if (comment.trashedAt !== null && time - comment.trashedAt > TRASH_DAYS * DAY) {
        for (const reply of comments.values()) {
          if (reply.parent === comment.id) reply.parent = comment.parent;
        }
        comments.delete(comment.id);
      }
    }
    return time;
  }

  /* ---- items ---- */

  function uniqueSlug(slug, { id, type, parent }) {
    const taken = (candidate) => {
      if (RESERVED_SLUGS.has(candidate)) return true;
      if (type === 'page' && /^(?:page)?\d+$/.test(candidate)) return true;
      for (const other of items.values()) {
        if (other.id !== id && other.type === type && other.slug === candidate
          && (type !== 'page' || other.parent === parent)) return true;
      }
      return false;
    };
    let candidate = slug;
    for (let n = 2; taken(candidate); n++) {
      candidate = `${cutSlug(slug, MAX_SLUG - String(n).length - 1)}-${n}`;
    }
    return candidate;
  }

  function trashItem(item, time) {
    item.beforeTrash = item.status;
    item.wantedSlug = item.slug;
    item.status = 'trashed';
    item.trashedAt = time;
    // Frees the address for other items.
    if (item.slug) {
      item.slug = uniqueSlug(`${cutSlug(item.slug, MAX_SLUG - 9)}__trashed`, item);
    }
    for (const comment of commentsOn(item.id)) {
      comment.before = comment.status;
      comment.status = 'trashed';
    }
  }

  function eraseItem(item) {
    for (const comment of commentsOn(item.id)) comments.delete(comment.id);
    for (const child of items.values()) {
      if (child.parent === item.id) child.parent = item.parent;
    }
    items.delete(item.id);
  }

  /** True when making `parent` the parent of `id` would close a loop. */
  function makesLoop(id, parent) {
    const seen = new Set();
    for (let at = parent; at !== null && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  }

  /* ---- tags ---- */

  function findTag(name) {
    const key = fold(name.trim());
    if (!key) return null;
    return tags.get(key) ?? [...tags.values()].find((t) => t.slug === key) ?? null;
  }

  function useTags(input) {
    const list = Array.isArray(input) ? input : str(input).split(',');
    const names = new Set();
    for (const entry of list) {
      const name = stripTags(str(entry)).replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const key = fold(name);
      if (!tags.has(key)) {
        const base = slugify(name) || String(tags.size + 1);
        const used = new Set([...tags.values()].map((t) => t.slug));
        let slug = base;
        for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
        tags.set(key, { name, slug });
      }
      names.add(tags.get(key).name);
    }
    return [...names];
  }

  /* ---- permissions ---- */

  function canChange(userId, role, item) {
    if (TRUSTED.has(role)) return true;
    if (item.type === 'page' || item.author !== userId) return false;
    if (role === 'author') return true;
    const status = item.status === 'trashed' ? item.beforeTrash : item.status;
    return role === 'contributor' && status !== 'published' && status !== 'scheduled';
  }

  function allowed(userId, action, item) {
    const role = users.get(userId)?.role ?? null;
    switch (action) {
      case 'publish':
        return PUBLISHERS.has(role);
      case 'edit':
      case 'delete':
        return canChange(userId, role, item);
      case 'read':
        if (item.status === 'published' && !item.password) return true;
        return role !== null && (item.author === userId || canChange(userId, role, item));
      default:
        return false;
    }
  }

  /* ---- interface ---- */

  return {
    addUser(options) {
      const role = options?.role;
      if (!ROLES.has(role)) return null;
      const user = { id: ++lastUser, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      const time = catchUp();
      const giveTo = options?.giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status === 'trashed') eraseItem(item);
        else trashItem(item, time);
      }
      users.delete(id);
      return { id };
    },

    save(fields) {
      const time = catchUp();
      const input = fields ?? {};
      const existing = input.id == null ? null : items.get(input.id);
      if (existing === undefined || existing?.status === 'trashed') return null;

      const type = input.type ?? existing?.type ?? 'article';
      const requested = input.status ?? existing?.status ?? 'draft';
      if (!TYPES.has(type) || !ITEM_STATUSES.has(requested)) return null;
      const toTrash = requested === 'trashed';
      let status = toTrash ? existing?.status ?? 'draft' : requested;

      const author = input.author ?? existing?.author;
      if (!users.has(author) && (!existing || author !== existing.author)) return null;

      const text = (name) => (
        input[name] === undefined ? existing?.[name] ?? '' : str(input[name])
      );
      let title = text('title').trim();
      let content = text('content');
      let excerpt = text('excerpt');
      if (!TRUSTED.has(users.get(author)?.role)) {
        title = cleanTitle(title).trim();
        content = cleanBody(content);
        excerpt = cleanBody(excerpt);
      }
      if (!title && !content.trim() && !excerpt.trim()) return null;

      let date = existing?.date ?? time;
      let floating = existing ? existing.floating : true;
      if (input.date != null) {
        date = input.date instanceof Date ? input.date.getTime() : input.date;
        if (typeof date !== 'number' || !Number.isFinite(date)) return null;
        floating = false;
      } else if (floating) {
        // An unpublished item with no chosen date takes the date it is published.
        date = time;
      }
      if (status === 'published' && date - time >= MINUTE) status = 'scheduled';
      else if (status === 'scheduled' && date - time < MINUTE) status = 'published';
      floating = floating && isUnfinished(status);

      const id = existing?.id ?? lastItem + 1;
      let parent = null;
      if (type === 'page') {
        parent = (input.parent === undefined ? existing?.parent : input.parent) ?? null;
        if (parent !== null && parent !== id && items.get(parent)?.type !== 'page') return null;
        if (parent !== null && makesLoop(id, parent)) parent = null;
      }

      let slug = input.slug === undefined ? existing?.slug ?? '' : slugify(str(input.slug));
      if (!isUnfinished(status)) {
        slug = uniqueSlug(slug || slugify(title) || String(id), { id, type, parent });
      }

      let password = text('password');
      if (status === 'private') password = '';
      let sticky = input.sticky === undefined ? existing?.sticky ?? false : Boolean(input.sticky);
      if (type === 'page' || password || status === 'private') sticky = false;

      let itemTags = existing?.tags ?? [];
      if (type === 'page') itemTags = [];
      else if (input.tags !== undefined) itemTags = useTags(input.tags);

      const item = existing ?? { id, revisions: [] };
      const changed = existing && (existing.title !== title
        || existing.content !== content || existing.excerpt !== excerpt);
      Object.assign(item, {
        type, title, content, excerpt, slug, status, date, floating, author, parent,
        tags: itemTags, sticky, password,
      });
      if (changed) item.revisions.push({ title, content });
      if (!existing) {
        lastItem = id;
        items.set(id, item);
      }
      if (toTrash) trashItem(item, time);
      return viewItem(item);
    },

    get(id) {
      catchUp();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      const time = catchUp();
      const item = items.get(id);
      if (!item || item.status === 'trashed') return null;
      trashItem(item, time);
      return viewItem(item);
    },

    restore(id) {
      catchUp();
      const item = items.get(id);
      if (item?.status !== 'trashed') return null;
      // Restored items come back as drafts, so nothing goes public by surprise.
      item.status = 'draft';
      item.slug = item.wantedSlug;
      item.trashedAt = null;
      for (const comment of commentsOn(id)) {
        if (comment.before != null) comment.status = comment.before;
        comment.before = null;
      }
      return viewItem(item);
    },

    erase(id) {
      catchUp();
      const item = items.get(id);
      if (!item) return null;
      const view = viewItem(item);
      eraseItem(item);
      return view;
    },

    list(options) {
      catchUp();
      const search = str(options?.search).trim();
      const tagName = str(options?.tag).trim();
      const wanted = Math.floor(Number(str(options?.page)));
      const page = wanted >= 1 ? wanted : 1;

      let found = [...items.values()].filter((item) => item.status === 'published');
      if (tagName) {
        const tag = findTag(tagName);
        if (!tag) return [];
        found = found.filter((item) => item.tags.includes(tag.name));
      }
      if (search) {
        // Searching covers pages too, but never gives away protected items.
        const query = parseSearch(search);
        found = found
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: searchRank(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || newestFirst(a.item, b.item))
          .map(({ item }) => item);
      } else {
        found = found.filter((item) => item.type === 'article').sort(newestFirst);
      }

      let shown = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      if (page === 1 && !search && !tagName) {
        // Sticky articles lead the front page, in addition to its usual articles.
        shown = [...found.filter((i) => i.sticky), ...shown.filter((i) => !i.sticky)];
      }
      return shown.map((item) => item.id);
    },

    can(user, action, itemId) {
      catchUp();
      const item = items.get(itemId);
      return item ? allowed(user ?? null, action, item) : false;
    },

    comment(options) {
      const time = catchUp();
      const input = options ?? {};
      const item = items.get(input.item);
      // Pages are closed to comments, and protected items need their password first.
      if (!item || item.type === 'page' || item.password) return null;
      if (item.status !== 'published' && item.status !== 'private') return null;

      const user = input.user ?? null;
      if (user !== null && !users.has(user)) return null;
      if (!allowed(user, 'read', item)) return null;

      let name = '';
      let email = '';
      if (user === null) {
        name = stripTags(str(input.name)).replace(/\s+/g, ' ').trim();
        email = str(input.email).trim();
        if (!name || name.length > 245 || !validEmail(email)) return null;
      }

      const text = cleanComment(str(input.text)).trim();
      if (!text || Buffer.byteLength(text) > 65_525) return null;

      const parent = input.parent ?? null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (target?.item !== item.id || target.status !== 'approved') return null;
      }

      const sameName = (c) => c.user === null && fold(c.name) === fold(name);
      const sameEmail = (c) => c.user === null && fold(c.email) === fold(email);
      const all = [...comments.values()];
      const moderator = TRUSTED.has(users.get(user)?.role);

      const duplicate = all.some((c) => c.item === item.id && c.parent === parent
        && c.status !== 'trashed' && c.text === text
        && (user === null ? sameName(c) || sameEmail(c) : c.user === user));
      if (duplicate) return null;

      const tooSoon = !moderator && all.some((c) => time - c.date < FLOOD_MS
        && (user === null ? sameEmail(c) : c.user === user));
      if (tooSoon) return null;

      // Others need an approved comment behind them, and few links.
      const known = () => all.some((c) => c.status === 'approved'
        && (user === null ? sameName(c) && sameEmail(c) : c.user === user));
      const approved = moderator || (user !== null && user === item.author)
        || (countLinks(text) < MAX_LINKS && known());

      const comment = {
        id: ++lastComment,
        item: item.id,
        user,
        name,
        email,
        text,
        parent,
        date: time,
        status: approved ? 'approved' : 'held',
        before: null,
        trashedAt: null,
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      const time = catchUp();
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      comment.trashedAt = status === 'trashed' ? comment.trashedAt ?? time : null;
      comment.status = status;
      comment.before = null;
      return viewComment(comment);
    },

    getComment(id) {
      catchUp();
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    tag(name) {
      catchUp();
      const tag = findTag(str(name));
      if (!tag) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.status === 'published' && item.tags.includes(tag.name)) count++;
      }
      return { name: tag.name, slug: tag.slug, count };
    },

    history(id) {
      catchUp();
      const item = items.get(id);
      return item ? item.revisions.map((revision) => ({ ...revision })) : null;
    },

    summary(id) {
      catchUp();
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;

      const plain = (html) => stripTags(html, true).split(/[\n\r\t ]+/).filter(Boolean);
      if (item.excerpt.trim()) return decodeEntities(plain(item.excerpt).join(' ')).trim();

      const teaser = item.content
        .split(/<!--more.*?-->|<!--nextpage-->/)[0]
        .replace(/\[(gallery|playlist|audio|video|embed|caption|wp_caption)\b[^\]]*\](?:[\s\S]*?\[\/\1\])?/g, '');
      const all = plain(teaser);
      const short = decodeEntities(all.slice(0, SUMMARY_WORDS).join(' ')).trim();
      return all.length > SUMMARY_WORDS ? `${short} […]` : short;
    },
  };
}
```

These are the choices most likely to surprise you. Most follow WordPress defaults.

**Saving and trash**
- **Who is saving:** `save` isn't told who the user is, so the item's author decides whether markup is filtered. That filter also removes event handlers, `javascript:` links and tags such as `iframe`.
- **Dates:** an item dated a minute or more ahead becomes `scheduled`, and publishes itself when the time comes.
- **Trash:** restored items come back as drafts. Trashed items can't be saved until they are restored, and they are erased after 30 days.
- **Removing a user:** without `giveTo`, their items go to the trash. Any already in the trash are erased.
- **Pages:** they have no tags and don't accept comments. Only pages can have a `parent`.

**Comments**
- **Visitors:** they must give both a name and a valid email.
- **Approval:** a first comment is held, as is any comment with two or more links. Editors, administrators and the item's own author are approved straight away.
- **Refusals:** duplicates are refused, and so is a second comment within 15 seconds, except from editors and administrators.
- **Links:** they gain `rel="nofollow ugc"`.

**Reading and permissions**
- **Lists:** there are 10 items per page. Sticky articles are added at the top of the unfiltered first page. Searches also find pages, but leave out password-protected items.
- **Password-protected items:** `can(..., "read", ...)` is true only for the author and people who can edit the item.
- **`publish`:** I took "depends only on the role" literally, so authors get `true` for pages too. WordPress would say no there.