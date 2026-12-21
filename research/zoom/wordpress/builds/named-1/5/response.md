This module follows a default WordPress install wherever your definition leaves something open. I haven't run it.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);

const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG = 200;
const SCHEDULE_THRESHOLD = 60_000;
const COMMENT_FLOOD = 15_000;
const LINKS_BEFORE_HOLD = 2;
const TRASH_SUFFIX = '__trashed';
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);
const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this to was ' +
    'what when where who will with www').split(' '),
);

/* ------------------------------------------------------------------ text */

/** Turns any value into a string without ever throwing. */
function str(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/** Case- and accent-insensitive form, used wherever text is compared. */
function fold(text) {
  return text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

function normalizeWhitespace(text) {
  return text.trim().replace(/\r/g, '\n').replace(/\n+/g, '\n').replace(/[ \t]+/g, ' ');
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™', deg: '°', bull: '•',
  middot: '·', times: '×', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§',
  eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', ntilde: 'ñ', ouml: 'ö',
  uuml: 'ü', auml: 'ä', szlig: 'ß', colon: ':', tab: '\t', newline: '\n',
};

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi, (whole, hex, dec, name) => {
    if (name) {
      const known = ENTITIES[name] ?? ENTITIES[name.toLowerCase()];
      return typeof known === 'string' ? known : whole;
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : '';
  });
}

const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

function stripTags(html) {
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(BLOCK_TAG, ' ')
    .replace(/<[a-z\/!?][^>]*(?:>|$)/gi, '');
}

const plainText = (html) => decodeEntities(stripTags(html)).trim();

function stripShortcodes(text) {
  return text
    .replace(/\[(caption|wp_caption|embed|audio|video|playlist)\b[^\]]*\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/\[(?:gallery|caption|wp_caption|embed|audio|video|playlist)\b[^\]]*\]/gi, '');
}

/* ----------------------------------------------------------------- slugs */

const LATIN_SPECIAL = {
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D',
  ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH', ł: 'l', Ł: 'L', ħ: 'h', Ħ: 'H', ı: 'i', ŧ: 't',
  Ŧ: 'T', ŋ: 'n', Ŋ: 'N', ĸ: 'k', ſ: 's', ª: 'a', º: 'o',
};

function removeAccents(text) {
  return text
    .normalize('NFC')
    .replace(/\p{Script=Latin}\p{M}*/gu, (letter) =>
      LATIN_SPECIAL[letter] ?? letter.normalize('NFD').replace(/\p{M}+/gu, ''),
    );
}

/** Shortens a slug without cutting a percent-encoded character in half. */
function truncateSlug(slug, limit) {
  if (slug.length <= limit) return slug;
  let out = '';
  for (const token of slug.match(/%[0-9a-f]{2}(?:%[89ab][0-9a-f])*|[\s\S]/g) ?? []) {
    if (out.length + token.length > limit) break;
    out += token;
  }
  return out.replace(/-+$/, '');
}

function slugify(text) {
  const slug = removeAccents(text.replace(/\p{Cs}/gu, ''))
    .replace(/<[a-z\/!?][^>]*>/gi, '')
    .replace(/%(?![0-9a-f]{2})/gi, '')
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);/g, '-')
    .replace(/&#?[a-z0-9]+;/g, '')
    .replace(/[\u00a0\u2000-\u200a\u2011\u2013\u2014\u2028\u2029\u202f/.]/g, '-')
    .replace(/×/g, 'x')
    .replace(
      /[\u00a1\u00a9\u00ab\u00ad\u00ae\u00b0\u00b4\u00bb\u00bf\u02ca\u0300\u0301\u0304\u0340\u0341\u200b-\u200f\u2018-\u201f\u2022\u2026\u202a-\u202e\u2039\u203a\u2122\ufeff\ufffc]/g,
      '',
    )
    .replace(/[^\x00-\x7f]+/g, (run) => encodeURIComponent(run).toLowerCase())
    .replace(/[^%a-z0-9_\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-/, '');
  return truncateSlug(slug, MAX_SLUG).replace(/^-+|-+$/g, '');
}

/* ------------------------------------------------------- HTML allow-list */

const words = (list) => new Set(list.split(' '));

const COMMENT_HTML = {
  tags: words('a abbr acronym b blockquote cite code del em i q s strike strong'),
  attributes: words('href title cite datetime rel'),
  open: false,
};

const ARTICLE_HTML = {
  tags: words(
    'a abbr acronym address article aside audio b bdo big blockquote br button caption cite ' +
      'code col colgroup dd del details dfn div dl dt em figcaption figure font footer h1 h2 ' +
      'h3 h4 h5 h6 header hgroup hr i img ins kbd label legend li main map mark menu nav ol p ' +
      'pre q rp rt ruby s samp section small span strike strong sub summary sup table tbody ' +
      'td tfoot th thead time tr track tt u ul var video wbr',
  ),
  attributes: words(
    'align alt autoplay border cellpadding cellspacing cite class color colspan controls ' +
      'datetime dir download face headers height href hreflang id kind label lang loading loop ' +
      'muted name open playsinline poster preload rel reversed role rowspan scope size span ' +
      'src srclang start style tabindex target title type valign value width',
  ),
  open: true, // also allow data-* and aria-*
};

const URL_ATTRIBUTES = new Set(['href', 'src', 'cite', 'poster']);
const SAFE_SCHEMES = words(
  'http https ftp ftps mailto news irc irc6 ircs gopher nntp feed telnet mms rtsp sms svn tel ' +
    'fax xmpp webcal urn',
);

function safeUrl(raw) {
  const url = decodeEntities(raw).replace(/[\u0000-\u0020\u007f-\u00a0]+/g, '');
  const head = /^[^/?#]*/.exec(url)[0];
  if (head.includes('&')) return false; // an entity we could not decode
  const colon = head.indexOf(':');
  return colon === -1 || SAFE_SCHEMES.has(head.slice(0, colon).toLowerCase());
}

function filterTag(tag, rules) {
  if (tag.startsWith('<!--')) {
    return `<!--${tag.slice(4).replace(/-->$/, '').replace(/[<>]/g, '')}-->`;
  }
  const parsed = /^<(\/?)([a-z][a-z0-9-]*)([^>]*)>?$/i.exec(tag);
  if (!parsed) return '';
  const [, closing, name, rest] = parsed;
  if (!rules.tags.has(name.toLowerCase())) return '';
  if (closing) return `</${name}>`;

  let out = `<${name}`;
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?/g;
  for (const [, attribute, rawValue] of rest.matchAll(pattern)) {
    const key = attribute.toLowerCase();
    const allowed =
      rules.attributes.has(key) || (rules.open && /^(?:data|aria)-[a-z0-9_-]+$/.test(key));
    if (!allowed) continue;
    if (rawValue === undefined) {
      out += ` ${attribute}`;
      continue;
    }
    const quoted = /^["']/.test(rawValue) ? rawValue : `"${rawValue}"`;
    const value = quoted.slice(1, -1);
    if (URL_ATTRIBUTES.has(key) && !safeUrl(value)) continue;
    if (key === 'style' && /[\\&<>]|url\s*\(|expression|javascript|behaviou?r|binding|@import/i.test(value)) {
      continue;
    }
    out += ` ${attribute}=${quoted}`;
  }
  return `${out}${/\/\s*>?$/.test(rest) ? ' /' : ''}>`;
}

/** Drops markup that people without full trust may not publish. */
function filterHtml(html, rules) {
  let current = html;
  // Removing one tag can join the pieces of another, so repeat until stable.
  for (;;) {
    const next = current.replace(
      /<!--[\s\S]*?(?:-->|$)|<[a-z\/!?][^>]*(?:>|$)/gi,
      (tag) => filterTag(tag, rules),
    );
    if (next === current) return next;
    current = next;
  }
}

/* -------------------------------------------------------------- comments */

function validEmail(email) {
  return (
    email.length >= 6 &&
    email.length <= 100 &&
    /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@(?:[a-z0-9-]+\.)+[a-z0-9-]+$/i.test(email)
  );
}

/** Counts links, including bare addresses that would be made clickable. */
function countLinks(text) {
  const anchors = text.match(/<a\s[^>]*href/gi)?.length ?? 0;
  const rest = text.replace(/<a\s[^>]*>[\s\S]*?<\/a>/gi, ' ').replace(/<[^>]*>/g, ' ');
  const bare =
    rest.match(/(?:https?|ftp):\/\/[^\s<>]+|\bwww\.[^\s<>]+|[a-z0-9._+-]+@[a-z0-9-]+\.[a-z0-9.-]+/gi)
      ?.length ?? 0;
  return anchors + bare;
}

/* ---------------------------------------------------------------- search */

function parseSearch(search) {
  const sentence = str(search).replace(/[\r\n]+/g, ' ').trim();
  if (!sentence) return null;
  let terms = (sentence.match(/"[^"]*(?:"|$)|[^\s",+]+/g) ?? [])
    .map((term) => term.replace(/^["'\s]+|["'\s]+$/g, ''))
    .filter((term) => term && !/^[a-z-]$/i.test(term) && !STOPWORDS.has(term.toLowerCase()));
  if (terms.length === 0 || terms.length > 9) terms = [sentence];

  const include = [];
  const exclude = [];
  for (const term of terms) {
    if (term.length > 1 && term.startsWith('-')) exclude.push(fold(term.slice(1)));
    else include.push(fold(term));
  }
  return { sentence: fold(sentence), include, exclude };
}

/** Returns null when an item does not match, otherwise a rank (lower is better). */
function searchRank(item, { sentence, include, exclude }) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const found = (term) => title.includes(term) || excerpt.includes(term) || content.includes(term);
  if (!include.every(found) || exclude.some(found)) return null;

  const inTitle = (term) => title.includes(term);
  if (include.length === 0) return 0;
  if (include.length === 1) return inTitle(include[0]) ? 0 : 1;
  if (inTitle(sentence)) return 1;
  if (include.every(inTitle)) return 2;
  if (include.some(inTitle)) return 3;
  if (excerpt.includes(sentence)) return 4;
  if (content.includes(sentence)) return 5;
  return 6;
}

/* ------------------------------------------------------------------ site */

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = new Map(); // tag ID -> { id, name, slug }
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;
  let lastTerm = 0;

  const isDraft = (status) => status === 'draft' || status === 'pending';
  const isStaff = (user) => user?.role === 'administrator' || user?.role === 'editor';
  const newestFirst = (a, b) => b.date - a.date || b.id - a.id;
  const commentsOf = (itemId) => [...comments.values()].filter((c) => c.item === itemId);

  /** Publishes scheduled items whose time has come. Runs before every operation. */
  function settle() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
    return time;
  }

  /* views: always fresh objects, so callers cannot alter stored state */

  function itemView(item) {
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
      tags: item.tags
        .map((id) => terms.get(id).name)
        .sort((a, b) => {
          const x = fold(a);
          const y = fold(b);
          return x < y ? -1 : x > y ? 1 : 0;
        }),
      // Comments hidden only because the item is in the trash still count.
      comments: commentsOf(item.id).filter((c) => (c.beforeTrash ?? c.status) === 'approved').length,
    };
  }

  const commentView = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  /* tags */

  const cleanTagName = (name) => stripTags(str(name)).replace(/\s+/g, ' ').trim();

  function findTerm(rawName) {
    const name = cleanTagName(rawName);
    if (!name) return null;
    const all = [...terms.values()];
    const slug = slugify(name);
    return (
      (slug && all.find((term) => term.slug === slug)) ||
      all.find((term) => fold(term.name) === fold(name)) ||
      null
    );
  }

  function ensureTerm(rawName) {
    const name = cleanTagName(rawName);
    if (!name) return null;
    const existing = findTerm(name);
    if (existing) return existing;
    const id = ++lastTerm;
    const base = slugify(name) || String(id);
    const taken = (slug) => [...terms.values()].some((term) => term.slug === slug);
    let slug = base;
    for (let n = 2; taken(slug); n++) slug = `${base}-${n}`;
    const term = { id, name, slug };
    terms.set(id, term);
    return term;
  }

  /* slugs, trash and hierarchy */

  /** Article slugs are unique among articles; page slugs among sibling pages. */
  function uniqueSlug(base, item) {
    const taken = (slug) => {
      for (const other of items.values()) {
        if (other.id === item.id || other.type !== item.type || other.slug !== slug) continue;
        if (item.type === 'article' || other.parent === item.parent) return true;
      }
      return false;
    };
    const reserved =
      RESERVED_SLUGS.has(base) || (item.type === 'page' && /^(?:page)?\d+$/.test(base));
    if (!reserved && !taken(base)) return base;
    for (let n = 2; ; n++) {
      const suffix = `-${n}`;
      const slug = truncateSlug(base, MAX_SLUG - suffix.length) + suffix;
      if (!taken(slug)) return slug;
    }
  }

  function trashedSlug(slug, item) {
    if (!slug) return '';
    return uniqueSlug(truncateSlug(slug, MAX_SLUG - TRASH_SUFFIX.length) + TRASH_SUFFIX, item);
  }

  function moveToTrash(item) {
    item.trash = { status: item.status, slug: item.slug };
    item.slug = trashedSlug(item.slug, item);
    item.status = 'trashed';
    for (const comment of commentsOf(item.id)) {
      comment.beforeTrash = comment.status;
      comment.status = 'trashed';
    }
  }

  function takeFromTrash(item) {
    item.slug = item.trash.slug;
    item.status = 'draft';
    item.trash = null;
    for (const comment of commentsOf(item.id)) {
      if (comment.beforeTrash === null) continue;
      comment.status = comment.beforeTrash;
      comment.beforeTrash = null;
    }
  }

  function eraseItem(item) {
    for (const child of items.values()) {
      if (child.parent === item.id) child.parent = item.parent;
    }
    for (const comment of commentsOf(item.id)) comments.delete(comment.id);
    items.delete(item.id);
  }

  function wouldLoop(itemId, parentId) {
    const seen = new Set();
    for (let id = parentId; id !== null && !seen.has(id); id = items.get(id)?.parent ?? null) {
      if (id === itemId) return true;
      seen.add(id);
    }
    return false;
  }

  function recordRevision(item) {
    const last = item.revisions.at(-1);
    const changed =
      !last ||
      ['title', 'content', 'excerpt'].some(
        (field) => normalizeWhitespace(last[field]) !== normalizeWhitespace(item[field]),
      );
    if (changed) {
      item.revisions.push({ title: item.title, content: item.content, excerpt: item.excerpt });
    }
  }

  /* permissions */

  function allowed(user, action, item) {
    const own = Boolean(user) && item.author === user.id;
    if (action === 'read') return item.status === 'published' || own || isStaff(user);
    if (!user) return false;
    if (isStaff(user)) return true;
    if (item.type === 'page' || !own) return false;
    if (user.role === 'author') return true;
    if (user.role !== 'contributor' || action === 'publish') return false;
    const status = item.trash ? item.trash.status : item.status;
    return status !== 'published' && status !== 'scheduled';
  }

  return {
    addUser(input) {
      settle();
      const role = input?.role ?? 'subscriber';
      if (!ROLES.has(role)) return null;
      const user = { id: ++lastUser, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      settle();
      if (!users.has(id)) return null;
      const giveTo = options?.giveTo ?? null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status === 'trashed') eraseItem(item);
        else moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      const time = settle();
      const fields = input ?? {};
      const has = (key) => fields[key] !== undefined;

      // Validate everything first, so that a refusal changes nothing.
      let existing = null;
      if (has('id') && fields.id !== null) {
        existing = items.get(fields.id) ?? null;
        if (!existing) return null;
      }
      if (has('type') && !TYPES.has(fields.type)) return null;
      if (has('status') && !STATUSES.has(fields.status)) return null;
      if ((!existing || has('author')) && !users.has(fields.author)) return null;
      if (has('date') && fields.date !== null) {
        if (typeof fields.date !== 'number' || !(Math.abs(fields.date) <= 8.64e15)) return null;
      }
      const type = fields.type ?? existing?.type ?? 'article';
      const parentGiven = type === 'page' && has('parent');
      const parent = fields.parent || null;
      if (parentGiven && parent !== null && items.get(parent)?.type !== 'page') return null;
      let tagNames = null;
      if (has('tags')) {
        if (fields.tags === null) tagNames = [];
        else if (typeof fields.tags === 'string') tagNames = fields.tags.split(',');
        else if (Array.isArray(fields.tags)) tagNames = fields.tags;
        else return null;
      }

      const item = existing ?? {
        id: ++lastItem,
        type,
        title: '',
        content: '',
        excerpt: '',
        slug: '',
        status: 'draft',
        date: time,
        floating: true, // no date chosen yet: it becomes the time of publishing
        author: fields.author,
        parent: null,
        tags: [],
        sticky: false,
        password: '',
        revisions: [],
        trash: null,
      };

      const toTrash = fields.status === 'trashed';
      if (item.trash && has('status') && !toTrash) takeFromTrash(item);

      item.type = type;
      if (has('author')) item.author = fields.author;

      const trusted = isStaff(users.get(item.author));
      const clean = (text, rules) => (trusted ? text : filterHtml(text, rules));
      if (has('title')) item.title = clean(str(fields.title), COMMENT_HTML).trim();
      if (has('content')) item.content = clean(str(fields.content), ARTICLE_HTML);
      if (has('excerpt')) item.excerpt = clean(str(fields.excerpt), ARTICLE_HTML);

      if (has('password')) item.password = str(fields.password);
      if (has('sticky')) item.sticky = Boolean(fields.sticky);
      if (item.type === 'page' || item.password) item.sticky = false;

      if (item.type !== 'page') item.parent = null;
      else if (parentGiven) item.parent = wouldLoop(item.id, parent) ? null : parent;

      if (item.type === 'page') {
        item.tags = [];
      } else if (tagNames) {
        const ids = tagNames.map((name) => ensureTerm(name)?.id).filter((id) => id !== undefined);
        item.tags = [...new Set(ids)];
      }

      if (has('status') && !toTrash) item.status = fields.status;

      if (has('date')) {
        item.floating = fields.date === null;
        item.date = fields.date ?? time;
      } else if (item.floating && item.status !== 'trashed') {
        item.date = time;
      }
      if (item.status === 'published' || item.status === 'scheduled') {
        item.status = item.date - time >= SCHEDULE_THRESHOLD ? 'scheduled' : 'published';
      }
      if (!isDraft(item.status) && item.status !== 'trashed') item.floating = false;

      if (item.trash) {
        if (has('slug')) {
          item.trash.slug = slugify(str(fields.slug));
          item.slug = trashedSlug(item.trash.slug, item);
        }
      } else {
        if (has('slug')) item.slug = slugify(str(fields.slug));
        // Drafts have no slug of their own until they are published.
        if (!isDraft(item.status)) {
          item.slug = uniqueSlug(item.slug || slugify(item.title) || String(item.id), item);
        }
      }

      items.set(item.id, item);
      if (existing || item.title || item.content || item.excerpt) recordRevision(item);
      if (toTrash && !item.trash) moveToTrash(item);
      return itemView(item);
    },

    get(id) {
      settle();
      const item = items.get(id);
      return item ? itemView(item) : null;
    },

    trash(id) {
      settle();
      const item = items.get(id);
      if (!item || item.trash) return null;
      moveToTrash(item);
      return itemView(item);
    },

    /** Restored items come back as drafts, so nothing is republished by accident. */
    restore(id) {
      settle();
      const item = items.get(id);
      if (!item || !item.trash) return null;
      takeFromTrash(item);
      return itemView(item);
    },

    erase(id) {
      settle();
      const item = items.get(id);
      if (!item) return null;
      const view = itemView(item);
      eraseItem(item);
      return view;
    },

    list(options) {
      settle();
      const { search, tag, page } = options ?? {};
      const asked = typeof page === 'number' || typeof page === 'string' ? Math.trunc(Number(page)) : 1;
      const pageNumber = asked >= 1 ? asked : 1;
      const query = parseSearch(search);
      const byTag = tag !== undefined && tag !== null && tag !== '';

      let found = [...items.values()]
        .filter((item) => item.type === 'article' && item.status === 'published')
        .sort(newestFirst);

      if (byTag) {
        const term = findTerm(tag);
        if (!term) return [];
        found = found.filter((item) => item.tags.includes(term.id));
      }
      if (query) {
        // Searching must not reveal what a password-protected article contains.
        found = found
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: searchRank(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || newestFirst(a.item, b.item))
          .map(({ item }) => item);
      }

      const start = (pageNumber - 1) * PER_PAGE;
      let shown = found.slice(start, start + PER_PAGE);
      if (!query && !byTag && pageNumber === 1) {
        // Sticky articles are added on top of the first page of the main list.
        shown = [...found.filter((item) => item.sticky), ...shown.filter((item) => !item.sticky)];
      }
      return shown.map((item) => item.id);
    },

    can(userId, action, itemId) {
      settle();
      const item = items.get(itemId);
      if (!item || !['read', 'edit', 'publish', 'delete'].includes(action)) return false;
      return allowed(users.get(userId) ?? null, action, item);
    },

    comment(input) {
      const time = settle();
      const fields = input ?? {};
      const item = items.get(fields.item);
      // Pages are closed to comments by default.
      if (!item || item.type !== 'article') return null;
      if (item.status !== 'published' && item.status !== 'private') return null;
      if (item.password) return null;

      let user = null;
      if (fields.user !== undefined && fields.user !== null) {
        user = users.get(fields.user) ?? null;
        if (!user) return null;
      }
      if (!allowed(user, 'read', item)) return null;

      let name = '';
      let email = '';
      if (!user) {
        name = stripTags(str(fields.name)).trim();
        email = str(fields.email).trim();
        if (!name || name.length > 245 || !validEmail(email)) return null;
      }

      const raw = str(fields.text).trim();
      const text = (isStaff(user) ? raw : filterHtml(raw, COMMENT_HTML)).trim();
      if (!text || Buffer.byteLength(text) > 65525) return null;

      const parent = fields.parent || null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== 'approved') return null;
      }

      const all = [...comments.values()];
      const foldedName = fold(name);
      const foldedEmail = fold(email);
      const sameName = (c) => c.user === null && fold(c.name) === foldedName;
      const sameEmail = (c) => c.user === null && fold(c.email) === foldedEmail;

      const duplicate = all.some(
        (c) =>
          c.item === item.id &&
          c.parent === parent &&
          c.status !== 'trashed' &&
          (user ? c.user === user.id : sameName(c) || sameEmail(c)) &&
          fold(c.text) === fold(text),
      );
      if (duplicate) return null;

      if (!isStaff(user)) {
        const tooSoon = all.some(
          (c) => (user ? c.user === user.id : sameEmail(c)) && time - c.date < COMMENT_FLOOD,
        );
        if (tooSoon) return null;
      }

      let approved = isStaff(user) || (user !== null && user.id === item.author);
      if (!approved && countLinks(text) < LINKS_BEFORE_HOLD) {
        // Otherwise someone needs one approved comment before they skip the queue.
        approved = all.some(
          (c) =>
            c.status === 'approved' && (user ? c.user === user.id : sameName(c) && sameEmail(c)),
        );
      }

      const comment = {
        id: ++lastComment,
        item: item.id,
        user: user ? user.id : null,
        name,
        email,
        text,
        parent,
        status: approved ? 'approved' : 'held',
        date: time,
        beforeTrash: null, // status to return to when the item leaves the trash
      };
      comments.set(comment.id, comment);
      return commentView(comment);
    },

    moderate(commentId, status) {
      settle();
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      if (comment.beforeTrash !== null) return null; // its item is in the trash
      comment.status = status;
      return commentView(comment);
    },

    getComment(id) {
      settle();
      const comment = comments.get(id);
      return comment ? commentView(comment) : null;
    },

    tag(name) {
      settle();
      const term = findTerm(name);
      if (!term) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.status === 'published' && item.tags.includes(term.id)) count++;
      }
      return { name: term.name, slug: term.slug, count };
    },

    history(id) {
      settle();
      const item = items.get(id);
      return item ? item.revisions.map(({ title, content }) => ({ title, content })) : null;
    },

    summary(id) {
      settle();
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return 'There is no excerpt because this is a protected post.';

      const manual = plainText(item.excerpt);
      if (manual) return manual;

      const teaser = item.content.split(/<!--nextpage-->/i)[0].split(/<!--more[\s\S]*?-->/i)[0];
      const all = plainText(stripShortcodes(teaser)).split(/[\n\r\t ]+/).filter(Boolean);
      const text = all.slice(0, SUMMARY_WORDS).join(' ');
      return all.length > SUMMARY_WORDS ? `${text} […]` : text;
    },
  };
}
```

**WordPress defaults that may surprise you**
- **Restoring:** `restore` always returns an item as a draft, even if it was published before.
- **Slugs:** drafts have an empty slug until they are published, unless you set one. Trashed items get a `__trashed` suffix, which frees the original slug.
- **Who can comment:** pages and password-protected items refuse comments. Visitors must give a name and a valid email.
- **Comment limits:** duplicate comments are refused, and so is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit.
- **Moderation:** a person's first comment is held, as is any comment with two or more links. Comments from editors, administrators and the article's own author skip this.
- **Sticky articles:** these are added on top of the ten articles on page one. They also still appear in their normal place on later pages.
- **Removing a user:** without `giveTo`, their items go to the trash, and any already in the trash are erased.

**Where I had to choose**
- **Empty items:** `save` accepts an item with only an author, because you say every other field is optional. WordPress would refuse it.
- **Search:** `list` only searches articles, because you describe it as the list of articles. WordPress search also returns pages.
- **Publish permission:** `can(user, "publish", item)` also requires permission to edit that item.
- **Unsafe HTML:** `save` doesn't say who is saving, so scripts and similar markup are stripped based on the role of the item's author. Content by editors and administrators is left as is.
- **Password-protected items:** `can(null, "read", item)` is true for a published one, as in WordPress. The caller has to ask for the password before showing the content.