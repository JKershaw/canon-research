This is a single ES module with no dependencies. I haven't run it.

```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);

const TRUSTED = new Set(['administrator', 'editor']); // any markup, everyone's items, moderation
const PUBLISHERS = new Set(['administrator', 'editor', 'author']);
const UNPUBLISHED = new Set(['draft', 'pending']); // no forced slug, date floats until publication

const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const SLUG_MAX = 200;
const MINUTE = 60_000;
const FLOOD_MS = 15_000;
const MAX_LINKS = 2;
const MAX_COMMENT = 65_525;
const TRASH_SUFFIX = '__trashed';
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';

const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this to was what ' +
    'when where who will with www').split(' ')
);

/* ---------- Markup ---------- */

const words = (s) => s.trim().split(/\s+/);

const COMMENT_TAGS = new Map([
  ['a', new Set(['href', 'title'])],
  ['abbr', new Set(['title'])],
  ['blockquote', new Set(['cite'])],
  ['del', new Set(['datetime'])],
  ['q', new Set(['cite'])],
  ...words('b cite code em i s strike strong').map((t) => [t, new Set()]),
]);

const ITEM_ATTRS = new Set(
  words(`abbr align alt axis background bgcolor border cellpadding cellspacing char charoff
    cite class clear color cols colspan controls coords datetime default dir disabled download
    face headers height hidden href hreflang hspace id kind label lang loading longdesc loop
    media muted name noshade nowrap open playsinline poster preload readonly rel rev reversed
    role rows rowspan rules scope shape size sizes span src srclang srcset start style summary
    tabindex target title type usemap valign value vspace width xml:lang`)
);

const ITEM_TAGS = new Map(
  words(`a abbr acronym address area article aside audio b bdo big blockquote br button caption
    cite code col colgroup dd del details dfn div dl dt em fieldset figcaption figure font footer
    h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label legend li main map mark menu nav ol p
    pre q rb rp rt rtc ruby s samp search section small source span strike strong sub summary sup
    table tbody td textarea tfoot th thead title tr track tt u ul var video`).map((t) => [
    t,
    ITEM_ATTRS,
  ])
);

const NO_TAGS = new Map();

const BLOCK_TAGS = new Set(
  words(`address article aside blockquote br caption dd details div dl dt fieldset figcaption
    figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr legend li main menu nav ol p pre
    section summary table tbody td tfoot th thead tr ul`)
);

const URL_ATTRS = new Set(['href', 'src', 'cite', 'poster', 'longdesc', 'background', 'usemap']);
const SAFE_SCHEMES = new Set(
  words(`http https ftp ftps mailto news irc irc6 ircs gopher nntp feed telnet mms rtsp sms svn
    tel fax xmpp webcal urn`)
);
const UNSAFE_CSS =
  /(?:javascript|vbscript|data)\s*:|expression\s*\(|behaviou?r\s*:|-moz-binding|@import|\\|\/\*/i;

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«',
  raquo: '»', bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°',
  times: '×', divide: '÷', euro: '€', pound: '£', yen: '¥', cent: '¢', sect: '§',
  para: '¶', shy: '\u00ad', iexcl: '¡', iquest: '¿', szlig: 'ß', agrave: 'à', aacute: 'á',
  acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ', ccedil: 'ç', egrave: 'è',
  eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
  ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
  ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', colon: ':', Tab: '\t', NewLine: '\n',
  Agrave: 'À', Aacute: 'Á', Auml: 'Ä', Aring: 'Å', AElig: 'Æ', Ccedil: 'Ç', Egrave: 'È',
  Eacute: 'É', Ntilde: 'Ñ', Ouml: 'Ö', Oslash: 'Ø', Uuml: 'Ü',
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z]+);)/g,
    (whole, hex, dec, name) => {
      if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
      const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : '\ufffd';
    }
  );
}

function safeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0\u00ad\u200b-\u200f\ufeff]/g, '');
  const scheme = /^([^/?#:]*):/.exec(url);
  return !scheme || SAFE_SCHEMES.has(scheme[1].toLowerCase());
}

/** Index of the ">" that closes the tag opened at `start`, or -1. */
function findTagEnd(html, start) {
  let quote = '';
  let previous = '';
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if ((ch === '"' || ch === "'") && previous === '=') {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
    if (!/\s/.test(ch)) previous = ch;
  }
  return html.indexOf('>', start);
}

function rebuildTag(name, source, allowedAttrs, ugcLinks) {
  let out = '<' + name;
  let hasHref = false;
  const seen = new Set();
  const pattern = /([^\s\/=>"'][^\s\/=>]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  for (const [, rawName, dq, sq, bare] of source.matchAll(pattern)) {
    const attr = rawName.toLowerCase();
    if (seen.has(attr)) continue;
    const generic = allowedAttrs === ITEM_ATTRS && /^(?:data|aria)-[a-z0-9_-]+$/.test(attr);
    if (!allowedAttrs.has(attr) && !generic) continue;
    const value = dq ?? sq ?? bare;
    if (value !== undefined) {
      if (URL_ATTRS.has(attr) && !safeUrl(value)) continue;
      if (attr === 'style' && UNSAFE_CSS.test(decodeEntities(value))) continue;
    }
    seen.add(attr);
    if (attr === 'href') hasHref = true;
    out += ' ' + rawName;
    if (value !== undefined) {
      const escaped = value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      out += `="${escaped}"`;
    }
  }
  if (ugcLinks && hasHref && name.toLowerCase() === 'a') out += ' rel="nofollow ugc"';
  return out + (/\/\s*$/.test(source) ? ' />' : '>');
}

/**
 * Allowlist filter. Scripts go with their contents; other disallowed tags go
 * and leave their text. Every tag that is kept is rebuilt from its parsed parts.
 */
function cleanMarkup(input, allowed, options = {}) {
  const { keepComments = false, ugcLinks = false, spaceBlocks = false, dropStyles = false } = options;
  const html = input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  let out = '';
  let i = 0;
  let commentsMayClose = true;

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);

    if (html.startsWith('<!--', lt)) {
      const end = commentsMayClose ? html.indexOf('-->', lt + 4) : -1;
      if (end === -1) {
        commentsMayClose = false;
        i = lt + 4;
        continue;
      }
      if (keepComments) {
        const body = cleanMarkup(html.slice(lt + 4, end), allowed);
        if (!/^-?>|--!?>/.test(body)) out += `<!--${body}-->`;
      }
      i = end + 3;
      continue;
    }

    const next = html[lt + 1];
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt);
      if (end === -1) {
        out += '&lt;';
        i = lt + 1;
      } else {
        i = end + 1;
      }
      continue;
    }

    const closing = next === '/';
    const nameStart = lt + (closing ? 2 : 1);
    if (!/[a-zA-Z]/.test(html[nameStart] ?? '')) {
      // A bare "<" is harmless only if nothing after it can turn it into a tag.
      out += next === undefined || /[\s\d=]/.test(next) ? '<' : '&lt;';
      i = lt + 1;
      continue;
    }

    const end = findTagEnd(html, nameStart);
    let nameEnd = nameStart;
    while (nameEnd < html.length && !/[\s\/>]/.test(html[nameEnd])) nameEnd++;
    const rawName = html.slice(nameStart, nameEnd);
    const name = rawName.toLowerCase();

    if (!closing && (name === 'script' || (dropStyles && name === 'style'))) {
      if (end === -1) break;
      const closer = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, 'gi');
      closer.lastIndex = end + 1;
      if (!closer.exec(html)) break; // never closed: the rest is script
      i = closer.lastIndex;
      continue;
    }

    if (end === -1) {
      out += '&lt;';
      i = lt + 1;
      continue;
    }

    if (allowed.has(name)) {
      out += closing
        ? `</${rawName}>`
        : rebuildTag(rawName, html.slice(nameEnd, end), allowed.get(name), ugcLinks);
    } else if (spaceBlocks && BLOCK_TAGS.has(name)) {
      out += ' ';
    }
    i = end + 1;
  }
  return out;
}

const plainLine = (text) => cleanMarkup(text, NO_TAGS).replace(/\s+/g, ' ').trim();

const toPlainText = (html) =>
  cleanMarkup(html, NO_TAGS, { spaceBlocks: true, dropStyles: true })
    .split(/[\n\r\t ]+/)
    .filter(Boolean);

function countLinks(html) {
  const anchors = html.match(/<a [^>]*href/gi)?.length ?? 0;
  const rest = html.replace(/<a [^>]*>[\s\S]*?<\/a>/gi, ' ').replace(/<[^>]*>/g, ' ');
  const bare = rest.match(/(?:\b(?:https?|ftp):\/\/|\bwww\.)[^\s<>]+/gi)?.length ?? 0;
  return anchors + bare;
}

/* ---------- Slugs ---------- */

const LETTERS = {
  ß: 's', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', ł: 'l', Ł: 'L',
  þ: 'th', Þ: 'TH', œ: 'oe', Œ: 'OE', ı: 'i', ħ: 'h', Ħ: 'H', ŧ: 't', Ŧ: 'T', ŋ: 'n', Ŋ: 'N',
  ĸ: 'k', ſ: 's', '€': 'E', '£': '', ª: 'a', º: 'o',
};

const removeAccents = (text) =>
  text
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[ßæÆøØđĐðÐłŁþÞœŒıħĦŧŦŋŊĸſ€£ªº]/g, (ch) => LETTERS[ch]);

function truncateSlug(slug, max) {
  if (slug.length <= max) return slug;
  let cut = slug.slice(0, max).replace(/%[0-9a-f]?$/, '');
  for (let n = 0; n < 3; n++) {
    try {
      decodeURIComponent(cut);
      break;
    } catch {
      cut = cut.replace(/%[0-9a-f]{2}$/, '');
    }
  }
  return cut.replace(/-+$/, '');
}

function slugify(text) {
  const slug = removeAccents(cleanMarkup(text, NO_TAGS))
    .replace(/\p{Cs}/gu, '')
    .toLowerCase()
    .replace(/%(?![0-9a-f]{2})/g, '')
    .replace(/&(?:nbsp|#160|ndash|#8211|mdash|#8212);/g, '-')
    .replace(/&[^\s;]+;/g, '')
    .replace(/[\u00a0\u2000-\u200a\u2010-\u2015\u2028\u2029\u202f\/.]/g, '-')
    .replace(
      /[\u00a1\u00a9\u00ab\u00ad\u00ae\u00b0\u00b4\u00bb\u00bf\u02ca\u0300\u0301\u0304\u030c\u200b-\u200f\u2018-\u201f\u2022\u2026\u2039\u203a\u2122\ufeff]/g,
      ''
    )
    .replace(/×/g, 'x')
    .replace(/[^\u0080-\u{10ffff}%a-z0-9\s_-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/[\u0080-\u{10ffff}]/gu, (ch) => encodeURIComponent(ch).toLowerCase())
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return truncateSlug(slug, SLUG_MAX);
}

/* ---------- Search ---------- */

const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function parseSearch(raw) {
  const sentence = raw.replace(/[\r\n]+/g, ' ').trim();
  const terms = [];
  for (const [match] of sentence.matchAll(/".*?(?:"|$)|(?:(?<=[\t ",+])|^)[^\t ",+]+/g)) {
    const term = /^".+"$/.test(match)
      ? match.replace(/^["']+|["']+$/g, '')
      : match.replace(/^["' ]+|["' ]+$/g, '');
    if (!term || /^[a-z-]$/i.test(term) || STOPWORDS.has(term.toLowerCase())) continue;
    terms.push(term);
  }
  const used = terms.length === 0 || terms.length > 9 ? [sentence] : terms;
  const include = [];
  const exclude = [];
  for (const term of used) {
    if (term.length > 1 && term.startsWith('-')) exclude.push(fold(term.slice(1)));
    else include.push(fold(term));
  }
  return {
    include,
    exclude,
    single: used.length === 1,
    sentence: /(?:\s|^)-/.test(sentence) ? null : fold(sentence),
  };
}

/** Relevance rank (lower is better), or null when the item does not match. */
function searchRank(item, query) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const found = (term) => title.includes(term) || excerpt.includes(term) || content.includes(term);
  if (!query.include.every(found) || query.exclude.some(found)) return null;

  const { include, sentence } = query;
  if (query.single) return include.length && title.includes(include[0]) ? 0 : 1;
  if (sentence !== null && title.includes(sentence)) return 1;
  if (include.length && include.length < 7) {
    if (include.every((term) => title.includes(term))) return 2;
    if (include.some((term) => title.includes(term))) return 3;
  }
  if (sentence !== null && excerpt.includes(sentence)) return 4;
  if (sentence !== null && content.includes(sentence)) return 5;
  return 6;
}

/* ---------- Site ---------- */

const asObject = (value) => (value !== null && typeof value === 'object' ? value : {});
const isEmail = (text) =>
  text.length >= 6 &&
  text.length <= 100 &&
  /^[a-z0-9!#$%&'*+\/=?^_`{|}~.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(text);
const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map();
  let nextUser = 1;
  let nextItem = 1;
  let nextComment = 1;
  let nextTag = 1;

  const roleOf = (userId) => users.get(userId)?.role;

  /** Publishes scheduled items whose time has come, and returns the current time. */
  function tick() {
    const time = Number(now());
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
    return time;
  }

  /* Views: callers only ever receive copies. */

  function viewItem(item) {
    let approved = 0;
    for (const c of comments.values()) {
      // Trashing an item hides its comments but does not change its number.
      if (c.item === item.id && (c.beforeTrash ?? c.status) === 'approved') approved++;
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
      tags: item.tags
        .map((id) => tags.get(id).name)
        .sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })),
      comments: approved,
    };
  }

  const viewComment = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  /* Tags */

  function findTag(name) {
    if (typeof name !== 'string') return null;
    const clean = plainLine(name);
    if (!clean) return null;
    const slug = slugify(clean);
    const key = fold(clean);
    let byName = null;
    for (const tag of tags.values()) {
      if (slug && tag.slug === slug) return tag;
      if (!byName && fold(tag.name) === key) byName = tag;
    }
    return byName;
  }

  function tagIds(names) {
    const ids = new Set();
    for (const raw of names) {
      const name = plainLine(raw);
      if (!name) continue;
      let tag = findTag(name);
      if (!tag) {
        const id = nextTag++;
        tag = { id, name, slug: slugify(name) || String(id) };
        tags.set(id, tag);
      }
      ids.add(tag.id);
    }
    return [...ids];
  }

  /* Items */

  function uniqueSlug(item, wanted) {
    const taken = (slug) => {
      if (RESERVED_SLUGS.has(slug)) return true;
      if (item.type === 'page' && /^(?:page)?\d+$/.test(slug)) return true;
      for (const other of items.values()) {
        if (other.id === item.id || other.type !== item.type || other.slug !== slug) continue;
        if (item.type === 'article' || other.parent === item.parent) return true;
      }
      return false;
    };
    if (!taken(wanted)) return wanted;
    for (let n = 2; ; n++) {
      const suffix = `-${n}`;
      const candidate = truncateSlug(wanted, SLUG_MAX - suffix.length) + suffix;
      if (!taken(candidate)) return candidate;
    }
  }

  function createsLoop(itemId, parentId) {
    const seen = new Set();
    for (let id = parentId; id !== null && id !== undefined && !seen.has(id); ) {
      if (id === itemId) return true;
      seen.add(id);
      id = items.get(id)?.parent;
    }
    return false;
  }

  function moveToTrash(item) {
    item.trash = { status: item.status, slug: item.slug };
    item.status = 'trashed';
    item.slug = uniqueSlug(
      item,
      truncateSlug(item.slug, SLUG_MAX - TRASH_SUFFIX.length) + TRASH_SUFFIX
    );
    for (const c of comments.values()) {
      if (c.item !== item.id) continue;
      c.beforeTrash = c.status;
      c.status = 'trashed';
    }
  }

  function bringBackComments(itemId) {
    for (const c of comments.values()) {
      if (c.item !== itemId || c.beforeTrash === null) continue;
      c.status = c.beforeTrash;
      c.beforeTrash = null;
    }
  }

  function eraseItem(item) {
    items.delete(item.id);
    for (const other of items.values()) {
      if (other.parent === item.id) other.parent = item.parent;
    }
    for (const c of [...comments.values()]) {
      if (c.item === item.id) comments.delete(c.id);
    }
  }

  function save(input) {
    const time = tick();
    if (input === null || typeof input !== 'object') return null;

    const existing = input.id == null ? null : items.get(input.id);
    if (existing === undefined) return null;

    for (const field of ['title', 'content', 'excerpt', 'slug', 'password']) {
      if (input[field] != null && typeof input[field] !== 'string') return null;
    }
    if (input.type != null && !TYPES.has(input.type)) return null;
    if (input.status != null && !STATUSES.has(input.status)) return null;
    if (input.author != null ? !users.has(input.author) : !existing) return null;
    if (input.date != null && !(Number.isFinite(input.date) && Math.abs(input.date) <= 8.64e15)) {
      return null;
    }
    if (
      input.tags != null &&
      !(Array.isArray(input.tags) && input.tags.every((name) => typeof name === 'string'))
    ) {
      return null;
    }

    // Work on a copy so that a refusal changes nothing.
    const next = existing
      ? { ...existing }
      : {
          id: nextItem,
          type: 'article',
          title: '',
          content: '',
          excerpt: '',
          slug: '',
          status: 'draft',
          date: time,
          dateFloats: true, // no date chosen yet: it becomes the time of publication
          author: null,
          parent: null,
          tags: [],
          sticky: false,
          password: '',
          revisions: [],
          trash: null,
        };

    for (const field of ['type', 'title', 'content', 'excerpt', 'author', 'password']) {
      if (input[field] != null) next[field] = input[field];
    }
    if (input.password === null) next.password = '';
    if (input.sticky != null) next.sticky = Boolean(input.sticky);
    if (next.type === 'page' || next.password) next.sticky = false;

    // Text
    const role = roleOf(next.author);
    if (!TRUSTED.has(role)) {
      next.title = cleanMarkup(next.title, COMMENT_TAGS);
      next.content = cleanMarkup(next.content, ITEM_TAGS, { keepComments: true });
      next.excerpt = cleanMarkup(next.excerpt, ITEM_TAGS, { keepComments: true });
    }
    next.title = next.title.trim();
    if (!next.title && !next.content && !next.excerpt) return null;

    // Parent: only pages form a hierarchy
    if (input.parent !== undefined) next.parent = input.parent;
    if (next.type === 'article') {
      next.parent = null;
    } else if (next.parent !== null) {
      if (input.parent != null && items.get(next.parent)?.type !== 'page') return null;
      if (createsLoop(next.id, next.parent)) next.parent = null;
    }

    // Status
    const toTrash = input.status === 'trashed' && next.status !== 'trashed';
    const fromTrash =
      next.status === 'trashed' && input.status != null && input.status !== 'trashed';
    if (fromTrash) {
      next.slug = next.trash.slug;
      next.trash = null;
    }
    if (input.status != null && !toTrash) next.status = input.status;
    const staysTrashed = next.status === 'trashed';

    // Date
    if (input.date === null) {
      next.date = time;
      next.dateFloats = true;
    } else if (input.date !== undefined) {
      next.date = input.date;
      next.dateFloats = false;
    }
    if (next.dateFloats && !staysTrashed && !UNPUBLISHED.has(next.status)) {
      next.date = time;
      next.dateFloats = false;
    }
    if (next.status === 'published' || next.status === 'scheduled') {
      next.status = next.date - time >= MINUTE ? 'scheduled' : 'published';
    }

    // Slug
    if (input.slug != null) {
      const slug = slugify(input.slug);
      if (staysTrashed) next.trash = { ...next.trash, slug };
      else next.slug = slug;
    }
    if (next.status === 'pending' && !PUBLISHERS.has(role)) next.slug = '';
    if (!staysTrashed && !UNPUBLISHED.has(next.status)) {
      next.slug = uniqueSlug(next, next.slug || slugify(next.title) || String(next.id));
    }

    // Nothing below can refuse.
    if (next.type === 'page') next.tags = [];
    else if (input.tags != null) next.tags = tagIds(input.tags);

    if (
      existing &&
      ['title', 'content', 'excerpt'].some((field) => existing[field] !== next[field])
    ) {
      next.revisions = [...existing.revisions, { title: next.title, content: next.content }];
    }

    if (!existing) nextItem++;
    items.set(next.id, next);
    if (fromTrash) bringBackComments(next.id);
    if (toTrash) moveToTrash(next);
    return viewItem(next);
  }

  /* Permissions */

  function can(userId, action, itemId) {
    tick();
    const item = items.get(itemId);
    if (!item) return false;
    const visitor = userId === null || userId === undefined;
    const role = visitor ? null : roleOf(userId);
    if (!visitor && !role) return false;

    const mayChange = () => {
      if (visitor) return false;
      if (TRUSTED.has(role)) return true;
      if (item.type === 'page' || item.author !== userId) return false;
      if (role === 'author') return true;
      const status = item.trash ? item.trash.status : item.status;
      return role === 'contributor' && status !== 'published' && status !== 'scheduled';
    };

    switch (action) {
      case 'read':
        return item.status === 'published' || (!visitor && item.author === userId) || mayChange();
      case 'edit':
      case 'delete':
        return mayChange();
      case 'publish':
        return PUBLISHERS.has(role);
      default:
        return false;
    }
  }

  /* Comments */

  function comment(input) {
    const time = tick();
    const { item: itemId, user, name, email, text, parent } = asObject(input);
    const item = items.get(itemId);
    if (!item || typeof text !== 'string') return null;

    const userId = user ?? null;
    if (userId !== null && !users.has(userId)) return null;

    // Pages are closed to comments by default; unpublished items always are.
    if (item.type !== 'article') return null;
    if (item.status !== 'published' && item.status !== 'private') return null;
    if (!can(userId, 'read', item.id)) return null;
    if (item.password && !can(userId, 'edit', item.id)) return null;

    let author = '';
    let address = '';
    if (userId === null) {
      author = typeof name === 'string' ? plainLine(name) : '';
      address = typeof email === 'string' ? email.trim() : '';
      if (!author || author.length > 245 || !isEmail(address)) return null;
    }

    if (text.length > MAX_COMMENT) return null;
    const body = cleanMarkup(text, COMMENT_TAGS, { ugcLinks: true }).trim();
    if (!body) return null;

    let parentId = null;
    const above = parent == null ? undefined : comments.get(parent);
    if (above && above.item === item.id) {
      if (above.status === 'held') return null;
      if (above.status === 'approved') parentId = above.id;
    }

    const moderator = TRUSTED.has(roleOf(userId));
    const mail = address.toLowerCase();
    let knownAuthor = false;
    for (const c of comments.values()) {
      const sameMail = userId === null && c.user === null && c.email.toLowerCase() === mail;
      const sameName = userId === null && c.user === null && c.name === author;
      const sameUser = userId !== null && c.user === userId;

      const duplicate =
        c.item === item.id && c.parent === parentId && c.text === body && c.status !== 'trashed';
      if (duplicate && (sameUser || sameMail || sameName)) return null;
      if (!moderator && (sameUser || sameMail) && time - c.time < FLOOD_MS) return null;
      if (c.status === 'approved' && (sameUser || (sameMail && sameName))) knownAuthor = true;
    }

    const trusted = moderator || (userId !== null && userId === item.author);
    const approved = trusted || (knownAuthor && countLinks(body) < MAX_LINKS);
    const created = {
      id: nextComment++,
      item: item.id,
      user: userId,
      name: author,
      email: address,
      text: body,
      status: approved ? 'approved' : 'held',
      parent: parentId,
      time,
      beforeTrash: null,
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  /* Public list */

  function list(options) {
    tick();
    const { search, tag, page } = asObject(options);
    const pageNumber = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
    const searching = typeof search === 'string' && search.trim() !== '';
    const byTag = tag !== undefined && tag !== null && tag !== '';

    let found = [...items.values()].filter((item) => item.status === 'published');

    if (byTag) {
      const wanted = findTag(tag);
      if (!wanted) return [];
      found = found.filter((item) => item.tags.includes(wanted.id));
    }

    if (searching) {
      // Search covers pages too, but never reveals protected items.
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

    let shown = found.slice((pageNumber - 1) * PER_PAGE, pageNumber * PER_PAGE);
    if (!searching && !byTag && pageNumber === 1) {
      // Sticky articles lead the first page, in addition to its usual articles.
      shown = [...found.filter((item) => item.sticky), ...shown.filter((item) => !item.sticky)];
    }
    return shown.map((item) => item.id);
  }

  function summary(id) {
    tick();
    const item = items.get(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    if (item.excerpt.trim()) return decodeEntities(toPlainText(item.excerpt).join(' ')).trim();

    const teaser = item.content
      .replace(/^\s*<!--nextpage-->/, '')
      .split('<!--nextpage-->')[0]
      .split(/<!--more[\s\S]*?-->/)[0]
      .replace(
        /\[(caption|wp_caption|embed|audio|video|playlist|gallery)\b[^\]]*\](?:[\s\S]*?\[\/\1\])?/g,
        ' '
      );
    const all = toPlainText(teaser);
    const text = decodeEntities(all.slice(0, SUMMARY_WORDS).join(' ')).trim();
    return all.length > SUMMARY_WORDS ? `${text} […]` : text;
  }

  return {
    addUser(input) {
      const role = asObject(input).role ?? 'subscriber';
      if (!ROLES.has(role)) return null;
      const user = { id: nextUser++, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      tick();
      const giveTo = asObject(options).giveTo ?? null;
      if (!users.has(id)) return null;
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

    save,

    get(id) {
      tick();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      tick();
      const item = items.get(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return viewItem(item);
    },

    restore(id) {
      tick();
      const item = items.get(id);
      if (!item || item.status !== 'trashed') return null;
      // Restored items come back as drafts, so nothing is republished by accident.
      item.status = 'draft';
      item.slug = item.trash.slug;
      item.trash = null;
      bringBackComments(item.id);
      return viewItem(item);
    },

    erase(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      const last = viewItem(item);
      eraseItem(item);
      return last;
    },

    list,
    can,
    comment,

    moderate(commentId, status) {
      tick();
      const found = comments.get(commentId);
      if (!found || !COMMENT_STATUSES.has(status)) return null;
      found.status = status;
      found.beforeTrash = null;
      return viewComment(found);
    },

    getComment(id) {
      tick();
      const found = comments.get(id);
      return found ? viewComment(found) : null;
    },

    tag(name) {
      tick();
      const found = findTag(name);
      if (!found) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.status === 'published' && item.tags.includes(found.id)) count++;
      }
      return { name: found.name, slug: found.slug, count };
    },

    history(id) {
      tick();
      const item = items.get(id);
      return item ? item.revisions.map((entry) => ({ ...entry })) : null;
    },

    summary,
  };
}
```

These are the choices most likely to surprise you. Most of them follow WordPress defaults.

**Items**
- **Drafts:** Draft and pending items have an empty slug unless you give one. If no date was chosen, the date becomes the time of publication.
- **Scheduling:** Publishing with a date a minute or more ahead makes the item `scheduled`. It becomes `published` once `now()` reaches that date.
- **Trash:** Restored items come back as drafts. Trashing adds `__trashed` to the slug, which frees the original for reuse.
- **Removing a user:** Without `giveTo`, their items go to the trash, and any already there are erased.
- **Pages:** Pages take no tags or comments. Authors and contributors can't edit or delete pages, even their own.
- **Who is saving:** `save` isn't told who is acting, so script filtering uses the role of the item's `author`. It also removes event handlers, `javascript:` links and tags such as `iframe`.

**Comments**
- **Visitors:** They must give a name and a valid email.
- **Approval:** Comments are held until that person has an earlier approved comment. Comments with two or more links are also held. Editors, administrators and the item's own author skip this.
- **Refusals:** Duplicates are refused, as is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit.
- **Links:** Links in comments gain `rel="nofollow ugc"`.

**Lists and permissions**
- **Lists:** There are ten articles per page, and sticky ones are added at the top of page one. Searches also find pages, but never password-protected items.
- **No matches:** `list` returns `[]` rather than `null`, as does `history` for an item with no revisions.
- **`publish`:** I took "depends only on the role" literally, so authors get `true` for pages too. WordPress itself would say no.