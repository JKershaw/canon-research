```js
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const FLOOD_WINDOW = 15_000;
const MAX_COMMENT_LINKS = 2;
const MAX_SLUG = 200;

const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const MANAGERS = new Set(['administrator', 'editor']);
const PUBLISHERS = new Set(['administrator', 'editor', 'author']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const UNFINISHED = new Set(['draft', 'pending']);
const LIVE = new Set(['published', 'scheduled']);

const words = (s) => s.trim().split(/\s+/);

// ---------------------------------------------------------------- markup

// Used for comments and, as WordPress does, for untrusted titles.
const BASIC_TAGS = new Map([
  ['a', new Set(['href', 'title'])],
  ['abbr', new Set(['title'])],
  ['b', new Set()],
  ['blockquote', new Set(['cite'])],
  ['cite', new Set()],
  ['code', new Set()],
  ['del', new Set(['datetime'])],
  ['em', new Set()],
  ['i', new Set()],
  ['q', new Set(['cite'])],
  ['s', new Set()],
  ['strike', new Set()],
  ['strong', new Set()],
]);

const RICH_ATTRIBUTES = new Set(words(`
  abbr align alt axis bgcolor border cellpadding cellspacing char charoff cite class color cols
  colspan controls coords datetime dir disabled download face headers height hidden href hreflang
  hspace id kind label lang longdesc loop loading muted name noshade nowrap open playsinline
  poster preload rel rev reversed role rows rowspan rules scope size span src srclang start style
  summary tabindex target title type usemap valign value vspace width xml:lang shape sizes srcset
  decoding fetchpriority`));

const RICH_TAGS = new Map(words(`
  a abbr acronym address area article aside audio b bdo big blockquote br button caption cite code
  col colgroup dd del details dfn div dl dt em fieldset figcaption figure font footer h1 h2 h3 h4
  h5 h6 header hgroup hr i img ins kbd label legend li main map mark menu nav ol p pre q rb rp rt
  rtc ruby s samp section small span strike strong sub summary sup table tbody td tfoot th thead
  tr track tt u ul var video`).map((tag) => [tag, RICH_ATTRIBUTES]));

const URL_ATTRIBUTES = new Set(['href', 'src', 'cite', 'longdesc', 'poster', 'usemap']);
const SAFE_PROTOCOLS = new Set(words(`
  http https ftp ftps mailto news irc irc6 ircs gopher nntp feed telnet mms rtsp sms svn tel fax
  xmpp webcal urn`));

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', ndash: '–',
  mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©',
  reg: '®', trade: '™', bull: '•', middot: '·', deg: '°', times: '×', euro: '€', pound: '£',
  yen: '¥', cent: '¢', sect: '§', para: '¶', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç',
  uuml: 'ü', ouml: 'ö', auml: 'ä', szlig: 'ß', ntilde: 'ñ', colon: ':', Tab: '\t', NewLine: '\n',
};

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z][a-z0-9]*)(?=;));?/gi, (all, hex, dec, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : all;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

function isSafeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\ufeff]/g, '');
  const scheme = /^([^:/?#]*):/.exec(url);
  return !scheme || SAFE_PROTOCOLS.has(scheme[1].toLowerCase());
}

function isSafeAttribute(name, value) {
  if (URL_ATTRIBUTES.has(name)) return isSafeUrl(value);
  if (name === 'srcset') return value.split(',').every((part) => isSafeUrl(part));
  if (name === 'style') {
    return !/[\\<>]|\/\*|url\s*\(|expression|javascript|behavior|-moz-binding|@import/i
      .test(decodeEntities(value));
  }
  return true;
}

/** Reads the tag starting at `start`; returns null when it is never closed. */
function readTag(html, start) {
  const head = /<(\/?)([a-z][^\s/>]*)/iy;
  head.lastIndex = start;
  const opening = head.exec(html);
  if (!opening) return null;

  const attributes = [];
  const end = /[\s/]*>/y;
  const attribute = /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)))?/y;
  let at = head.lastIndex;
  while (at < html.length) {
    end.lastIndex = at;
    if (end.test(html)) {
      return { closing: opening[1] === '/', name: opening[2].toLowerCase(), attributes, end: end.lastIndex };
    }
    attribute.lastIndex = at;
    const found = attribute.exec(html);
    if (found) {
      attributes.push([found[1].toLowerCase(), found[2] ?? found[3] ?? found[4] ?? null]);
      at = attribute.lastIndex;
    } else {
      at += 1;
    }
  }
  return null;
}

/**
 * Rebuilds markup from an allowlist. Kept tags are written out afresh, so
 * nothing in the output depends on how a browser would read broken input.
 */
function sanitize(html, allowed, { keepNotes = false, ugc = false } = {}) {
  let out = '';
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) return out + html.slice(at);
    out += html.slice(at, open);

    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close !== -1) {
        // Block markers and <!--more--> are comments, so harmless ones stay.
        const note = html.slice(open + 4, close);
        if (keepNotes && !/[<>]/.test(note)) out += `<!--${note}-->`;
        at = close + 3;
        continue;
      }
    }

    const tag = html.indexOf('>', open) === -1 ? null : readTag(html, open);
    if (!tag) {
      // A "<" before a space or digit can never start a tag; escape the rest.
      out += /[\s\d]/.test(html[open + 1] ?? '') ? '<' : '&lt;';
      at = open + 1;
      continue;
    }
    at = tag.end;

    if (tag.name === 'script' && !tag.closing) {
      const close = /<\/script[^>]*>/gi;
      close.lastIndex = at;
      at = close.exec(html) ? close.lastIndex : html.length;
      continue;
    }
    const permitted = allowed.get(tag.name);
    if (!permitted) continue;
    if (tag.closing) {
      out += `</${tag.name}>`;
      continue;
    }

    const seen = new Set();
    let built = `<${tag.name}`;
    for (const [name, value] of tag.attributes) {
      const known = permitted.has(name)
        || (permitted === RICH_ATTRIBUTES && /^(?:data|aria)-[a-z0-9_-]+$/.test(name));
      if (!known || seen.has(name) || !isSafeAttribute(name, value ?? '')) continue;
      seen.add(name);
      built += value === null
        ? ` ${name}`
        : ` ${name}="${value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`;
    }
    if (ugc && tag.name === 'a' && seen.has('href')) built += ' rel="nofollow ugc"';
    out += `${built}>`;
  }
  return out;
}

const INLINE_TAGS = new Set(words(`
  a abbr acronym b bdo big cite code del dfn em font i ins kbd label mark q s samp small span
  strike strong sub sup tt u var`));

function stripTags(html, blockGap = '') {
  return html
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?([a-z][^\s/>]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi,
      (_, name) => (INLINE_TAGS.has(name.toLowerCase()) ? '' : blockGap));
}

// ---------------------------------------------------------------- text

function toText(value) {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

const LETTERS = {
  ß: 's', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', œ: 'oe', Œ: 'OE', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D',
  þ: 'th', Þ: 'TH', ł: 'l', Ł: 'L', ı: 'i', ħ: 'h', Ħ: 'H', '€': 'E', '£': '', '×': 'x',
};

function truncateSlug(slug, max) {
  if (slug.length <= max) return slug;
  let cut = slug.slice(0, max);
  // Never leave half of a percent-encoded character behind.
  while (cut) {
    try {
      decodeURIComponent(cut);
      break;
    } catch {
      cut = cut.slice(0, -1);
    }
  }
  return cut.replace(/-+$/, '');
}

function slugify(text) {
  const plain = stripTags(text)
    .replace(/[\ud800-\udfff]/gu, '')
    .normalize('NFD')
    .replace(/([a-z])[\u0300-\u036f]+/gi, '$1')
    .normalize('NFC')
    .replace(/[ßæÆøØœŒđĐðÐþÞłŁıħĦ€£×]/g, (c) => LETTERS[c])
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);/g, '-')
    .replace(/&[^\s;]+;/g, '')
    .replace(/[\u00a0\u2010-\u2015/.]/g, '-')
    .replace(/[¡¿«»‹›‘’‚‛“”„‟•©®°…™´ˊˋ\u0300-\u0304\u200b-\u200f\u2028-\u202e\ufeff]/g, '')
    .replace(/%(?![0-9a-f]{2})/g, '')
    .replace(/[^\u0080-\u{10ffff}%a-z0-9\s_-]/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/[^\u0000-\u007f]/gu, (c) => encodeURIComponent(c).toLowerCase())
    .replace(/^-+|-+$/g, '');
  return truncateSlug(plain, MAX_SLUG);
}

const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const STOPWORDS = new Set(words(`
  about an are as at be by com for from how in is it of on or that the this to was what when where
  who will with www`));

function parseSearch(raw) {
  const terms = [];
  for (const found of raw.match(/"[^"]*(?:"|$)|[^\s",+]+/g) ?? []) {
    const term = found.replace(/^["'\s]+|["'\s]+$/g, '');
    if (!term || /^[a-z-]$/i.test(term) || STOPWORDS.has(term.toLowerCase())) continue;
    terms.push(fold(term));
  }
  const all = terms.length === 0 || terms.length > 9 ? [fold(raw)] : terms;
  return {
    count: all.length,
    wanted: all.filter((term) => !term.startsWith('-')),
    unwanted: all.filter((term) => term.startsWith('-')).map((term) => term.slice(1)).filter(Boolean),
    sentence: /(?:\s|^)-/.test(raw) ? null : fold(raw),
  };
}

/** Returns a relevance rank (lower is better), or null when there is no match. */
function rankMatch(item, query) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const has = (term) => title.includes(term) || excerpt.includes(term) || content.includes(term);
  if (!query.wanted.every(has) || query.unwanted.some(has)) return null;

  const { wanted, sentence, count } = query;
  if (count === 1) return wanted.length && title.includes(wanted[0]) ? 0 : 1;
  if (sentence && title.includes(sentence)) return 1;
  if (count < 7 && wanted.length) {
    if (wanted.every((term) => title.includes(term))) return 2;
    if (wanted.some((term) => title.includes(term))) return 3;
  }
  if (sentence && excerpt.includes(sentence)) return 4;
  if (sentence && content.includes(sentence)) return 5;
  return 6;
}

function countLinks(html) {
  const anchors = html.match(/<a [^>]*href/gi) ?? [];
  const rest = html.replace(/<a [^>]*>[\s\S]*?<\/a>/gi, ' ').replace(/<[^>]*>/g, ' ');
  // Bare addresses become links when shown, so they count as well.
  const bare = rest.match(/(?:https?|ftp):\/\/[^\s]+|\bwww\.[^\s]+|[^\s@]+@[^\s@]+\.[a-z]{2,}/gi) ?? [];
  return anchors.length + bare.length;
}

// ---------------------------------------------------------------- site

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = new Map(); // by slug
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;
  let lastTerm = 0;

  // ---- lookups

  /** Finds an item, first publishing it if its scheduled time has come. */
  function find(id) {
    const item = items.get(id);
    if (!item) return null;
    if (item.status === 'scheduled' && item.date <= now()) item.status = 'published';
    return item;
  }

  const allItems = () => [...items.keys()].map(find);
  const commentsOn = (id) => [...comments.values()].filter((c) => c.item === id);

  function viewItem(item) {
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
      tags: tagsOf(item).map((term) => term.name),
      // Trashing an item sets its comments aside without changing its count.
      comments: commentsOn(item.id).filter((c) => (c.setAside ?? c.status) === 'approved').length,
    };
  }

  const viewComment = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  // ---- tags (articles only)

  function tagsOf(item) {
    if (item.type !== 'article') return [];
    return [...item.terms].sort((a, b) => {
      const x = fold(a.name);
      const y = fold(b.name);
      return x < y ? -1 : x > y ? 1 : a.id - b.id;
    });
  }

  const cleanTagName = (name) => stripTags(toText(name)).replace(/\s+/g, ' ').trim();

  function findTerm(rawName) {
    const name = cleanTagName(rawName);
    if (!name) return null;
    const bySlug = terms.get(slugify(name));
    if (bySlug) return bySlug;
    const folded = fold(name);
    return [...terms.values()].find((term) => fold(term.name) === folded) ?? null;
  }

  function resolveTerms(names) {
    const found = new Set();
    for (const raw of names) {
      const name = cleanTagName(raw);
      if (!name) continue;
      let term = findTerm(name);
      if (!term) {
        const id = ++lastTerm;
        let slug = slugify(name) || String(id);
        for (let n = 2; terms.has(slug); n += 1) slug = `${slugify(name) || id}-${n}`;
        term = { id, name, slug };
        terms.set(slug, term);
      }
      found.add(term);
    }
    return [...found];
  }

  // ---- slugs

  function uniqueSlug(slug, { id, type, parent }) {
    const taken = new Set();
    for (const other of items.values()) {
      if (other.id === id || other.type !== type) continue;
      if (type === 'page' && other.parent !== parent) continue;
      taken.add(other.slug);
    }
    // Addresses the site needs for feeds, embeds and page numbers.
    const reserved = /^(?:feed|rdf|rss|rss2|atom|embed)$/.test(slug)
      || (type === 'page' && /^(?:page)?\d+$/.test(slug));
    if (!reserved && !taken.has(slug)) return slug;
    for (let n = 2; ; n += 1) {
      const candidate = `${truncateSlug(slug, MAX_SLUG - String(n).length - 1)}-${n}`;
      if (!taken.has(candidate)) return candidate;
    }
  }

  function trashedSlug(item) {
    if (!item.wantedSlug) return '';
    return uniqueSlug(`${truncateSlug(item.wantedSlug, MAX_SLUG - 9)}__trashed`, item);
  }

  // ---- trash

  function moveToTrash(item) {
    item.trashedFrom = item.status;
    item.status = 'trashed';
    item.wantedSlug = item.slug;
    item.slug = trashedSlug(item);
    for (const comment of commentsOn(item.id)) {
      comment.setAside = comment.status;
      comment.status = 'trashed';
    }
  }

  function takeFromTrash(item, status) {
    item.status = status;
    item.slug = item.wantedSlug;
    item.wantedSlug = null;
    item.trashedFrom = null;
    for (const comment of commentsOn(item.id)) {
      if (comment.setAside === null) continue;
      comment.status = comment.setAside;
      comment.setAside = null;
    }
  }

  function eraseItem(item) {
    for (const comment of commentsOn(item.id)) comments.delete(comment.id);
    items.delete(item.id);
    for (const child of items.values()) {
      if (child.parent === item.id) child.parent = item.parent;
    }
  }

  function makesLoop(id, parent) {
    const seen = new Set();
    for (let at = parent; at !== null && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  }

  // ---- permissions

  function mayChange(user, item) {
    if (!user) return false;
    if (MANAGERS.has(user.role)) return true;
    if (item.type === 'page' || item.author !== user.id) return false;
    if (user.role === 'author') return true;
    const status = item.status === 'trashed' ? item.trashedFrom : item.status;
    return user.role === 'contributor' && !LIVE.has(status);
  }

  function mayRead(user, item) {
    if (item.status === 'published') return true;
    return Boolean(user) && (item.author === user.id || MANAGERS.has(user.role));
  }

  // ---- public interface

  return {
    addUser(input) {
      const role = input?.role ?? 'subscriber';
      if (!ROLES.has(role)) return null;
      const user = { id: ++lastUser, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      const giveTo = options?.giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of allItems()) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status === 'trashed') eraseItem(item);
        else moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      const fields = input ?? {};
      const isNew = fields.id === undefined || fields.id === null;
      const old = isNew ? null : find(fields.id);
      if (!isNew && !old) return null;

      const type = fields.type ?? old?.type ?? 'article';
      let status = fields.status ?? old?.status ?? 'draft';
      if (!TYPES.has(type) || !STATUSES.has(status)) return null;

      const author = fields.author ?? old?.author;
      if ((isNew || author !== old.author) && !users.has(author)) return null;
      const role = users.get(author)?.role;
      const trusted = MANAGERS.has(role);

      const pick = (name, clean) => {
        if (fields[name] === undefined) return old?.[name] ?? '';
        const text = toText(fields[name]);
        return trusted ? text : clean(text);
      };
      const rich = (text) => sanitize(text, RICH_TAGS, { keepNotes: true });
      const title = pick('title', (text) => sanitize(text, BASIC_TAGS)).trim();
      const content = pick('content', rich);
      const excerpt = pick('excerpt', rich);
      if (!title && !content.trim() && !excerpt.trim()) return null;

      const id = old?.id ?? lastItem + 1;
      let parent = fields.parent === undefined ? old?.parent ?? null : fields.parent || null;
      if (parent !== null && parent !== old?.parent && parent !== id && !items.has(parent)) return null;
      if (parent !== null && makesLoop(id, parent)) parent = null;

      // Trashing through save applies the other changes first, then trashes.
      const trashAfter = status === 'trashed' && old?.status !== 'trashed';
      if (trashAfter) status = old?.status ?? 'draft';

      // An unfinished item has no fixed date until it is published or given one.
      const time = now();
      let date = old?.date ?? time;
      let floating = old?.floating ?? true;
      if (fields.date !== undefined && fields.date !== null) {
        if (!Number.isFinite(fields.date)) return null;
        date = fields.date;
        floating = false;
      } else if (floating && !UNFINISHED.has(status) && status !== 'trashed') {
        date = time;
        floating = false;
      }
      if (status === 'published' && date - time >= MINUTE) status = 'scheduled';
      else if (status === 'scheduled' && date - time < MINUTE) status = 'published';

      let tagNames = null;
      if (fields.tags !== undefined) {
        if (Array.isArray(fields.tags)) tagNames = fields.tags;
        else tagNames = toText(fields.tags).split(',');
      }

      // Nothing below this point can refuse.
      const item = old ?? {
        id,
        slug: '',
        status,
        wantedSlug: null,
        trashedFrom: null,
        terms: [],
        sticky: false,
        password: '',
        commentsOpen: type === 'article',
        revisions: [],
      };
      if (isNew) {
        lastItem = id;
        items.set(id, item);
      }
      const changed = old
        && (old.title !== title || old.content !== content || old.excerpt !== excerpt);

      if (item.status === 'trashed' && status !== 'trashed') takeFromTrash(item, status);
      Object.assign(item, { type, title, content, excerpt, status, date, floating, author, parent });
      if (tagNames && type === 'article') item.terms = resolveTerms(tagNames);
      if (fields.sticky !== undefined) item.sticky = Boolean(fields.sticky);
      if (fields.password !== undefined) item.password = toText(fields.password);
      if (status === 'private') item.password = '';

      const givenSlug = fields.slug === undefined ? null : slugify(toText(fields.slug));
      if (status === 'trashed') {
        if (givenSlug !== null) item.wantedSlug = givenSlug;
        item.slug = trashedSlug(item);
      } else {
        let slug = givenSlug ?? item.slug;
        if (status === 'pending' && !PUBLISHERS.has(role)) slug = '';
        if (!UNFINISHED.has(status)) {
          slug = uniqueSlug(slug || slugify(title) || String(id), item);
        }
        item.slug = slug;
      }

      if (changed) item.revisions.push({ title, content });
      if (trashAfter) moveToTrash(item);
      return viewItem(item);
    },

    get(id) {
      const item = find(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      const item = find(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return viewItem(item);
    },

    restore(id) {
      const item = find(id);
      if (!item || item.status !== 'trashed') return null;
      // Restored items come back as drafts so nothing goes live by surprise.
      takeFromTrash(item, 'draft');
      return viewItem(item);
    },

    erase(id) {
      const item = find(id);
      if (!item) return null;
      const last = viewItem(item);
      eraseItem(item);
      return last;
    },

    list(options) {
      const { search, tag, page } = options ?? {};
      const number = Math.max(1, Math.abs(Math.trunc(Number.isFinite(page) ? page : 1)));
      const newestFirst = (a, b) => b.date - a.date || b.id - a.id;
      let found = allItems()
        .filter((item) => item.type === 'article' && item.status === 'published')
        .sort(newestFirst);

      const hasTag = tag !== undefined && tag !== null && tag !== '';
      if (hasTag) {
        const term = findTerm(tag);
        if (!term) return [];
        found = found.filter((item) => item.terms.includes(term));
      }

      const text = toText(search).trim();
      if (text) {
        const query = parseSearch(text);
        found = found
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: rankMatch(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || newestFirst(a.item, b.item))
          .map(({ item }) => item);
      }

      let shown = found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE);
      if (number === 1 && !hasTag && !text) {
        // Sticky articles lead the first page, in addition to its usual ten.
        const isSticky = (item) => item.sticky && !item.password;
        shown = [...found.filter(isSticky), ...shown.filter((item) => !isSticky(item))];
      }
      return shown.map((item) => item.id);
    },

    can(userId, action, itemId) {
      const user = users.get(userId) ?? null;
      const item = find(itemId);
      if (action === 'publish') {
        // Also answerable before there is an item to ask about.
        if (!item && itemId !== undefined && itemId !== null) return false;
        return Boolean(user) && PUBLISHERS.has(user.role);
      }
      if (!item) return false;
      if (action === 'read') return mayRead(user, item);
      if (action === 'edit' || action === 'delete') return mayChange(user, item);
      return false;
    },

    comment(input) {
      const fields = input ?? {};
      const item = find(fields.item);
      if (!item || !item.commentsOpen || item.password) return null;
      if (item.status !== 'published' && item.status !== 'private') return null;

      const isVisitor = fields.user === undefined || fields.user === null;
      const user = isVisitor ? null : users.get(fields.user);
      if (!isVisitor && !user) return null;
      if (!mayRead(user, item)) return null;

      const name = isVisitor ? stripTags(toText(fields.name)).trim() : '';
      const email = isVisitor ? toText(fields.email).trim().toLowerCase() : '';
      if (isVisitor) {
        if (!name || name.length > 245) return null;
        if (email.length < 6 || email.length > 100) return null;
        if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)) return null;
      }

      const raw = toText(fields.text).trim();
      if (Buffer.byteLength(raw) > 65_525) return null;
      const text = sanitize(raw, BASIC_TAGS, { ugc: true }).trim();
      if (!text) return null;

      const parent = fields.parent || null;
      if (parent !== null) {
        const above = comments.get(parent);
        if (!above || above.item !== item.id || above.status !== 'approved') return null;
      }

      const time = now();
      const sameName = (c) => c.user === null && fold(c.name) === fold(name);
      const everyone = [...comments.values()];

      const duplicate = everyone.some((c) => c.item === item.id
        && c.parent === parent
        && c.status !== 'trashed'
        && c.text === text
        && (isVisitor ? c.user === null && (sameName(c) || c.email === email) : c.user === user.id));
      if (duplicate) return null;

      const isModerator = Boolean(user) && MANAGERS.has(user.role);
      const samePerson = (c) => (isVisitor ? c.user === null && c.email === email : c.user === user.id);
      if (!isModerator) {
        const latest = everyone
          .filter((c) => samePerson(c) && c.date >= time - HOUR)
          .reduce((max, c) => Math.max(max, c.date), -Infinity);
        if (time - latest < FLOOD_WINDOW) return null;
      }

      let approved = isModerator || (Boolean(user) && user.id === item.author);
      if (!approved && countLinks(text) < MAX_COMMENT_LINKS) {
        // People with an approved comment behind them skip moderation.
        approved = everyone.some((c) => c.status === 'approved'
          && samePerson(c)
          && (!isVisitor || sameName(c)));
      }

      const comment = {
        id: ++lastComment,
        item: item.id,
        text,
        status: approved ? 'approved' : 'held',
        parent,
        user: user?.id ?? null,
        name,
        email,
        date: time,
        setAside: null,
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      comment.status = status;
      comment.setAside = null;
      return viewComment(comment);
    },

    getComment(id) {
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    tag(name) {
      const term = findTerm(name);
      if (!term) return null;
      const count = allItems().filter((item) => item.type === 'article'
        && item.status === 'published'
        && item.terms.includes(term)).length;
      return { name: term.name, slug: term.slug, count };
    },

    history(id) {
      const item = find(id);
      return item ? item.revisions.map((revision) => ({ ...revision })) : null;
    },

    summary(id) {
      const item = find(id);
      if (!item) return null;
      if (item.password) return 'There is no excerpt because this is a protected post.';

      const toWords = (html) => stripTags(html, ' ').split(/[\n\r\t ]+/).filter(Boolean);
      if (item.excerpt.trim()) return decodeEntities(toWords(item.excerpt).join(' '));

      const teaser = item.content
        .split(/<!--nextpage-->/)[0]
        .split(/<!--more[\s\S]*?-->/)[0]
        .replace(
          /\[(caption|wp_caption|gallery|playlist|audio|video|embed)\b[^\]]*\](?:(?:(?!\[\1\b)[\s\S])*?\[\/\1\])?/g,
          '',
        );
      const all = toWords(teaser);
      const text = decodeEntities(all.slice(0, SUMMARY_WORDS).join(' '));
      return all.length > SUMMARY_WORDS ? `${text} […]` : text;
    },
  };
}
```

I haven't run this module. These are the choices most likely to surprise you:

**Where your rules left a gap**
- **Who is saving:** `save` doesn't say who is making the change, so the item's `author` (after the update) decides whether markup is filtered. An editor changing an author's article gets the author's filtering.
- **What gets filtered:** for authors and contributors I also remove event handlers, `javascript:` links, iframes and similar, as WordPress does.
- **Publishing pages:** I took "depends only on the role" literally, so authors get `true` for `publish` on pages too. WordPress would say no.
- **Search:** `list` only ever returns articles, even when searching. WordPress search also finds pages.

**WordPress defaults that refuse or hold comments**
- Pages, unpublished items and password-protected items don't take comments.
- Visitors must give a name and a valid email.
- Exact duplicates are refused, as is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit.
- A person's first comment is held, and so is any comment with two or more links. Comments from editors, administrators and the item's own author are approved straight away.
- Links in comments gain `rel="nofollow ugc"`.

**Other WordPress defaults**
- Restored items come back as drafts.
- Removing a user without `giveTo` trashes their items, and erases any that were already in the trash.
- Drafts have an empty slug until they are published, unless you give them one.
- Sticky articles are added to the first page on top of its usual ten.
- Only articles have tags.