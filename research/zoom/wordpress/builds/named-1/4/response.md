```js
const ROLES = ['administrator', 'editor', 'author', 'contributor', 'subscriber'];
const TYPES = ['article', 'page'];
const ITEM_STATUSES = ['draft', 'pending', 'scheduled', 'published', 'private', 'trashed'];
const COMMENT_STATUSES = ['approved', 'held', 'spam', 'trashed'];
const ACTIONS = ['read', 'edit', 'publish', 'delete'];

const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const SLUG_LENGTH = 200;
const SCHEDULE_THRESHOLD = 60_000; // closer than this counts as "now"
const FLOOD_INTERVAL = 15_000;
const HELD_LINK_COUNT = 2;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';
const TRASHED_SUFFIX = '__trashed';
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);
const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this ' +
    'to was what when where who will with www').split(' ')
);

/* ---------- text helpers ---------- */

const asObject = (v) => (v !== null && typeof v === 'object' ? v : {});

const asText = (v) => {
  if (typeof v === 'string') return v;
  return typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';
};

const stripTags = (s) =>
  s.replace(/<!--[\s\S]*?(?:-->|$)|<[/!?a-z][^>]*(?:>|$)/gi, '');

/** Case- and accent-insensitive form, like the default database collation. */
const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const normalizeWhitespace = (s) =>
  s.trim().replace(/\r/g, '\n').replace(/\n+/g, '\n').replace(/[ \t]+/g, ' ');

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', bull: '•', middot: '·',
  copy: '©', reg: '®', trade: '™', deg: '°', times: '×', euro: '€',
  pound: '£', colon: ':', tab: '\t', newline: '\n',
};

const decodeEntities = (s) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : whole;
    }
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });

/* ---------- slugs ---------- */

const LATIN = {
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O',
  đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH', ł: 'l', Ł: 'L',
  ħ: 'h', Ħ: 'H', ı: 'i', ŋ: 'n', Ŋ: 'N', ŧ: 't', Ŧ: 'T', ſ: 's',
  ª: 'a', º: 'o', '€': 'E', '£': '',
};

const removeAccents = (s) =>
  s
    .normalize('NFD')
    .replace(/([A-Za-z])\p{Mn}+/gu, '$1')
    .normalize('NFC')
    .replace(/[^\x00-\x7f]/g, (c) => (Object.hasOwn(LATIN, c) ? LATIN[c] : c));

/** Percent-encode non-ASCII characters, never cutting one in half. */
const encodeSlug = (s, limit) => {
  let out = '';
  for (const char of s.replace(/[\ud800-\udfff]/gu, '')) {
    const piece = char.charCodeAt(0) < 128 ? char : encodeURIComponent(char).toLowerCase();
    if (out.length + piece.length > limit) break;
    out += piece;
  }
  return out;
};

const slugify = (text) => {
  let s = stripTags(removeAccents(text))
    .replace(/%(?![0-9a-f]{2})/gi, '')
    .toLowerCase()
    .replace(/&(?:nbsp|#160|ndash|#8211|mdash|#8212);/g, '-')
    .replace(/[\u00a0\u2000-\u200a\u2013\u2014\u2028\u2029\u202f/]/g, '-')
    .replace(/×/g, 'x')
    .replace(/[\u00ad¡¿«»‹›‘’“”‚‛„‟•©®°…™´ˊ\u0300\u0301\u0304\u030c\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/&.+?;/g, '');
  s = encodeSlug(s, SLUG_LENGTH);
  return s
    .replace(/\./g, '-')
    .replace(/[^%a-z0-9\s_-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
};

const truncateSlug = (slug, limit) => {
  if (slug.length <= limit) return slug;
  let cut;
  try {
    cut = encodeSlug(decodeURIComponent(slug), limit);
  } catch {
    cut = slug.slice(0, limit).replace(/%[0-9a-f]?$/, '');
  }
  return cut.replace(/-+$/, '');
};

/* ---------- comment markup ---------- */

const COMMENT_TAGS = {
  a: ['href', 'title'], abbr: ['title'], acronym: ['title'], b: [],
  blockquote: ['cite'], cite: [], code: [], del: ['datetime'], em: [], i: [],
  q: ['cite'], s: [], strike: [], strong: [],
};

const isSafeUrl = (value) => {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0]/g, '');
  const scheme = /^([^/?#:]*):/.exec(url);
  return !scheme || /^(?:https?|ftps?|mailto)$/i.test(scheme[1]);
};

/** Keep only the small set of markup that commenters may use. */
const filterCommentMarkup = (text) =>
  text.replace(/<!--[\s\S]*?(?:-->|$)|<(?:[/!?a-z][^>]*(?:>|$))?/gi, (tag) => {
    if (tag === '<') return '&lt;';
    const parts = /^<(\/?)([a-z][a-z0-9]*)(?=[\s/>])([^>]*)>$/i.exec(tag);
    if (!parts) return '';
    const name = parts[2].toLowerCase();
    if (!Object.hasOwn(COMMENT_TAGS, name)) return '';
    if (parts[1]) return `</${name}>`;
    let attributes = '';
    const seen = new Set();
    const pattern = /([a-z][a-z-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
    for (const [, rawKey, dq, sq, bare] of parts[3].matchAll(pattern)) {
      const key = rawKey.toLowerCase();
      const value = dq ?? sq ?? bare;
      if (seen.has(key) || !COMMENT_TAGS[name].includes(key)) continue;
      if ((key === 'href' || key === 'cite') && !isSafeUrl(value)) continue;
      seen.add(key);
      attributes += ` ${key}="${value.replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`;
    }
    return `<${name}${attributes}>`;
  });

/** Links as displayed: explicit anchors plus addresses that get auto-linked. */
const countLinks = (text) => {
  const anchors = text.match(/<a\s[^>]*href/gi) ?? [];
  const rest = stripTags(text.replace(/<a\s[^>]*>[\s\S]*?<\/a>/gi, ' '));
  const bare =
    rest.match(/\b(?:https?|ftps?):\/\/[^\s<>]+|\bwww\.[^\s<>]+|[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/gi) ?? [];
  return anchors.length + bare.length;
};

const isEmail = (s) => s.length >= 6 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(s);

/* ---------- summaries ---------- */

const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|menu|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?=[\s/>])[^>]*>/gi;
const SHORTCODE =
  /\[(caption|wp_caption|gallery|playlist|audio|video|embed)(?=[\s\]/])[^\]]*\](?:[\s\S]*?\[\/\1\])?/g;

const toPlainText = (html) =>
  stripTags(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(BLOCK_TAG, ' ')
  );

const summarize = (content) => {
  const text = content
    .replace(/^\s*<!--nextpage-->/, '')
    .split('<!--nextpage-->')[0]
    .split(/<!--more[\s\S]*?-->/)[0]
    .replace(SHORTCODE, '');
  const words = toPlainText(text).split(/[\n\r\t ]+/).filter(Boolean);
  const shown = words.slice(0, SUMMARY_WORDS).join(' ');
  return decodeEntities(words.length > SUMMARY_WORDS ? `${shown} […]` : shown);
};

/* ---------- search ---------- */

const parseSearch = (search) => {
  const sentence = search.replace(/[\r\n]+/g, ' ').trim();
  const found = sentence.match(/".*?(?:"|$)|(?<=[\t ",+]|^)[^\t ",+]+/g) ?? [];
  let terms = found
    .map((t) => t.replace(/^["'\s]+|["'\s]+$/g, ''))
    .filter((t) => t && !/^[a-z-]$/i.test(t) && !STOPWORDS.has(t.toLowerCase()));
  if (terms.length === 0 || terms.length > 9) terms = [sentence];

  const isExclusion = (t) => t.length > 1 && t.startsWith('-');
  return {
    sentence: /(?:^|\s)-/.test(sentence) ? null : fold(sentence),
    wanted: terms.filter((t) => !isExclusion(t)).map(fold),
    unwanted: terms.filter(isExclusion).map((t) => fold(t.slice(1))),
  };
};

/** Relevance of an item (lower is better), or null when it does not match. */
const rankMatch = (item, { sentence, wanted, unwanted }) => {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const has = (t) => title.includes(t) || excerpt.includes(t) || content.includes(t);
  if (!wanted.every(has) || unwanted.some(has)) return null;
  if (wanted.length === 0) return 0;
  if (wanted.length === 1) return title.includes(wanted[0]) ? 0 : 1;
  if (sentence !== null && title.includes(sentence)) return 1;
  if (wanted.length < 7) {
    if (wanted.every((t) => title.includes(t))) return 2;
    if (wanted.some((t) => title.includes(t))) return 3;
  }
  if (sentence !== null && excerpt.includes(sentence)) return 4;
  if (sentence !== null && content.includes(sentence)) return 5;
  return 6;
};

/* ---------- site ---------- */

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = new Map();
  let nextUser = 1;
  let nextItem = 1;
  let nextComment = 1;
  let nextTerm = 1;

  const isUnpublishedDraft = (status) => status === 'draft' || status === 'pending';
  const isModerator = (user) => user.role === 'administrator' || user.role === 'editor';

  /** Publish whatever has come due. Called at the start of every method. */
  const publishDue = () => {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
  };

  /* ----- views ----- */

  const itemComments = (id) => [...comments.values()].filter((c) => c.item === id);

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
    tags: [...item.terms]
      .map((id) => terms.get(id).name)
      .sort((a, b) => {
        const x = fold(a);
        const y = fold(b);
        return x < y ? -1 : x > y ? 1 : 0;
      }),
    comments: itemComments(item.id).filter((c) => c.status === 'approved').length,
  });

  // While an item is in the trash its comments are too; their own status is
  // kept underneath, so restoring the item brings them back as they were.
  const commentStatus = (comment) =>
    items.get(comment.item).status === 'trashed' ? 'trashed' : comment.status;

  const viewComment = (comment) => ({
    id: comment.id,
    item: comment.item,
    text: comment.text,
    status: commentStatus(comment),
    parent: comment.parent,
  });

  /* ----- tags ----- */

  const cleanTagName = (name) =>
    stripTags(asText(name)).replace(/\s+/g, ' ').trim().slice(0, 200);

  const findTerm = (rawName) => {
    const name = cleanTagName(rawName);
    if (!name) return null;
    const all = [...terms.values()];
    const slug = slugify(name);
    return (
      (slug && all.find((t) => t.slug === slug)) ||
      all.find((t) => fold(t.name) === fold(name)) ||
      null
    );
  };

  const ensureTerm = (rawName) => {
    const existing = findTerm(rawName);
    if (existing) return existing;
    const name = cleanTagName(rawName);
    if (!name) return null;
    const id = nextTerm++;
    const term = { id, name, slug: slugify(name) || String(id) };
    terms.set(id, term);
    return term;
  };

  /* ----- item internals ----- */

  const uniqueSlug = (slug, { id, type, parent }) => {
    const taken = (candidate) => {
      if (RESERVED_SLUGS.has(candidate)) return true;
      if (type === 'page' && /^(?:page)?\d+$/.test(candidate)) return true;
      for (const other of items.values()) {
        if (other.id === id || other.type !== type || other.slug !== candidate) continue;
        if (type === 'article' || other.parent === parent) return true;
      }
      return false;
    };
    let candidate = slug;
    for (let n = 2; taken(candidate); n++) {
      const suffix = `-${n}`;
      candidate = truncateSlug(slug, SLUG_LENGTH - suffix.length) + suffix;
    }
    return candidate;
  };

  const trashedSlug = (slug, item) =>
    uniqueSlug(truncateSlug(slug, SLUG_LENGTH - TRASHED_SUFFIX.length) + TRASHED_SUFFIX, item);

  const moveToTrash = (item) => {
    item.trashedFrom = item.status;
    item.originalSlug = item.slug;
    item.slug = trashedSlug(item.slug, item);
    item.status = 'trashed';
    item.sticky = false;
  };

  const adoptChildren = (item) => {
    for (const child of items.values()) {
      if (child.parent === item.id) child.parent = item.parent;
    }
  };

  const eraseItem = (item) => {
    adoptChildren(item);
    for (const comment of itemComments(item.id)) comments.delete(comment.id);
    items.delete(item.id);
  };

  const recordRevision = (item) => {
    const last = item.revisions.at(-1);
    const changed =
      !last ||
      ['title', 'content', 'excerpt'].some(
        (key) => normalizeWhitespace(last[key]) !== normalizeWhitespace(item[key])
      );
    if (changed) {
      item.revisions.push({ title: item.title, content: item.content, excerpt: item.excerpt });
    }
  };

  const createsLoop = (id, parent) => {
    const seen = new Set();
    for (let at = parent; at !== null && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (at === id) return true;
      seen.add(at);
    }
    return false;
  };

  /* ----- permissions ----- */

  const allowed = (userId, action, item) => {
    const user = users.get(userId) ?? null;
    if (user && isModerator(user)) return true;

    const own = user !== null && item.author === user.id;
    const status = item.status === 'trashed' ? item.trashedFrom : item.status;
    const isLive = status === 'published' || status === 'scheduled';
    const canEdit =
      own &&
      item.type === 'article' &&
      (user.role === 'author' || (user.role === 'contributor' && !isLive));

    if (action === 'read') {
      if (own) return true;
      return item.status === 'published' && !item.password;
    }
    if (action === 'publish') return canEdit && user.role === 'author';
    return canEdit;
  };

  /* ----- public interface ----- */

  return {
    addUser(input) {
      const role = asObject(input).role ?? 'subscriber';
      if (!ROLES.includes(role)) return null;
      const user = { id: nextUser++, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      publishDue();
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

    save(input) {
      publishDue();
      const given = asObject(input);
      const time = now();
      const old = given.id == null ? null : items.get(given.id);
      if (old === undefined) return null;

      // Work everything out first, so that a refusal changes nothing.
      const type = given.type ?? old?.type ?? 'article';
      if (!TYPES.includes(type)) return null;

      const requested = given.status ?? old?.status ?? 'draft';
      if (!ITEM_STATUSES.includes(requested)) return null;

      const author = given.author ?? old?.author;
      if ((given.author != null || !old) && !users.has(author)) return null;

      const hasDate = given.date != null;
      if (hasDate && !(typeof given.date === 'number' && Math.abs(given.date) <= 8.64e15)) {
        return null;
      }
      if (given.tags != null && !Array.isArray(given.tags)) return null;

      const pick = (key) => (given[key] != null ? asText(given[key]) : old?.[key] ?? '');
      const title = pick('title').trim();
      const content = pick('content');
      const excerpt = pick('excerpt');
      const password = given.password === undefined ? old?.password ?? '' : asText(given.password);
      const sticky = type === 'article' && Boolean(given.sticky ?? old?.sticky ?? false);
      if (sticky && password) return null;

      let parent = null;
      if (type === 'page') {
        parent = (given.parent === undefined ? old?.parent : given.parent) || null;
        if (given.parent && items.get(parent)?.type !== 'page') return null;
        if (old && createsLoop(old.id, parent)) parent = null;
      }

      const wasTrashed = old?.status === 'trashed';
      const staysTrashed = wasTrashed && requested === 'trashed';
      const becomesTrashed = !wasTrashed && requested === 'trashed';
      let status = becomesTrashed ? old?.status ?? 'draft' : requested;

      // A draft has no fixed date until it is given one or leaves draft.
      let date = hasDate ? given.date : old?.date ?? time;
      let floating = hasDate ? false : old?.floating ?? true;
      if (floating && !staysTrashed) {
        date = time;
        floating = isUnpublishedDraft(status);
      }
      if (status === 'published' && date - time >= SCHEDULE_THRESHOLD) status = 'scheduled';
      else if (status === 'scheduled' && date - time < SCHEDULE_THRESHOLD) status = 'published';

      const item = old ?? { id: nextItem++, terms: new Set(), revisions: [] };
      if (old && old.type === 'page' && type !== 'page') adoptChildren(old);

      const place = { id: item.id, type, parent };
      let slug = wasTrashed ? old.originalSlug : old?.slug ?? '';
      if (given.slug != null) slug = slugify(asText(given.slug));
      if (staysTrashed) {
        if (given.slug != null) {
          item.originalSlug = slug;
          slug = trashedSlug(slug, place);
        } else {
          slug = old.slug;
        }
      } else if (!isUnpublishedDraft(status)) {
        slug = uniqueSlug(slug || slugify(title) || String(item.id), place);
      }

      Object.assign(item, {
        type, title, content, excerpt, slug, status, date, floating,
        author, parent, password, sticky: sticky && !staysTrashed,
      });
      if (type === 'page') {
        item.terms = new Set(); // pages are not tagged
      } else if (given.tags != null) {
        item.terms = new Set(given.tags.map(ensureTerm).filter(Boolean).map((t) => t.id));
      }
      items.set(item.id, item);
      recordRevision(item);
      if (becomesTrashed) moveToTrash(item);
      return viewItem(item);
    },

    get(id) {
      publishDue();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      publishDue();
      const item = items.get(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item);
      return viewItem(item);
    },

    restore(id) {
      publishDue();
      const item = items.get(id);
      if (!item || item.status !== 'trashed') return null;
      item.status = 'draft';
      item.slug = item.originalSlug;
      return viewItem(item);
    },

    erase(id) {
      publishDue();
      const item = items.get(id);
      if (!item) return null;
      const view = viewItem(item);
      eraseItem(item);
      return view;
    },

    list(input) {
      publishDue();
      const given = asObject(input);
      const search = asText(given.search).trim();
      const hasTag = given.tag != null && given.tag !== '';
      const pageNumber = Math.max(1, Math.trunc(Number(asText(given.page))) || 1);

      const byDate = (a, b) => b.date - a.date || b.id - a.id;
      let found = [...items.values()]
        .filter((item) => item.type === 'article' && item.status === 'published')
        .sort(byDate);

      if (hasTag) {
        const term = findTerm(given.tag);
        if (!term) return [];
        found = found.filter((item) => item.terms.has(term.id));
      }
      if (search) {
        const query = parseSearch(search);
        found = found
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: rankMatch(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || byDate(a.item, b.item))
          .map(({ item }) => item);
      }

      let shown = found.slice((pageNumber - 1) * PER_PAGE, pageNumber * PER_PAGE);
      // Sticky articles lead the front page, in addition to its usual ten.
      if (pageNumber === 1 && !search && !hasTag) {
        shown = [...found.filter((i) => i.sticky), ...shown.filter((i) => !i.sticky)];
      }
      return shown.map((item) => item.id);
    },

    can(user, action, itemId) {
      publishDue();
      const item = items.get(itemId);
      if (!item || !ACTIONS.includes(action)) return false;
      return allowed(user, action, item);
    },

    comment(input) {
      publishDue();
      const given = asObject(input);
      const time = now();

      const item = items.get(given.item);
      if (!item || item.type !== 'article') return null; // pages are closed to comments
      if (item.status !== 'published' && item.status !== 'private') return null;

      const user = given.user == null ? null : users.get(given.user);
      if (user === undefined) return null;
      if (!allowed(user?.id ?? null, 'read', item)) return null;

      const name = user ? '' : stripTags(asText(given.name)).trim();
      const email = user ? '' : asText(given.email).trim();
      if (!user) {
        if (!name || name.length > 245) return null;
        if (email.length > 100 || !isEmail(email)) return null;
      }

      const moderator = user !== null && isModerator(user);
      const raw = asText(given.text).trim();
      const text = moderator ? raw : filterCommentMarkup(raw).trim();
      if (!text || Buffer.byteLength(text) > 65525) return null;

      const parent = given.parent || null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== 'approved') return null;
      }

      const sameName = (c) => fold(c.name) === fold(name);
      const sameEmail = (c) => fold(c.email) === fold(email);
      const everyone = [...comments.values()];
      const duplicate = everyone.some(
        (c) =>
          c.item === item.id &&
          c.parent === parent &&
          c.status !== 'trashed' &&
          c.text === text &&
          (user ? c.user === user.id : c.user === null && (sameName(c) || sameEmail(c)))
      );
      if (duplicate) return null;

      const flooding =
        !moderator &&
        everyone.some(
          (c) =>
            time - c.date < FLOOD_INTERVAL &&
            (user ? c.user === user.id : c.user === null && sameEmail(c))
        );
      if (flooding) return null;

      // Moderators and the item's own author are trusted. Anyone else needs an
      // earlier approved comment, and must not post too many links.
      const trusted = moderator || (user !== null && user.id === item.author);
      const knownCommenter = () =>
        everyone.some(
          (c) =>
            commentStatus(c) === 'approved' &&
            (user ? c.user === user.id : c.user === null && sameName(c) && sameEmail(c))
        );
      const approved = trusted || (countLinks(text) < HELD_LINK_COUNT && knownCommenter());

      const comment = {
        id: nextComment++,
        item: item.id,
        user: user?.id ?? null,
        name,
        email,
        text,
        parent,
        date: time,
        status: approved ? 'approved' : 'held',
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      publishDue();
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.includes(status)) return null;
      // Comments of a trashed item come and go with the item.
      if (items.get(comment.item).status === 'trashed') return null;
      comment.status = status;
      return viewComment(comment);
    },

    getComment(id) {
      publishDue();
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    tag(name) {
      publishDue();
      const term = findTerm(name);
      if (!term) return null;
      const count = [...items.values()].filter(
        (item) => item.status === 'published' && item.terms.has(term.id)
      ).length;
      return { name: term.name, slug: term.slug, count };
    },

    history(id) {
      publishDue();
      const item = items.get(id);
      return item ? item.revisions.map(({ title, content }) => ({ title, content })) : null;
    },

    summary(id) {
      publishDue();
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;
      if (item.excerpt.trim()) {
        return decodeEntities(toPlainText(item.excerpt)).replace(/[\n\r\t ]+/g, ' ').trim();
      }
      return summarize(item.content);
    },
  };
}
```

I haven't run this code.

**WordPress defaults that may surprise you**
- **Comments on pages:** these are refused, because pages are closed to comments by default.
- **Visitor comments:** a visitor must give a name and a valid email. The first comment is held until one from the same name and email has been approved. Two or more links also hold a comment.
- **Repeat comments:** duplicates are refused, and so is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit. If your tests use a fixed clock, advance it between comments.
- **Restoring:** an item comes back from the trash as a draft, with its old slug and comments.
- **Removing a user without `giveTo`:** their items go to the trash, and any already there are erased.
- **Tags:** names with the same slug are one tag, so "C++" joins an existing "C". Pages have no tags.

**Where I had to choose**
- **Empty articles:** they are accepted, because you say every field except `author` is optional. WordPress would refuse them.
- **Password-protected items:** `can(…, "read", …)` is false unless the user wrote the item or is an editor or administrator. The interface has no way to supply the password.
- **Publish permission:** `"publish"` also requires being allowed to edit that item.
- **History:** it includes the first save, as it does when you write in the WordPress editor.
- **Search:** it returns only articles, following your description of `list`. WordPress search also returns pages.
- **Sticky with a password:** `save` refuses an article that has both, as the WordPress REST API does.