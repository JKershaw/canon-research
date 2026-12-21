This is the whole module. I haven't run it, because I have no way to execute code here.

```js
const TYPES = ['article', 'page'];
const STATUSES = ['draft', 'pending', 'scheduled', 'published', 'private', 'trashed'];
const COMMENT_STATUSES = ['approved', 'held', 'spam', 'trashed'];
const ROLES = ['administrator', 'editor', 'author', 'contributor', 'subscriber'];

const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const SLUG_LENGTH = 200;
const TRASHED_SUFFIX = '__trashed';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FLOOD_INTERVAL = 15_000;
const MAX_LINKS = 2;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';

// Slugs that would collide with feed and embed addresses.
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);

const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this ' +
    'to was what when where who will with www').split(' '),
);

/* ---------- text helpers ---------- */

const text = (value) => {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
};

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“',
  rdquo: '”', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™',
  bull: '•', middot: '·', deg: '°', times: '×', euro: '€', pound: '£',
  colon: ':', tab: '\t', newline: '\n',
};

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] !== '#') {
      return ENTITIES[body] ?? ENTITIES[body.toLowerCase()] ?? whole;
    }
    const hex = body[1] === 'x' || body[1] === 'X';
    const code = parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

function stripTags(value) {
  return value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-z!][^>]*>/gi, '');
}

const BLOCK_TAGS =
  /<\/?(?:p|div|br|hr|h[1-6]|ul|ol|li|dl|dt|dd|blockquote|pre|table|tr|td|th|section|article|header|footer|figure|figcaption)\b[^>]*>/gi;

/** Plain text as an array of words. */
function plainWords(html) {
  const plain = decodeEntities(stripTags(html.replace(BLOCK_TAGS, ' $&')));
  return plain.split(/[\n\r\t ]+/).filter(Boolean);
}

const LATIN_SPECIALS = {
  ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D',
  ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH', ł: 'l', Ł: 'L', ı: 'i', ħ: 'h', Ħ: 'H',
  '€': 'E', '£': '',
};

function removeAccents(value) {
  return value
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[ßæÆœŒøØđĐðÐþÞłŁıħĦ€£]/g, (c) => LATIN_SPECIALS[c]);
}

/** Folding used for case- and accent-insensitive search. */
const fold = (value) => removeAccents(value).toLowerCase();

function slugify(value) {
  const cleaned = removeAccents(stripTags(value))
    .replace(/%(?![0-9a-f]{2})/gi, '')
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);/g, '-')
    .replace(/&[^;\s]+;/g, '')
    .replace(/[\u00a0\u2010-\u2015/.]/g, '-')
    .replace(/×/g, 'x')
    .replace(
      /[\u00a1\u00a9\u00ab\u00ae\u00b0\u00b4\u00bb\u00bf\u02ca\u200b-\u200f\u2018-\u201f\u2022\u2026\u202a-\u202e\u2039\u203a\u2122\ufeff\ufffc]/g,
      '',
    )
    .replace(/\p{Cs}/gu, '')
    .replace(/[^%a-z0-9_\-\s\u0080-\u{10ffff}]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');

  let slug = '';
  for (const char of cleaned) {
    const encoded = char < '\u0080' ? char : encodeURIComponent(char).toLowerCase();
    if (slug.length + encoded.length > SLUG_LENGTH) break;
    slug += encoded;
  }
  return slug.replace(/-+$/, '');
}

/** Shorten a slug without cutting a percent-encoded character in half. */
function truncateSlug(slug, length) {
  if (slug.length <= length) return slug;
  let end = length;
  for (; end > 0; end--) {
    try {
      decodeURIComponent(slug.slice(0, end));
      break;
    } catch {
      // Still inside an encoded character.
    }
  }
  return slug.slice(0, end || length).replace(/-+$/, '');
}

/* ---------- HTML filtering for people not trusted with raw HTML ---------- */

const COMMENT_TAGS = new Set(
  'a abbr acronym b blockquote cite code del em i q s strike strong'.split(' '),
);
const ITEM_TAGS = new Set(
  ('a abbr acronym address article aside audio b bdo big blockquote br button caption ' +
    'cite code col colgroup dd del details dfn div dl dt em fieldset figcaption figure ' +
    'font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label legend li main ' +
    'map mark menu nav ol p picture pre q rp rt ruby s samp section small source span ' +
    'strike strong sub summary sup table tbody td tfoot th thead time tr track tt u ul ' +
    'var video wbr').split(' '),
);
const COMMENT_ATTRIBUTES = new Set(['href', 'title', 'cite', 'datetime', 'rel']);
const ITEM_ATTRIBUTES = new Set(
  ('abbr align alt border cellpadding cellspacing cite class color cols colspan controls ' +
    'datetime dir download face headers height href hreflang hspace id lang loading loop ' +
    'muted name open poster preload rel reversed role rowspan scope size span src srclang ' +
    'start style summary target title type valign value vspace width').split(' '),
);
const URL_ATTRIBUTES = new Set(['href', 'src', 'cite', 'poster']);
const URL_SCHEMES = new Set(
  'http https ftp ftps mailto news irc feed tel fax sms webcal xmpp'.split(' '),
);

function attributeAllowed(name, value, allowed) {
  const known = allowed.has(name) ||
    (allowed === ITEM_ATTRIBUTES && /^(?:data|aria)-[a-z0-9_-]+$/.test(name));
  if (!known) return false;
  const decoded = decodeEntities(value);
  if (URL_ATTRIBUTES.has(name)) {
    const compact = decoded.replace(/[\u0000-\u0020\u007f-\u00a0]/g, '').toLowerCase();
    const beforePath = compact.split(/[/?#]/)[0];
    const colon = beforePath.indexOf(':');
    return colon === -1 || URL_SCHEMES.has(beforePath.slice(0, colon));
  }
  if (name === 'style') return !/[\\&<>]|url\s*\(|expression|javascript|\/\*/i.test(decoded);
  return true;
}

/** Drop tags and attributes that are not allowed; keep the text inside them. */
function filterHtml(html, tags, attributes) {
  const token =
    /<!--([\s\S]*?)-->|<(\/?)([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|</gi;
  return html.replace(token, (whole, remark, slash, tagName, rest) => {
    if (remark !== undefined) {
      return tags === ITEM_TAGS && !/[<>]/.test(remark) ? whole : '';
    }
    if (tagName === undefined) return '&lt;';
    const tag = tagName.toLowerCase();
    if (!tags.has(tag)) return '';
    if (slash) return `</${tag}>`;

    let changed = false;
    const kept = [];
    const leftover = rest.replace(
      /([^\s"'=/]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"']+))?/g,
      (_, rawName, rawValue) => {
        const value = (rawValue ?? '').replace(/^(["'])([\s\S]*)\1$/, '$2');
        if (attributeAllowed(rawName.toLowerCase(), value, attributes)) {
          kept.push(
            rawValue === undefined
              ? rawName
              : `${rawName}="${value.replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`,
          );
        } else {
          changed = true;
        }
        return '';
      },
    );
    if (!changed && /^\s*\/?\s*$/.test(leftover)) return whole;
    return `<${[tag, ...kept].join(' ')}${/\/\s*$/.test(rest) ? ' /' : ''}>`;
  });
}

/** Number of links a comment would show, counting bare addresses. */
function countLinks(html) {
  const anchors = html.match(/<a\s[^>]*href/gi) ?? [];
  const rest = html
    .replace(/<a\s[^>]*>[\s\S]*?(?:<\/a\s*>|$)/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  const bare =
    rest.match(/\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|ftp\.)[^\s<>]+|[^\s<>@]+@[^\s<>@]+\.[a-z]{2,}/gi) ?? [];
  return anchors.length + bare.length;
}

/* ---------- search ---------- */

function parseSearch(query) {
  const whole = fold(query.trim());
  const found = whole.match(/"[^"]*(?:"|$)|[^\s",+]+/g) ?? [];
  let terms = found
    .map((term) => term.replace(/^["'\s]+|["'\s]+$/g, ''))
    .filter((term) => term && !/^[a-z-]$/.test(term) && !STOPWORDS.has(term));
  if (terms.length === 0 || terms.length > 9) terms = [whole];

  const isExclusion = (term) => term.length > 1 && term.startsWith('-');
  return {
    phrase: /(?:^|\s)-/.test(whole) ? null : whole.replace(/"/g, ''),
    include: terms.filter((term) => !isExclusion(term)),
    exclude: terms.filter(isExclusion).map((term) => term.slice(1)),
  };
}

/** Relevance of an item, lower being better, or null when it does not match. */
function searchRank(item, { phrase, include, exclude }) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const has = (term) =>
    title.includes(term) || excerpt.includes(term) || content.includes(term);

  if (!include.every(has) || exclude.some(has)) return null;
  if (include.length === 0) return 0;
  if (include.length === 1) return title.includes(include[0]) ? 0 : 1;

  if (phrase && title.includes(phrase)) return 1;
  if (include.length < 7) {
    if (include.every((term) => title.includes(term))) return 2;
    if (include.some((term) => title.includes(term))) return 3;
  }
  if (phrase && excerpt.includes(phrase)) return 4;
  if (phrase && content.includes(phrase)) return 5;
  return 6;
}

/* ---------- the site ---------- */

const isUnfinished = (status) => status === 'draft' || status === 'pending';
const isTrusted = (user) => user?.role === 'administrator' || user?.role === 'editor';
const byNewest = (a, b) => b.date - a.date || b.id - a.id;

const normaliseSpace = (value) =>
  value.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n').replace(/[ \t]+/g, ' ');

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map();
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;
  let lastTag = 0;

  /** Publish whatever has come due. Every method that depends on status calls this. */
  function publishDue() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
  }

  function findItem(id) {
    publishDue();
    return items.get(id) ?? null;
  }

  const commentsOn = (item) =>
    [...comments.values()].filter((comment) => comment.item === item.id);

  function viewItem(item) {
    // Trashing an item puts its comments aside but does not change its number.
    const shown = commentsOn(item).filter(
      (c) => (item.trash?.comments.get(c.id) ?? c.status) === 'approved',
    );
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
      tags: item.tags.map((id) => tags.get(id).name),
      comments: shown.length,
    };
  }

  const viewComment = ({ id, item, text: body, status, parent }) =>
    ({ id, item, text: body, status, parent });

  /* ----- slugs ----- */

  function uniqueSlug(slug, item) {
    const taken = (candidate) => {
      if (RESERVED_SLUGS.has(candidate)) return true;
      // On a page these look like page numbers in an address.
      if (item.type === 'page' && /^(?:page)?\d+$/.test(candidate)) return true;
      for (const other of items.values()) {
        if (
          other.id !== item.id &&
          other.slug === candidate &&
          other.type === item.type &&
          (item.type === 'article' || other.parent === item.parent)
        ) {
          return true;
        }
      }
      return false;
    };
    if (!taken(slug)) return slug;
    for (let n = 2; ; n++) {
      const suffix = `-${n}`;
      const candidate = truncateSlug(slug, SLUG_LENGTH - suffix.length) + suffix;
      if (!taken(candidate)) return candidate;
    }
  }

  const trashedSlug = (slug, item) =>
    slug &&
    uniqueSlug(truncateSlug(slug, SLUG_LENGTH - TRASHED_SUFFIX.length) + TRASHED_SUFFIX, item);

  /* ----- tags ----- */

  function findTag(value) {
    const name = stripTags(text(value)).replace(/\s+/g, ' ').trim();
    if (!name) return null;
    const slug = slugify(name);
    const all = [...tags.values()];
    return (
      (slug && all.find((tag) => tag.slug === slug)) ||
      all.find((tag) => tag.name.toLowerCase() === name.toLowerCase()) ||
      null
    );
  }

  function tagIds(names) {
    const list = Array.isArray(names) ? names : text(names).split(',');
    const ids = new Set();
    for (const value of list) {
      const name = stripTags(text(value)).replace(/\s+/g, ' ').trim();
      if (!name) continue;
      let tag = findTag(name);
      if (!tag) {
        const id = ++lastTag;
        tag = { id, name, slug: slugify(name) || String(id) };
        tags.set(id, tag);
      }
      ids.add(tag.id);
    }
    return [...ids];
  }

  /* ----- trash and removal ----- */

  function moveToTrash(item) {
    const kept = new Map();
    for (const comment of commentsOn(item)) {
      kept.set(comment.id, comment.status);
      comment.status = 'trashed';
    }
    item.trash = { status: item.status, slug: item.slug, comments: kept };
    // Frees the address for another item.
    item.slug = trashedSlug(item.slug, item);
    item.status = 'trashed';
    item.sticky = false;
  }

  function takeFromTrash(item) {
    for (const [id, status] of item.trash.comments) {
      const comment = comments.get(id);
      if (comment) comment.status = status;
    }
    item.slug = item.trash.slug;
    item.status = 'draft';
    item.trash = null;
  }

  function adoptChildren(item) {
    for (const other of items.values()) {
      if (other.parent === item.id) other.parent = item.parent;
    }
  }

  function removeItem(item) {
    adoptChildren(item);
    for (const comment of commentsOn(item)) comments.delete(comment.id);
    items.delete(item.id);
  }

  /* ----- saving ----- */

  /** A usable parent: an existing page that is not the item or below it. */
  function validParent(parent, id) {
    if (items.get(parent)?.type !== 'page') return null;
    const seen = new Set();
    for (let at = parent; at != null && !seen.has(at); at = items.get(at)?.parent) {
      if (at === id) return null;
      seen.add(at);
    }
    return parent;
  }

  function recordRevision(item) {
    const last = item.revisions.at(-1);
    const same =
      last &&
      ['title', 'content', 'excerpt'].every(
        (field) => normaliseSpace(last[field]) === normaliseSpace(item[field]),
      );
    if (!same) {
      item.revisions.push({
        title: item.title,
        content: item.content,
        excerpt: item.excerpt,
      });
    }
  }

  function save(input) {
    const fields = input ?? {};
    const time = now();
    const creating = fields.id === undefined || fields.id === null;
    let item = creating ? null : findItem(fields.id);

    // Check everything first, so that a refusal changes nothing.
    if (!creating && !item) return null;
    if (creating || fields.author !== undefined) {
      if (!users.has(fields.author)) return null;
    }
    if (fields.type != null && !TYPES.includes(fields.type)) return null;
    if (fields.status != null && !STATUSES.includes(fields.status)) return null;
    if (fields.date != null) {
      if (typeof fields.date !== 'number' || !(Math.abs(fields.date) <= 8.64e15)) return null;
    }

    if (creating) {
      item = {
        id: ++lastItem,
        type: 'article',
        title: '',
        content: '',
        excerpt: '',
        slug: '',
        status: 'draft',
        date: time,
        floating: true, // no date chosen yet: it follows the clock until publication
        author: fields.author,
        parent: null,
        tags: [],
        sticky: false,
        password: '',
        revisions: [],
        trash: null,
      };
      items.set(item.id, item);
    }

    const wanted = fields.status ?? item.status;
    if (item.status === 'trashed' && wanted !== 'trashed') takeFromTrash(item);
    const before = {
      status: item.status,
      slug: item.slug,
      parent: item.parent,
      type: item.type,
    };

    if (fields.author !== undefined) item.author = fields.author;
    if (fields.type != null) item.type = fields.type;

    const clean = isTrusted(users.get(item.author))
      ? (value) => value
      : (value) => filterHtml(value, ITEM_TAGS, ITEM_ATTRIBUTES);
    if (fields.title !== undefined) item.title = clean(text(fields.title)).trim();
    if (fields.content !== undefined) item.content = clean(text(fields.content));
    if (fields.excerpt !== undefined) item.excerpt = clean(text(fields.excerpt));

    if (fields.password !== undefined) item.password = text(fields.password);
    if (fields.sticky !== undefined) item.sticky = Boolean(fields.sticky);

    if (item.type === 'page') {
      if (fields.parent !== undefined) item.parent = validParent(fields.parent, item.id);
      item.tags = [];
      item.sticky = false;
    } else {
      if (before.type === 'page') adoptChildren(item);
      item.parent = null;
      if (fields.tags !== undefined) item.tags = tagIds(fields.tags ?? []);
    }

    if (fields.date != null) {
      item.date = fields.date;
      item.floating = false;
    } else if (item.floating) {
      item.date = time;
    }

    if (item.status === 'trashed') {
      // Edited in the trash, and staying there.
      if (fields.slug !== undefined) {
        item.trash.slug = slugify(text(fields.slug));
        item.slug = trashedSlug(item.trash.slug, item);
      }
      item.sticky = false;
    } else {
      if (wanted !== 'trashed') item.status = wanted;
      if (item.status === 'published' || item.status === 'scheduled') {
        item.status = item.date - time >= MINUTE ? 'scheduled' : 'published';
      }
      if (!isUnfinished(item.status)) item.floating = false;
      if (item.status === 'private') item.password = '';
      if (item.password || item.status === 'private') item.sticky = false;

      if (fields.slug !== undefined) item.slug = slugify(text(fields.slug));
      if (!isUnfinished(item.status)) {
        if (!item.slug) item.slug = slugify(item.title) || String(item.id);
        // An address already in use stays put unless something about it changed.
        const settled =
          !isUnfinished(before.status) &&
          before.slug === item.slug &&
          before.parent === item.parent &&
          before.type === item.type;
        if (!settled) item.slug = uniqueSlug(item.slug, item);
      }
      if (wanted === 'trashed') moveToTrash(item);
    }

    recordRevision(item);
    return viewItem(item);
  }

  /* ----- permissions ----- */

  /** Editing and deleting follow the same rules. */
  function mayChange(user, item) {
    if (!user) return false;
    if (isTrusted(user)) return true;
    if (item.type === 'page' || item.author !== user.id) return false;
    if (user.role === 'author') return true;
    if (user.role !== 'contributor') return false;
    const status = item.trash?.status ?? item.status;
    return status !== 'published' && status !== 'scheduled';
  }

  function mayRead(user, item) {
    if (item.status === 'published') return true;
    if (!user) return false;
    return item.author === user.id || isTrusted(user);
  }

  function can(userId, action, itemId) {
    const item = findItem(itemId);
    if (!item) return false;
    const user = users.get(userId) ?? null;
    switch (action) {
      case 'read':
        return mayRead(user, item);
      case 'edit':
      case 'delete':
        return mayChange(user, item);
      case 'publish':
        return user?.role !== 'contributor' && mayChange(user, item);
      default:
        return false;
    }
  }

  /* ----- comments ----- */

  function comment(input) {
    const fields = input ?? {};
    const item = findItem(fields.item);
    if (!item) return null;

    const byVisitor = fields.user === undefined || fields.user === null;
    const user = byVisitor ? null : users.get(fields.user);
    if (!byVisitor && !user) return null;

    // Pages are closed to comments by default, and there is no way here to
    // enter the password of a protected item.
    if (item.type === 'page' || item.password) return null;
    if (item.status !== 'published' && item.status !== 'private') return null;
    if (!mayRead(user, item)) return null;

    const name = byVisitor ? stripTags(text(fields.name)).replace(/\s+/g, ' ').trim() : '';
    const email = byVisitor ? text(fields.email).trim().toLowerCase() : '';
    if (byVisitor) {
      if (!name || name.length > 245 || email.length > 100) return null;
      if (!/^[^\s@<>]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)) return null;
    }

    let body = text(fields.text);
    if (!isTrusted(user)) body = filterHtml(body, COMMENT_TAGS, COMMENT_ATTRIBUTES);
    body = body.trim();
    if (!body || body.length > 65525) return null;

    const parent = fields.parent ?? null;
    if (parent !== null) {
      const above = comments.get(parent);
      if (!above || above.item !== item.id || above.status !== 'approved') return null;
    }

    const all = [...comments.values()];
    const duplicate = all.some(
      (c) =>
        c.item === item.id &&
        c.parent === parent &&
        c.status !== 'trashed' &&
        c.text === body &&
        (user ? c.user === user.id : !c.user && (c.name === name || c.email === email)),
    );
    if (duplicate) return null;

    const time = now();
    const samePerson = (c) => (user ? c.user === user.id : !c.user && c.email === email);
    if (!isTrusted(user)) {
      const last = all.filter((c) => samePerson(c) && c.time >= time - HOUR).at(-1);
      if (last && time - last.time < FLOOD_INTERVAL) return null;
    }

    const approved =
      isTrusted(user) ||
      (user !== null && user.id === item.author) ||
      (countLinks(body) < MAX_LINKS &&
        all.some(
          (c) => c.status === 'approved' && samePerson(c) && (user || c.name === name),
        ));

    const created = {
      id: ++lastComment,
      item: item.id,
      text: body,
      status: approved ? 'approved' : 'held',
      parent,
      user: user?.id ?? null,
      name,
      email,
      time,
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  /* ----- lists and summaries ----- */

  function list(input) {
    const { search, tag, page } = input ?? {};
    publishDue();
    let found = [...items.values()]
      .filter((item) => item.type === 'article' && item.status === 'published')
      .sort(byNewest);

    const byTag = tag !== undefined && tag !== null && tag !== '';
    if (byTag) {
      const wanted = findTag(tag);
      if (!wanted) return [];
      found = found.filter((item) => item.tags.includes(wanted.id));
    }

    const query = text(search).trim();
    if (query) {
      const parsed = parseSearch(query);
      found = found
        // Searching must not reveal what a protected item says.
        .filter((item) => !item.password)
        .map((item) => ({ item, rank: searchRank(item, parsed) }))
        .filter(({ rank }) => rank !== null)
        .sort((a, b) => a.rank - b.rank || byNewest(a.item, b.item))
        .map(({ item }) => item);
    }

    const number = Math.abs(Math.trunc(Number(text(page)))) || 1;
    let shown = found.slice((number - 1) * PER_PAGE, number * PER_PAGE);
    if (number === 1 && !byTag && !query) {
      // Sticky articles lead the front page, in addition to its usual ten.
      shown = [
        ...found.filter((item) => item.sticky),
        ...shown.filter((item) => !item.sticky),
      ];
    }
    return shown.map((item) => item.id);
  }

  function summary(id) {
    const item = findItem(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    if (item.excerpt.trim()) return plainWords(item.excerpt).join(' ');

    const teaser = item.content
      .split(/<!--more[\s\S]*?-->|<!--nextpage-->/)[0]
      .replace(
        /\[(caption|wp_caption|gallery|playlist|audio|video|embed)\b[^\]]*\](?:[\s\S]*?\[\/\1\])?/g,
        '',
      );
    const words = plainWords(teaser);
    if (words.length <= SUMMARY_WORDS) return words.join(' ');
    return `${words.slice(0, SUMMARY_WORDS).join(' ')} […]`;
  }

  /* ----- public interface ----- */

  return {
    addUser(input) {
      const role = input?.role ?? 'subscriber';
      if (!ROLES.includes(role)) return null;
      const user = { id: ++lastUser, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      const giveTo = options?.giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;

      publishDue();
      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status === 'trashed') removeItem(item);
        else moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save,

    get(id) {
      const item = findItem(id);
      return item && viewItem(item);
    },

    trash(id) {
      const item = findItem(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return viewItem(item);
    },

    restore(id) {
      const item = findItem(id);
      if (!item || item.status !== 'trashed') return null;
      takeFromTrash(item);
      return viewItem(item);
    },

    erase(id) {
      const item = findItem(id);
      if (!item) return null;
      const view = viewItem(item);
      removeItem(item);
      return view;
    },

    list,
    can,
    comment,

    moderate(commentId, status) {
      const found = comments.get(commentId);
      if (!found || !COMMENT_STATUSES.includes(status)) return null;
      found.status = status;
      // A decision made while the item is in the trash outlasts its return.
      items.get(found.item)?.trash?.comments.set(found.id, status);
      return viewComment(found);
    },

    getComment(id) {
      const found = comments.get(id);
      return found ? viewComment(found) : null;
    },

    tag(name) {
      const found = findTag(name);
      if (!found) return null;
      publishDue();
      let count = 0;
      for (const item of items.values()) {
        if (item.status === 'published' && item.tags.includes(found.id)) count++;
      }
      return { name: found.name, slug: found.slug, count };
    },

    history(id) {
      const item = items.get(id);
      if (!item) return null;
      return item.revisions.map(({ title, content }) => ({ title, content }));
    },

    summary,
  };
}
```

**WordPress defaults that may surprise you**
- **Restoring:** an item comes back from the trash as a draft, whatever it was before. Its slug and its comments' statuses are restored too.
- **Removing a user without `giveTo`:** their items go to the trash. Items already in the trash are erased.
- **Slugs:** drafts and pending items have an empty slug unless you give one. It is generated when the item is published, scheduled or made private.
- **Scheduling:** a publish date less than a minute ahead publishes straight away.
- **Who can comment:** pages and password-protected items refuse comments. Visitors must give a name and a valid email.
- **Comment checks:** duplicates are refused, as is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit. A first-time commenter is held for moderation, as is a comment with two or more links. Editors, administrators and the item's own author skip both checks.
- **Lists:** there are ten articles per page. Sticky articles are added at the top of page one only, so that page can be longer.

**Where I made my own choice**
- **Empty items:** WordPress refuses an article with no title, content or excerpt. I accept it, because your spec says every field except `author` is optional.
- **Search:** it covers articles only, since `list` is described as the list of articles. WordPress search also returns pages.
- **HTML filtering:** `save` doesn't say who is saving, so filtering depends on the role of the item's author. Unsafe HTML is stripped unless that author is an editor or administrator.
- **History:** the first save counts as a revision, as it does when you write in the WordPress editor. Saves that don't change the title, content or excerpt add nothing.