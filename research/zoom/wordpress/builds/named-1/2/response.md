```js
const MINUTE = 60_000;
const TRASH_LIFETIME = 30 * 24 * 60 * MINUTE;
const FLOOD_INTERVAL = 15_000;
const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const MAX_COMMENT_LINKS = 2;
const SLUG_LENGTH = 200;
const TRASHED_SUFFIX = '__trashed';

const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const ITEM_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const ACTIONS = new Set(['read', 'edit', 'publish', 'delete']);
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);
const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this to was ' +
    'what when where who will with www').split(' '),
);

/* ---------- text helpers ---------- */

const toText = (value) =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

const isUnfinished = (status) => status === 'draft' || status === 'pending';

/** Case- and accent-insensitive form, for comparing the way the database would. */
const fold = (text) => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

const stripTags = (text) =>
  text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<\/?[a-zA-Z!?][^>]*(?:>|$)/g, '');

const cleanName = (value) => stripTags(toText(value)).replace(/\s+/g, ' ').trim();

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  laquo: '«', raquo: '»', bull: '•', middot: '·', copy: '©', reg: '®',
  trade: '™', deg: '°', times: '×', euro: '€', pound: '£', colon: ':', Tab: '\t', NewLine: '\n',
};

function decodeEntities(text) {
  return text.replace(/&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    if (!(code > 0 && code <= 0x10ffff) || (code >= 0xd800 && code <= 0xdfff)) return whole;
    return code === 0xa0 ? ' ' : String.fromCodePoint(code);
  });
}

const LATIN = {
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D',
  ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH', ł: 'l', Ł: 'L', ħ: 'h', Ħ: 'H', ı: 'i', ĸ: 'k',
  ŋ: 'n', Ŋ: 'N', ŧ: 't', Ŧ: 'T', ſ: 's', ª: 'a', º: 'o', '€': 'E', '£': '',
};

const removeAccents = (text) =>
  text
    .normalize('NFD')
    .replace(/([A-Za-z])\p{M}+/gu, '$1')
    .normalize('NFC')
    .replace(/[ßẞæÆœŒøØđĐðÐþÞłŁħĦıĸŋŊŧŦſªº€£]/g, (c) => LATIN[c]);

/** Percent-encode non-ASCII characters, never cutting one in half at the limit. */
function encodeForSlug(text, limit = SLUG_LENGTH) {
  let out = '';
  for (const char of text.replace(/\p{Cs}/gu, '')) {
    const piece = char.codePointAt(0) < 128 ? char : encodeURIComponent(char).toLowerCase();
    if (out.length + piece.length > limit) break;
    out += piece;
  }
  return out;
}

function slugify(value) {
  let text = removeAccents(stripTags(toText(value)));
  text = text
    .replace(/%([a-fA-F0-9]{2})/g, '\u0001$1')
    .replace(/%/g, '')
    .replace(/\u0001/g, '%')
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);/g, '-')
    .replace(/[\u00a0\u2010-\u2015/]/g, '-')
    .replace(/×/g, 'x')
    // Punctuation that would otherwise be percent-encoded.
    .replace(/[\u00a1\u00bf\u00ab\u00bb\u2039\u203a\u2018-\u201f\u2022\u2026\u00a9\u00ae\u00b0\u2122\u00b4\u00ad\u02ca\u02cb\u0300-\u0304\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\ufffc]/g, '');
  return encodeForSlug(text)
    .replace(/&.+?;/g, '')
    .replace(/\./g, '-')
    .replace(/[^%a-z0-9\s_-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function truncateSlug(slug, limit) {
  if (slug.length <= limit) return slug;
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {
    // Not valid UTF-8: cut it as plain text.
  }
  return encodeForSlug(decoded, limit).replace(/-+$/, '');
}

const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

/** Markup to whitespace-normalised text. Entities remain encoded. */
const flatten = (html) =>
  stripTags(html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(BLOCK_TAG, ' '))
    .replace(/\s+/g, ' ')
    .trim();

function summarise(content) {
  const text = content
    .replace(/^<!--nextpage-->/, '')
    .split('<!--nextpage-->')[0]
    .split(/<!--more[\s\S]*?-->/)[0]
    .replace(/\[(caption|wp_caption|audio|video|playlist|embed)\b[^\]]*\][\s\S]*?\[\/\1\]/g, '')
    .replace(/\[(?:gallery|caption|wp_caption|audio|video|playlist|embed)\b[^\]]*\]/g, '');
  const flat = flatten(text);
  if (!flat) return '';
  const words = flat.split(' ');
  return words.length > SUMMARY_WORDS
    ? `${decodeEntities(words.slice(0, SUMMARY_WORDS).join(' '))} […]`
    : decodeEntities(flat);
}

/* ---------- comment helpers ---------- */

const COMMENT_TAGS = {
  a: ['href', 'title'], abbr: ['title'], acronym: ['title'], b: [], blockquote: ['cite'],
  cite: [], code: [], del: ['datetime'], em: [], i: [], q: ['cite'], s: [], strike: [], strong: [],
};

function isSafeUrl(url) {
  const plain = decodeEntities(url).replace(/[\u0000-\u0020\u007f-\u00a0]/g, '');
  const scheme = /^([^/?#]*?):/.exec(plain);
  return !scheme || /^(?:https?|ftps?|mailto|tel)$/i.test(scheme[1]);
}

/** Keep only the simple markup that untrusted commenters may use. */
function sanitizeComment(text) {
  return text.replace(/<!--[\s\S]*?(?:-->|$)|<\/?[a-zA-Z][^<>]*>|</g, (token) => {
    if (token === '<') return '&lt;';
    const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^<>]*)>$/.exec(token);
    if (!match) return '';
    const name = match[2].toLowerCase();
    if (!Object.hasOwn(COMMENT_TAGS, name)) return '';
    if (match[1]) return `</${name}>`;
    let attributes = '';
    for (const [, key, dq, sq, bare] of match[3].matchAll(
      /([a-zA-Z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g,
    )) {
      const attribute = key.toLowerCase();
      const value = dq ?? sq ?? bare;
      if (!COMMENT_TAGS[name].includes(attribute)) continue;
      if ((attribute === 'href' || attribute === 'cite') && !isSafeUrl(value)) continue;
      attributes += ` ${attribute}="${value.replace(/"/g, '&quot;')}"`;
    }
    return `<${name}${attributes}>`;
  });
}

/** Links in a comment, counting bare addresses since those become links too. */
function countLinks(text) {
  const anchors = text.match(/<a\s[^>]*href/gi)?.length ?? 0;
  const rest = stripTags(text.replace(/<a\s[^>]*href[^>]*>[\s\S]*?<\/a>/gi, ' '));
  const bare = rest.match(/\b(?:https?|ftp):\/\/[^\s<]+|\bwww\.[^\s<]+|[\w.+-]+@[\w-]+\.[\w.-]+/gi);
  return anchors + (bare?.length ?? 0);
}

const isEmail = (text) =>
  text.length >= 6 &&
  /^[a-z0-9!#$%&'*+/=?^_`{|}~.-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(text);

/* ---------- search ---------- */

function parseSearch(search) {
  const sentence = search.replace(/[\r\n]/g, '').trim();
  const raw = sentence.match(/".*?(?:"|$)|(?:(?<=[\t ",+])|^)[^\t ",+]+/g) ?? [];
  let terms = [];
  for (const piece of raw) {
    const term = piece.startsWith('"')
      ? piece.replace(/^["'\s]+|["'\s]+$/g, '')
      : piece.replace(/^["']+|["']+$/g, '');
    if (!term || /^[a-z-]$/i.test(term) || STOPWORDS.has(term.toLowerCase())) continue;
    terms.push(term);
  }
  // Nothing useful, or too much: look for the whole phrase instead.
  if (terms.length === 0 || terms.length > 9) terms = [sentence];

  const include = [];
  const exclude = [];
  for (const term of terms) {
    if (term.startsWith('-') && term.length > 1) exclude.push(fold(term.slice(1)));
    else include.push(fold(term));
  }
  return {
    include,
    exclude,
    multiple: terms.length > 1,
    sentence: /(?:\s|^)-/.test(sentence) ? null : fold(sentence),
  };
}

/** Relevance rank, lower being better, or null when the item does not match. */
function rankMatch(item, query) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const found = (term) => title.includes(term) || excerpt.includes(term) || content.includes(term);
  if (!query.include.every(found) || query.exclude.some(found)) return null;

  const { include, sentence } = query;
  if (include.length === 0) return 0;
  if (!query.multiple) return title.includes(include[0]) ? 0 : 1;
  if (sentence !== null && title.includes(sentence)) return 1;
  if (include.length < 7) {
    if (include.every((term) => title.includes(term))) return 2;
    if (include.some((term) => title.includes(term))) return 3;
  }
  if (sentence !== null && excerpt.includes(sentence)) return 4;
  if (sentence !== null && content.includes(sentence)) return 5;
  return 6;
}

const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

/* ---------- the site ---------- */

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = new Map(); // slug -> { name, slug }
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;
  let lastTerm = 0;
  let nextSweep = Infinity;

  /* ----- time ----- */

  const sweepBy = (time) => {
    nextSweep = Math.min(nextSweep, time);
  };

  /** Read the clock and carry out whatever has fallen due since last time. */
  function tick() {
    const time = now();
    if (time < nextSweep) return time;
    nextSweep = Infinity;
    for (const item of [...items.values()]) {
      if (item.status === 'scheduled') {
        if (item.date <= time) item.status = 'published';
        else sweepBy(item.date);
      } else if (item.trash) {
        const due = item.trash.at + TRASH_LIFETIME;
        if (time > due) destroyItem(item);
        else sweepBy(due + 1);
      }
    }
    for (const comment of [...comments.values()]) {
      if (comment.trashedAt === null) continue;
      const due = comment.trashedAt + TRASH_LIFETIME;
      if (time > due) destroyComment(comment);
      else sweepBy(due + 1);
    }
    return time;
  }

  /* ----- views ----- */

  function commentCount(item) {
    let count = 0;
    for (const comment of item.comments) {
      // Comments put away along with their item keep counting towards it.
      const status = item.trash?.comments.get(comment.id) ?? comment.status;
      if (status === 'approved') count += 1;
    }
    return count;
  }

  const viewItem = (item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    content: item.content,
    slug: item.slug,
    status: item.status,
    date: item.date,
    author: item.author,
    parent: item.parent,
    tags: item.tags.map((term) => term.name),
    comments: commentCount(item),
  });

  const viewComment = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  /* ----- slugs and tags ----- */

  function uniqueSlug(slug, item) {
    const isPage = item.type === 'page';
    const taken = (candidate) => {
      for (const other of items.values()) {
        if (other.id === item.id || other.slug !== candidate || other.type !== item.type) continue;
        if (!isPage || other.parent === item.parent) return true;
      }
      return false;
    };
    const reserved = RESERVED_SLUGS.has(slug) || (isPage && /^(?:page)?\d+$/.test(slug));
    if (!reserved && !taken(slug)) return slug;
    for (let n = 2; ; n += 1) {
      const suffix = `-${n}`;
      const candidate = truncateSlug(slug, SLUG_LENGTH - suffix.length) + suffix;
      if (!taken(candidate)) return candidate;
    }
  }

  function findTerm(value) {
    const name = cleanName(value);
    if (!name) return null;
    const bySlug = terms.get(slugify(name));
    if (bySlug) return bySlug;
    const folded = fold(name);
    for (const term of terms.values()) if (fold(term.name) === folded) return term;
    return null;
  }

  function resolveTags(value) {
    const names = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
    const found = new Set();
    for (const raw of names) {
      const name = cleanName(raw);
      if (!name) continue;
      let term = findTerm(name);
      if (!term) {
        lastTerm += 1;
        let slug = slugify(name) || String(lastTerm);
        while (terms.has(slug)) slug += '-2';
        term = { name, slug };
        terms.set(slug, term);
      }
      found.add(term);
    }
    return [...found].sort((a, b) => a.name.localeCompare(b.name));
  }

  /* ----- item lifecycle ----- */

  function trashItem(item, time) {
    const statuses = new Map();
    for (const comment of item.comments) {
      statuses.set(comment.id, comment.status);
      comment.status = 'trashed';
    }
    item.trash = { at: time, status: item.status, slug: item.slug, comments: statuses };
    item.status = 'trashed';
    item.sticky = false;
    // Free the address for other items while this one is in the trash.
    item.slug = uniqueSlug(
      truncateSlug(item.slug, SLUG_LENGTH - TRASHED_SUFFIX.length) + TRASHED_SUFFIX,
      item,
    );
    sweepBy(time + TRASH_LIFETIME + 1);
  }

  /** Take an item out of the trash. It always comes back as a draft. */
  function untrashItem(item) {
    const { slug, comments: statuses } = item.trash;
    for (const comment of item.comments) {
      if (statuses.has(comment.id)) comment.status = statuses.get(comment.id);
    }
    item.trash = null;
    item.status = 'draft';
    item.slug = slug;
  }

  function destroyItem(item) {
    for (const comment of item.comments) comments.delete(comment.id);
    for (const other of items.values()) {
      if (other.parent === item.id) other.parent = item.parent;
    }
    items.delete(item.id);
  }

  function destroyComment(comment) {
    const item = items.get(comment.item);
    for (const other of item?.comments ?? []) {
      if (other.parent === comment.id) other.parent = comment.parent;
    }
    item?.comments.delete(comment);
    item?.trash?.comments.delete(comment.id);
    comments.delete(comment.id);
  }

  function wouldLoop(id, parent) {
    const seen = new Set();
    for (let at = parent; at !== null && at !== undefined && !seen.has(at); at = items.get(at)?.parent) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  }

  function recordRevision(item) {
    const { title, content, excerpt, revisions } = item;
    const last = revisions.at(-1);
    if (!last) {
      if (!title && !content && !excerpt) return;
    } else {
      const normal = (text) =>
        text.trim().replace(/\r\n?/g, '\n').replace(/\n+/g, '\n').replace(/[ \t]+/g, ' ');
      const same = ['title', 'content', 'excerpt'].every((k) => normal(last[k]) === normal(item[k]));
      if (same) return;
    }
    revisions.push({ title, content, excerpt });
  }

  /* ----- permissions ----- */

  const isModerator = (user) => user?.role === 'administrator' || user?.role === 'editor';

  function allowed(userId, action, item) {
    if (!ACTIONS.has(action)) return false;
    const visitor = userId === null || userId === undefined;
    const user = visitor ? null : users.get(userId);
    if (!visitor && !user) return false;
    if (action === 'read' && item.status === 'published') return true;
    if (visitor) return false;
    if (isModerator(user)) return true;

    if (item.author !== user.id) return false;
    if (action === 'read') return true;
    if (item.type === 'page') return false;
    if (user.role === 'author') return true;
    if (user.role !== 'contributor' || action === 'publish') return false;
    // A contributor loses control of their work once it has been accepted.
    const status = item.trash ? item.trash.status : item.status;
    return status !== 'published' && status !== 'scheduled';
  }

  /* ----- public methods ----- */

  return {
    addUser(options) {
      const role = options?.role ?? 'subscriber';
      if (!ROLES.has(role)) return null;
      lastUser += 1;
      users.set(lastUser, { id: lastUser, role });
      return { id: lastUser, role };
    },

    removeUser(id, options) {
      const time = tick();
      if (!users.has(id)) return null;
      const giveTo = options?.giveTo ?? null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.trash) destroyItem(item);
        else trashItem(item, time);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      const time = tick();
      const fields = input ?? {};
      const isNew = fields.id === undefined || fields.id === null;
      const existing = isNew ? null : items.get(fields.id);
      if (!isNew && !existing) return null;

      // Check everything before changing anything.
      const type = fields.type ?? existing?.type ?? 'article';
      const requested = fields.status ?? null;
      const author = fields.author ?? existing?.author;
      if (!TYPES.has(type)) return null;
      if (requested !== null && !ITEM_STATUSES.has(requested)) return null;
      if ((isNew || author !== existing.author) && !users.has(author)) return null;
      if (fields.date !== undefined && fields.date !== null && !Number.isFinite(fields.date)) return null;

      let parent = fields.parent === undefined ? (existing?.parent ?? null) : fields.parent || null;
      if (type !== 'page') parent = null;
      if (parent !== null && parent !== existing?.parent) {
        if (items.get(parent)?.type !== 'page') return null;
        if (existing && wouldLoop(existing.id, parent)) parent = null;
      }

      let item = existing;
      if (isNew) {
        lastItem += 1;
        item = {
          id: lastItem, title: '', content: '', excerpt: '', slug: '', status: 'draft',
          date: time, floating: true, tags: [], sticky: false, password: '',
          comments: new Set(), revisions: [], trash: null,
        };
        items.set(item.id, item);
      }

      if (item.trash && requested !== null && requested !== 'trashed') untrashItem(item);

      item.type = type;
      item.author = author;
      item.parent = parent;
      if (fields.title !== undefined) item.title = toText(fields.title).trim();
      if (fields.content !== undefined) item.content = toText(fields.content);
      if (fields.excerpt !== undefined) item.excerpt = toText(fields.excerpt);
      if (fields.password !== undefined) item.password = toText(fields.password);
      if (fields.sticky !== undefined) item.sticky = Boolean(fields.sticky);
      if (type === 'page') item.tags = [];
      else if (fields.tags !== undefined) item.tags = resolveTags(fields.tags);

      // An unfinished item has no date of its own until someone picks one.
      if (fields.date !== undefined) {
        item.floating = fields.date === null;
        if (!item.floating) item.date = fields.date;
      }

      if (item.trash) {
        if (fields.slug !== undefined) item.trash.slug = slugify(fields.slug);
        item.sticky = false;
      } else {
        if (item.floating) item.date = time;
        let status = requested === null || requested === 'trashed' ? item.status : requested;
        if (status === 'published' || status === 'scheduled') {
          status = item.date - time >= MINUTE ? 'scheduled' : 'published';
        }
        item.status = status;
        if (status === 'scheduled') sweepBy(item.date);

        if (status === 'private') item.password = '';
        if (type === 'page' || status === 'private' || item.password) item.sticky = false;

        if (fields.slug !== undefined) item.slug = slugify(fields.slug);
        if (!isUnfinished(status)) {
          item.floating = false;
          item.slug = uniqueSlug(item.slug || slugify(item.title) || String(item.id), item);
        }
      }

      recordRevision(item);
      if (requested === 'trashed' && !item.trash) trashItem(item, time);
      return viewItem(item);
    },

    get(id) {
      tick();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      const time = tick();
      const item = items.get(id);
      if (!item || item.trash) return null;
      trashItem(item, time);
      return viewItem(item);
    },

    restore(id) {
      tick();
      const item = items.get(id);
      if (!item?.trash) return null;
      untrashItem(item);
      return viewItem(item);
    },

    erase(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      const view = viewItem(item);
      destroyItem(item);
      return view;
    },

    list(options) {
      tick();
      const { search, tag, page } = options ?? {};
      const searchText = toText(search).trim();
      const hasTag = tag !== undefined && tag !== null && tag !== '';
      const pageNumber = Math.max(1, Math.abs(Math.trunc(Number(toText(page)))) || 1);

      let found = [...items.values()].filter(
        (item) => item.type === 'article' && item.status === 'published',
      );
      if (hasTag) {
        const term = findTerm(tag);
        if (!term) return [];
        found = found.filter((item) => item.tags.includes(term));
      }
      if (searchText) {
        const query = parseSearch(searchText);
        found = found
          // Searching must not reveal what is behind a password.
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: rankMatch(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || newestFirst(a.item, b.item))
          .map(({ item }) => item);
      } else {
        found.sort(newestFirst);
      }

      let shown = found.slice((pageNumber - 1) * PER_PAGE, pageNumber * PER_PAGE);
      // Sticky articles lead the front page, in addition to their usual place.
      if (pageNumber === 1 && !searchText && !hasTag) {
        shown = [...found.filter((item) => item.sticky), ...shown.filter((item) => !item.sticky)];
      }
      return shown.map((item) => item.id);
    },

    can(user, action, item) {
      tick();
      const target = items.get(item);
      return target ? allowed(user, action, target) : false;
    },

    comment(input) {
      const time = tick();
      const fields = input ?? {};
      const item = items.get(fields.item);
      // Pages are closed to comments by default.
      if (!item || item.type !== 'article' || item.password) return null;
      if (item.status !== 'published' && item.status !== 'private') return null;

      const userId = fields.user ?? null;
      const user = userId === null ? null : users.get(userId);
      if (userId !== null && !user) return null;
      if (!allowed(userId, 'read', item)) return null;

      const name = user ? '' : cleanName(fields.name);
      const email = user ? '' : toText(fields.email).trim();
      if (!user && (!name || name.length > 245 || email.length > 100 || !isEmail(email))) return null;

      let text = toText(fields.text).trim();
      if (!isModerator(user)) text = sanitizeComment(text).trim();
      if (!text || Buffer.byteLength(text) > 65525) return null;

      const parent = fields.parent || null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== 'approved') return null;
      }

      const sameWriter = (other) =>
        user
          ? other.user === user.id
          : other.user === null &&
            fold(other.name) === fold(name) &&
            fold(other.email) === fold(email);

      for (const other of item.comments) {
        const duplicate =
          other.status !== 'trashed' &&
          other.parent === parent &&
          fold(other.text) === fold(text) &&
          sameWriter(other);
        if (duplicate) return null;
      }

      let status = 'approved';
      if (!isModerator(user)) {
        let knownWriter = false;
        for (const other of comments.values()) {
          const sameSource = user
            ? other.user === user.id
            : other.user === null && fold(other.email) === fold(email);
          if (sameSource && time - other.at < FLOOD_INTERVAL) return null;
          if (other.status === 'approved' && sameWriter(other)) knownWriter = true;
        }
        const ownArticle = user !== null && item.author === user.id;
        if (!ownArticle && (!knownWriter || countLinks(text) >= MAX_COMMENT_LINKS)) status = 'held';
      }

      lastComment += 1;
      const comment = {
        id: lastComment, item: item.id, user: user ? user.id : null, name, email, text,
        status, parent, at: time, trashedAt: null,
      };
      comments.set(comment.id, comment);
      item.comments.add(comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      const time = tick();
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      // A decision made while the item is in the trash outlasts its return.
      items.get(comment.item)?.trash?.comments.delete(comment.id);
      if (status !== 'trashed') {
        comment.trashedAt = null;
      } else if (comment.trashedAt === null) {
        comment.trashedAt = time;
        sweepBy(time + TRASH_LIFETIME + 1);
      }
      comment.status = status;
      return viewComment(comment);
    },

    getComment(id) {
      tick();
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    tag(name) {
      tick();
      const term = findTerm(name);
      if (!term) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.status === 'published' && item.tags.includes(term)) count += 1;
      }
      return { name: term.name, slug: term.slug, count };
    },

    history(id) {
      tick();
      const item = items.get(id);
      return item ? item.revisions.map(({ title, content }) => ({ title, content })) : null;
    },

    summary(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return 'There is no excerpt because this is a protected post.';
      if (item.excerpt.trim()) return decodeEntities(flatten(item.excerpt));
      return summarise(item.content);
    },
  };
}
```

I haven't run this code.

**WordPress defaults that may surprise you**
- **Restoring:** `restore` always brings an item back as a draft, whatever its status was before. Its slug and comment statuses come back too.
- **Trash:** trashed items and comments are erased after 30 days, based on `now()`.
- **Removing a user:** without `giveTo`, their items go to the trash, and any already there are erased. An unknown `giveTo` is refused.
- **Who can comment:** pages and password-protected items refuse comments. Visitors must give a name and a valid email.
- **Comment limits:** exact duplicates are refused. So is a second comment within 15 seconds from the same person, unless they are an editor or administrator. Tests with a frozen clock will run into this.
- **Comment approval:** a first comment is held until that person has one approved. Comments with two or more links are also held. Editors, administrators and the article's own author skip both checks.
- **Sticky articles:** they are added to the top of page 1, so that page can hold more than 10 items.

**Where I departed from WordPress**
- **Empty items:** an item with only an `author` is accepted, because your spec says every other field is optional.
- **Search:** `list({ search })` returns only articles, because you describe it as the list of articles. WordPress's own search also includes pages.
- **History:** the first saved version is included, so the original text is never lost.
- **Publishing rights:** `can(user, "publish", item)` also requires permission to edit that item, so authors can't publish each other's work.

Item content is stored exactly as given, because `save` isn't told who is saving. Sanitise it before showing HTML from less trusted authors.