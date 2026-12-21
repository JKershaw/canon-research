I haven't run this code or written tests for it.

```js
const MINUTE = 60_000;
const TRASH_LIFETIME = 30 * 24 * 60 * MINUTE;
const FLOOD_INTERVAL = 15_000;
const PER_PAGE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG = 200;
const LINKS_TO_HOLD = 2;

const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const ITEM_STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const RESERVED_SLUGS = new Set(['feed', 'rdf', 'rss', 'rss2', 'atom', 'embed']);
const STOPWORDS = new Set(
  ('about an are as at be by com for from how in is it of on or that the this to was what when ' +
    'where who will with www').split(' '),
);

/* ---------- text helpers ---------- */

const str = (v) =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '';

const options = (v) => (v !== null && typeof v === 'object' ? v : {});

const collapse = (s) => s.replace(/\s+/g, ' ').trim();

/** Case- and accent-insensitive form, used for matching. */
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const stripTags = (s) =>
  s
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[a-z\/!?](?:"[^"]*"|'[^']*'|[^'">])*>|<[a-z\/!?][^>]*>/gi, '');

const LETTERS = {
  ß: 's', æ: 'ae', Æ: 'AE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH',
  œ: 'oe', Œ: 'OE', ł: 'l', Ł: 'L', ı: 'i', ħ: 'h', Ħ: 'H', ŋ: 'n', Ŋ: 'N', ŧ: 't', Ŧ: 'T',
  ſ: 's', ĸ: 'k', ŉ: 'n', ĳ: 'ij', Ĳ: 'IJ', ª: 'a', º: 'o', '€': 'E', '£': '',
};

const removeAccents = (s) =>
  s
    .replace(/[ßæÆøØđĐðÐþÞœŒłŁıħĦŋŊŧŦſĸŉĳĲªº€£]/g, (c) => LETTERS[c])
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC');

/** Shortens a slug without leaving half of a percent-encoded character. */
function truncateSlug(slug, length) {
  if (slug.length <= length) return slug;
  let s = slug.slice(0, length).replace(/%[0-9a-f]?$/, '');
  for (let i = 0; i < 3; i++) {
    try {
      decodeURIComponent(s);
      break;
    } catch {
      s = s.replace(/%[0-9a-f]{2}$/, '');
    }
  }
  return s.replace(/-+$/, '');
}

function slugify(value) {
  const s = removeAccents(stripTags(str(value)).replace(/\p{Cs}/gu, ''))
    .replace(/%(?![0-9a-f]{2})/gi, '')
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);/g, '-')
    .replace(/[\u00a0\u2000-\u200a\u2010-\u2015\/]/g, '-')
    .replace(/[¡¿«»‹›“”‘’‚‛„‟•©®°…™´ˊ\u0300\u0301\u0304\u030c\u200b-\u200f\u2028-\u202e\ufeff]/g, '')
    .replace(/×/g, 'x')
    .replace(/&[^;\s]+;/g, '')
    .replace(/\./g, '-')
    .replace(/[^\x00-\x7f]+/g, (c) => encodeURIComponent(c).toLowerCase())
    .replace(/[^%a-z0-9\s_-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return truncateSlug(s, MAX_SLUG);
}

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–',
  mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»',
  bull: '•', middot: '·', copy: '©', reg: '®', trade: '™', deg: '°', times: '×', euro: '€',
  pound: '£',
};

const decodeEntities = (s) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
    const code = dec ? parseInt(dec, 10) : parseInt(hex, 16);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });

const BLOCK_TAGS =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;

/** Words of some HTML. Entities are still encoded. */
function htmlWords(html) {
  const text = stripTags(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(BLOCK_TAGS, (tag) => ` ${tag}`),
  );
  return text.split(/[\n\r\t ]+/).filter(Boolean);
}

const stripShortcodes = (s) =>
  s.replace(
    /\[(wp_caption|caption|gallery|playlist|audio|video|embed)\b[^\]]*\](?:[\s\S]*?\[\/\1\])?/g,
    '',
  );

const normalizeWhitespace = (s) =>
  s.trim().replace(/\r/g, '\n').replace(/\n+/g, '\n').replace(/[ \t]+/g, ' ');

/* ---------- comment helpers ---------- */

const COMMENT_TAGS = {
  a: ['href', 'title'], abbr: ['title'], acronym: ['title'], b: [], blockquote: ['cite'],
  cite: [], code: [], del: ['datetime'], em: [], i: [], q: ['cite'], s: [], strike: [],
  strong: [],
};

function safeUrl(url) {
  const s = url.replace(/[\u0000-\u0020]/g, '');
  if (/^(?:https?|ftp|mailto|tel):/i.test(s)) return true;
  return !/[:&]/.test(s.split(/[\/?#]/)[0]);
}

/** Keeps the few tags visitors may use, drops others, and escapes stray "<". */
function sanitizeComment(text) {
  return text
    .replace(/<!--[\s\S]*?(?:-->|$)/g, '')
    .replace(/<(\/?)([a-z][a-z0-9]*)\b([^<>]*)>|</gi, (whole, slash, rawName, rest) => {
      if (rawName === undefined) return '&lt;';
      const name = rawName.toLowerCase();
      if (!Object.hasOwn(COMMENT_TAGS, name)) return '';
      if (slash) return `</${name}>`;
      let out = `<${name}`;
      const seen = new Set();
      const attributes = /([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
      for (const [, rawAttr, a, b, c] of rest.matchAll(attributes)) {
        const attr = rawAttr.toLowerCase();
        const value = a ?? b ?? c ?? '';
        if (seen.has(attr) || !COMMENT_TAGS[name].includes(attr)) continue;
        if ((attr === 'href' || attr === 'cite') && !safeUrl(value)) continue;
        seen.add(attr);
        out += ` ${attr}="${value.replace(/"/g, '&quot;')}"`;
      }
      return `${out}>`;
    });
}

/** Counts links, including bare addresses that would be made clickable. */
function countLinks(text) {
  const anchors = text.match(/<a\s[^>]*href/gi)?.length ?? 0;
  const rest = stripTags(text.replace(/<a\s[^>]*href[^>]*>[\s\S]*?<\/a>/gi, ' '));
  const bare =
    rest.match(/\b(?:https?|ftp):\/\/[^\s<]+|\bwww\.[^\s<]+|[\w.+-]+@[\w-]+\.[\w.-]+/gi)?.length ?? 0;
  return anchors + bare;
}

const validEmail = (s) =>
  s.length >= 6 &&
  s.length <= 100 &&
  /^[a-z0-9!#$%&'*+\/=?^_`{|}~.-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(s);

/* ---------- search ---------- */

/** Returns { matches(item), rank(item) } for a search phrase. Lower ranks come first. */
function parseSearch(phrase) {
  const raw = phrase.match(/".*?(?:"|$)|(?:(?<=[\t ",+])|^)[^\t ",+]+/g) ?? [];
  let terms = [];
  for (const piece of raw) {
    const term = /^".+"$/.test(piece)
      ? piece.replace(/^["']+|["']+$/g, '')
      : piece.replace(/^["' ]+|["' ]+$/g, '');
    if (!term || /^[a-z-]$/i.test(term) || STOPWORDS.has(term.toLowerCase())) continue;
    terms.push(term);
  }
  if (terms.length === 0 || terms.length > 9) terms = [phrase];

  const wanted = [];
  const unwanted = [];
  for (const term of terms) {
    if (term.length > 1 && term.startsWith('-')) unwanted.push(fold(term.slice(1)));
    else wanted.push(fold(term));
  }
  const sentence = /(?:\s|^)-/.test(phrase) ? null : fold(phrase);
  const fields = (item) => [fold(item.title), fold(item.excerpt), fold(item.content)];

  return {
    matches(item) {
      const texts = fields(item);
      const has = (term) => texts.some((text) => text.includes(term));
      return wanted.every(has) && !unwanted.some(has);
    },
    rank(item) {
      const [title, excerpt, content] = fields(item);
      const inTitle = (term) => title.includes(term);
      if (raw.length <= 1) return wanted.some(inTitle) ? 0 : 1;
      if (sentence !== null && title.includes(sentence)) return 1;
      if (wanted.length > 0 && wanted.length < 7) {
        if (wanted.every(inTitle)) return 2;
        if (wanted.some(inTitle)) return 3;
      }
      if (sentence !== null && excerpt.includes(sentence)) return 4;
      if (sentence !== null && content.includes(sentence)) return 5;
      return 6;
    },
  };
}

/* ---------- site ---------- */

const isUnfinished = (status) => status === 'draft' || status === 'pending';

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = [];
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;

  /* ----- views ----- */

  // A trashed item gives up its slug so that another item can use it.
  const visibleSlug = (item) =>
    item.status === 'trashed' && item.slug
      ? `${truncateSlug(item.slug, MAX_SLUG - 9)}__trashed`
      : item.slug;

  // Comments share the fate of a trashed item, and come back with it.
  const commentStatus = (c) => (items.get(c.item)?.status === 'trashed' ? 'trashed' : c.status);

  const viewComment = (c) => ({
    id: c.id,
    item: c.item,
    text: c.text,
    status: commentStatus(c),
    parent: c.parent,
  });

  function viewItem(item) {
    let approved = 0;
    for (const c of comments.values()) {
      if (c.item === item.id && c.status === 'approved') approved++;
    }
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      content: item.content,
      slug: visibleSlug(item),
      status: item.status,
      date: item.date,
      author: item.author,
      parent: item.parent,
      tags: item.terms
        .map((term) => term.name)
        .sort((a, b) => {
          const x = fold(a);
          const y = fold(b);
          return x < y ? -1 : x > y ? 1 : 0;
        }),
      comments: approved,
    };
  }

  /* ----- internal changes ----- */

  function moveToTrash(item, time) {
    item.trashedFrom = item.status;
    item.trashedAt = time;
    item.status = 'trashed';
  }

  function adoptChildren(item, newParent) {
    for (const other of items.values()) {
      if (other.parent === item.id) other.parent = newParent;
    }
  }

  function removeItem(item) {
    adoptChildren(item, item.parent);
    for (const c of comments.values()) {
      if (c.item === item.id) comments.delete(c.id);
    }
    items.delete(item.id);
  }

  function removeComment(comment) {
    for (const c of comments.values()) {
      if (c.parent === comment.id) c.parent = comment.parent;
    }
    comments.delete(comment.id);
  }

  /** Does whatever has fallen due since the last call, and returns the time. */
  function tick() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) {
        item.status = 'published';
      } else if (item.status === 'trashed' && time - item.trashedAt > TRASH_LIFETIME) {
        removeItem(item);
      }
    }
    for (const c of comments.values()) {
      if (c.status === 'trashed' && time - c.trashedAt > TRASH_LIFETIME) removeComment(c);
    }
    return time;
  }

  function uniqueSlug(slug, item) {
    const isPage = item.type === 'page';
    const used = (candidate) => {
      for (const other of items.values()) {
        if (
          other.id !== item.id &&
          other.type === item.type &&
          (!isPage || other.parent === item.parent) &&
          visibleSlug(other) === candidate
        ) {
          return true;
        }
      }
      return false;
    };
    // Numeric page slugs would be confused with page numbers in addresses.
    const reserved = RESERVED_SLUGS.has(slug) || (isPage && /^(?:page)?\d+$/.test(slug));
    if (!reserved && !used(slug)) return slug;
    for (let n = 2; ; n++) {
      const suffix = `-${n}`;
      const candidate = truncateSlug(slug, MAX_SLUG - suffix.length) + suffix;
      if (!used(candidate)) return candidate;
    }
  }

  /* ----- tags ----- */

  const cleanTagName = (name) => collapse(stripTags(str(name)));

  function findTerm(rawName) {
    const name = cleanTagName(rawName);
    if (!name) return null;
    const slug = slugify(name);
    return (
      (slug && terms.find((term) => term.slug === slug)) ||
      terms.find((term) => fold(term.name) === fold(name)) ||
      null
    );
  }

  function resolveTerms(tags) {
    const names = Array.isArray(tags) ? tags : str(tags).split(',');
    const found = new Set();
    for (const rawName of names) {
      const name = cleanTagName(rawName);
      if (!name) continue;
      let term = findTerm(name);
      if (!term) {
        term = { name, slug: slugify(name) || String(terms.length + 1) };
        terms.push(term);
      }
      found.add(term);
    }
    return [...found];
  }

  /* ----- permissions ----- */

  const isStaff = (user) => user?.role === 'administrator' || user?.role === 'editor';

  function allowed(userId, action, item) {
    const user = users.get(userId);
    const staff = isStaff(user);
    const own = user !== undefined && item.author === user.id;
    const status = item.status === 'trashed' ? item.trashedFrom : item.status;
    const live = status === 'published' || status === 'scheduled';
    const mayChange =
      staff ||
      (own &&
        item.type === 'article' &&
        (user.role === 'author' || (user.role === 'contributor' && !live)));

    switch (action) {
      case 'read':
        return item.status === 'published' || own || staff;
      case 'edit':
      case 'delete':
        return mayChange;
      case 'publish':
        return mayChange && (staff || user.role === 'author');
      default:
        return false;
    }
  }

  /* ----- public interface ----- */

  return {
    addUser(input) {
      const { role = 'subscriber' } = options(input);
      if (!ROLES.has(role)) return null;
      const user = { id: ++lastUser, role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, input) {
      const { giveTo } = options(input);
      const time = tick();
      if (!users.has(id)) return null;
      const reassign = giveTo !== undefined && giveTo !== null;
      if (reassign && (giveTo === id || !users.has(giveTo))) return null;

      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (reassign) item.author = giveTo;
        else if (item.status === 'trashed') removeItem(item);
        else moveToTrash(item, time);
      }
      users.delete(id);
      return { id };
    },

    save(rawInput) {
      const input = options(rawInput);
      const time = tick();
      const updating = input.id !== undefined && input.id !== null;
      const existing = updating ? items.get(input.id) : undefined;
      if (updating && !existing) return null;

      const next = existing
        ? { ...existing }
        : {
            id: lastItem + 1,
            type: 'article',
            title: '',
            content: '',
            excerpt: '',
            slug: '',
            status: 'draft',
            date: time,
            floating: true, // no date chosen yet: it follows the clock until publication
            author: null,
            parent: null,
            terms: [],
            sticky: false,
            password: '',
            revisions: [],
            trashedFrom: null,
            trashedAt: null,
          };

      // Check everything before changing anything.
      if (input.type !== undefined) {
        if (!TYPES.has(input.type)) return null;
        next.type = input.type;
      }
      if (input.status !== undefined && !ITEM_STATUSES.has(input.status)) return null;
      if (input.author !== undefined || !existing) {
        if (!users.has(input.author)) return null;
        next.author = input.author;
      }
      if (input.date !== undefined && input.date !== null && !Number.isFinite(input.date)) {
        return null;
      }

      if (next.type !== 'page') {
        next.parent = null;
      } else if (input.parent !== undefined) {
        if (input.parent === null) {
          next.parent = null;
        } else {
          const parent = items.get(input.parent);
          if (parent?.type !== 'page') return null;
          next.parent = parent.id;
          // A page cannot be its own ancestor.
          for (let p = parent; p; p = items.get(p.parent)) {
            if (p.id === next.id) {
              next.parent = null;
              break;
            }
          }
        }
      }

      if (input.title !== undefined) next.title = str(input.title).trim();
      if (input.content !== undefined) next.content = str(input.content);
      if (input.excerpt !== undefined) next.excerpt = str(input.excerpt);
      if (input.password !== undefined) next.password = str(input.password);
      if (input.sticky !== undefined) next.sticky = Boolean(input.sticky);
      if (input.slug !== undefined) next.slug = slugify(input.slug);

      const toTrash = input.status === 'trashed' && next.status !== 'trashed';
      if (input.status !== undefined && !toTrash) next.status = input.status;
      if (next.status !== 'trashed') {
        next.trashedFrom = null;
        next.trashedAt = null;
      }

      if (next.type === 'page') next.sticky = false;
      if (next.status === 'private') next.password = '';
      if (next.sticky && next.password) return null;

      if (typeof input.date === 'number') {
        next.date = input.date;
        next.floating = false;
      } else if (input.date === null || (next.floating && next.status !== 'trashed')) {
        next.date = time;
        next.floating = isUnfinished(next.status) || next.status === 'trashed';
      }

      if (next.status === 'published' || next.status === 'scheduled') {
        next.status = next.date - time >= MINUTE ? 'scheduled' : 'published';
      }

      // Unfinished items keep whatever slug they were given, possibly none.
      if (!isUnfinished(next.status) && next.status !== 'trashed') {
        next.slug = uniqueSlug(next.slug || slugify(next.title) || String(next.id), next);
      }

      if (next.type === 'page') next.terms = [];
      else if (input.tags !== undefined) next.terms = resolveTerms(input.tags);

      const latest = next.revisions.at(-1);
      const changed =
        !latest ||
        ['title', 'content', 'excerpt'].some(
          (key) => normalizeWhitespace(latest[key]) !== normalizeWhitespace(next[key]),
        );
      if (changed) {
        next.revisions = [
          ...next.revisions,
          { title: next.title, content: next.content, excerpt: next.excerpt },
        ];
      }

      if (existing?.type === 'page' && next.type !== 'page') {
        adoptChildren(existing, existing.parent);
      }
      if (toTrash) moveToTrash(next, time);
      items.set(next.id, next);
      if (!existing) lastItem = next.id;
      return viewItem(next);
    },

    get(id) {
      tick();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      const time = tick();
      const item = items.get(id);
      if (!item || item.status === 'trashed') return null;
      moveToTrash(item, time);
      return viewItem(item);
    },

    restore(id) {
      tick();
      const item = items.get(id);
      if (!item || item.status !== 'trashed') return null;
      // Restored items come back as drafts, so nothing is republished by accident.
      item.status = 'draft';
      item.trashedFrom = null;
      item.trashedAt = null;
      return viewItem(item);
    },

    erase(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      const last = viewItem(item);
      removeItem(item);
      return last;
    },

    list(input) {
      const { search, tag, page } = options(input);
      tick();
      const phrase = collapse(str(search));
      const tagName = str(tag).trim();
      const byDate = (a, b) => b.date - a.date || b.id - a.id;

      let found = [...items.values()].filter(
        (item) => item.type === 'article' && item.status === 'published',
      );
      if (tagName) {
        const term = findTerm(tagName);
        if (!term) return [];
        found = found.filter((item) => item.terms.includes(term));
      }
      if (phrase) {
        const query = parseSearch(phrase);
        // Searching must not reveal what a protected article contains.
        found = found.filter((item) => !item.password && query.matches(item));
        const ranks = new Map(found.map((item) => [item, query.rank(item)]));
        found.sort((a, b) => ranks.get(a) - ranks.get(b) || byDate(a, b));
      } else {
        found.sort(byDate);
      }

      const wanted = typeof page === 'number' || typeof page === 'string' ? Number(page) : 1;
      const number = Math.abs(Math.trunc(wanted)) || 1;
      let shown = found.slice((number - 1) * PER_PAGE, number * PER_PAGE);

      // Sticky articles lead the front page, in addition to its usual ten.
      if (number === 1 && !phrase && !tagName) {
        shown = [
          ...found.filter((item) => item.sticky),
          ...shown.filter((item) => !item.sticky),
        ];
      }
      return shown.map((item) => item.id);
    },

    can(user, action, id) {
      tick();
      const item = items.get(id);
      return item ? allowed(user, action, item) : false;
    },

    comment(rawInput) {
      const input = options(rawInput);
      const time = tick();
      const item = items.get(input.item);

      // Comments are open on articles and closed on pages.
      if (!item || item.type !== 'article' || item.password) return null;
      if (item.status !== 'published' && item.status !== 'private') return null;

      const signedIn = input.user !== undefined && input.user !== null;
      const user = signedIn ? users.get(input.user) : undefined;
      if (signedIn && !user) return null;
      if (!allowed(user?.id ?? null, 'read', item)) return null;

      let name = '';
      let email = '';
      if (!user) {
        name = collapse(stripTags(str(input.name)));
        email = str(input.email).trim();
        if (!name || name.length > 245 || !validEmail(email)) return null;
      }

      const staff = isStaff(user);
      const original = str(input.text).trim();
      const text = staff ? original : sanitizeComment(original).trim();
      if (!text || text.length > 65525) return null;

      let parent = null;
      if (input.parent !== undefined && input.parent !== null) {
        const target = comments.get(input.parent);
        if (!target || target.item !== item.id || commentStatus(target) !== 'approved') return null;
        parent = target.id;
      }

      const sameName = (c) => fold(c.name) === fold(name);
      const sameEmail = (c) => c.email.toLowerCase() === email.toLowerCase();
      let known = false;
      for (const c of comments.values()) {
        const sameUser = user !== undefined && c.user === user.id;
        const visitors = !user && c.user === null;

        const duplicate =
          c.item === item.id &&
          c.parent === parent &&
          c.status !== 'trashed' &&
          c.text === text &&
          (sameUser || (visitors && (sameName(c) || sameEmail(c))));
        if (duplicate) return null;

        const samePerson = sameUser || (visitors && sameEmail(c));
        if (samePerson && !staff && time - c.created < FLOOD_INTERVAL) return null;

        if (
          commentStatus(c) === 'approved' &&
          (sameUser || (visitors && sameName(c) && sameEmail(c)))
        ) {
          known = true;
        }
      }

      const trusted = staff || (user !== undefined && user.id === item.author);
      const approved = trusted || (known && countLinks(text) < LINKS_TO_HOLD);
      const comment = {
        id: ++lastComment,
        item: item.id,
        user: user?.id ?? null,
        name,
        email,
        text,
        status: approved ? 'approved' : 'held',
        parent,
        created: time,
        trashedAt: null,
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    moderate(commentId, status) {
      const time = tick();
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      // The comments of a trashed item stay as they are until it is restored.
      if (items.get(comment.item).status === 'trashed') return null;
      if (status !== comment.status) {
        comment.status = status;
        comment.trashedAt = status === 'trashed' ? time : null;
      }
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
        if (item.status === 'published' && item.terms.includes(term)) count++;
      }
      return { name: term.name, slug: term.slug, count };
    },

    history(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      return item.revisions.map(({ title, content }) => ({ title, content }));
    },

    summary(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return 'There is no excerpt because this is a protected post.';
      if (item.excerpt.trim()) return decodeEntities(htmlWords(item.excerpt).join(' '));

      const teaser = item.content.split(/<!--nextpage-->/)[0].split(/<!--more[\s\S]*?-->/)[0];
      const words = htmlWords(stripShortcodes(teaser));
      const text = decodeEntities(words.slice(0, SUMMARY_WORDS).join(' '));
      return words.length > SUMMARY_WORDS ? `${text} […]` : text;
    },
  };
}
```

**WordPress defaults that may surprise you**
- **Restoring:** a restored item comes back as a draft, whatever it was before. Anything left in the trash for more than 30 days is erased.
- **Who can comment:** pages don't accept comments, and neither do password-protected articles. Visitors must give a name and a valid email.
- **Moderation:** a person's first comment is held until one of theirs has been approved. Any comment with two or more links is also held. Editors, administrators and the article's author skip this.
- **Refused comments:** duplicates are refused, as is a second comment from the same person within 15 seconds. Tests with a frozen clock will hit that limit.
- **Slugs:** drafts and pending items have an empty slug unless you set one. A trashed item's slug gets `__trashed` added, which frees the original.
- **Sticky articles:** they are added to the first page on top of the usual ten, and appear again in their normal place on later pages. An item can't be both sticky and password-protected.
- **Removing a user:** without `giveTo`, their items go to the trash, and any already there are erased.

**Where I made the call**
- **Empty items:** `save` accepts an item with only an `author`, because you say every other field is optional. WordPress would refuse it.
- **Search:** `list` searches articles only, because you describe it as the list of articles. WordPress search also returns pages.
- **Publishing:** `can(user, "publish", item)` also requires permission to edit the item, so authors can't publish each other's work.
- **History:** the first save counts as a revision, as it does in the WordPress editor.
- **Unsafe HTML:** comments from anyone but editors and administrators are cleaned, but item content is stored exactly as given. WordPress also filters what authors and contributors write, so sanitise item content before displaying it if you don't fully trust them.