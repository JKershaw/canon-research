```js
const ROLES = new Set(['administrator', 'editor', 'author', 'contributor', 'subscriber']);
const TYPES = new Set(['article', 'page']);
const STATUSES = new Set(['draft', 'pending', 'scheduled', 'published', 'private', 'trashed']);
const COMMENT_STATUSES = new Set(['approved', 'held', 'spam', 'trashed']);
const RESERVED_SLUGS = new Set(['feed', 'rss', 'rss2', 'rdf', 'atom', 'embed']);

const TRASH_SUFFIX = '__trashed';
const MAX_SLUG = 200;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const COMMENT_INTERVAL = 15_000;
const MAX_COMMENT_LENGTH = 65_525;
const LINKS_BEFORE_HOLD = 2;
const PROTECTED_SUMMARY = 'There is no excerpt because this is a protected post.';

/* ------------------------------------------------------------------ */
/* Markup                                                             */
/* ------------------------------------------------------------------ */

// Tags allowed in comments, with the attributes each may keep.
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

// Tags that can carry script, or that change how the markup after them is
// parsed. Less trusted writers cannot use them.
const UNSAFE_TAGS = new Set([
  'iframe', 'object', 'embed', 'applet', 'base', 'meta', 'link', 'frame', 'frameset',
  'noscript', 'noembed', 'noframes', 'xmp', 'plaintext', 'textarea', 'title',
  'template', 'svg', 'math', 'animate', 'set',
]);

const URL_ATTRIBUTES = new Set([
  'href', 'src', 'action', 'formaction', 'data', 'poster', 'cite', 'background',
  'xlink:href', 'longdesc', 'ping',
]);

const INLINE_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'dfn', 'em', 'font', 'i', 'ins',
  'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup',
  'time', 'tt', 'u', 'var', 'wbr',
]);

const SCRIPT_ONLY = new Set(['script']);
const SCRIPT_AND_STYLE = new Set(['script', 'style']);

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…',
  mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«',
  raquo: '»', copy: '©', reg: '®', trade: '™', bull: '•', middot: '·', times: '×',
  euro: '€', pound: '£', deg: '°', colon: ':', Tab: '\t', NewLine: '\n',
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));?/gi,
    (whole, decimal, hex, name) => {
      if (name) {
        return whole.endsWith(';') && Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
      }
      const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : '\ufffd';
    },
  );
}

const TAG_START = /<(\/?)([a-zA-Z][^\t\n\f\r />]*)/y;
const TAG_END = /[\t\n\f\r /]*>/y;
const ATTRIBUTE =
  /[\t\n\f\r /]*([^\t\n\f\r />][^\t\n\f\r />=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'>][^\t\n\f\r >]*)?))?/y;

function matchAt(regex, text, position) {
  regex.lastIndex = position;
  return regex.exec(text);
}

// Reads the tag starting at `start`. Returns null if no tag starts there. A tag
// that is never closed with ">" comes back with `end` set to -1.
function readTag(html, start) {
  const open = matchAt(TAG_START, html, start);
  if (!open) return null;
  const tag = {
    kind: 'tag',
    name: open[2].toLowerCase(),
    closing: open[1] === '/',
    attributes: [],
    raw: '',
    end: -1,
  };
  let position = start + open[0].length;
  for (;;) {
    const end = matchAt(TAG_END, html, position);
    if (end) {
      tag.end = position + end[0].length;
      tag.raw = html.slice(start, tag.end);
      return tag;
    }
    const attribute = matchAt(ATTRIBUTE, html, position);
    if (!attribute) return tag;
    tag.attributes.push({
      name: attribute[1].toLowerCase(),
      value: attribute[2] ?? attribute[3] ?? attribute[4] ?? null,
    });
    position += attribute[0].length;
  }
}

// Splits markup into text, comments and tags. Elements named in `dropped` are
// left out along with everything inside them.
function tokenize(html, dropped) {
  const tokens = [];
  let position = 0;
  while (position < html.length) {
    const next = html.indexOf('<', position);
    if (next !== position) {
      const end = next === -1 ? html.length : next;
      tokens.push({ kind: 'text', text: html.slice(position, end) });
      position = end;
      continue;
    }

    if (html.startsWith('<!--', position)) {
      const end = html.indexOf('-->', position + 2);
      if (end === -1) break;
      tokens.push({ kind: 'comment', text: html.slice(position + 4, Math.max(end, position + 4)) });
      position = end + 3;
      continue;
    }

    const tag = readTag(html, position);
    if (tag && dropped.has(tag.name)) {
      if (tag.end === -1) break;
      position = tag.end;
      if (!tag.closing) {
        const closer = new RegExp(`</${tag.name}(?=[\\t\\n\\f\\r />])`, 'gi');
        closer.lastIndex = position;
        const found = closer.exec(html);
        const closingTag = found && readTag(html, found.index);
        if (!closingTag || closingTag.end === -1) break;
        position = closingTag.end;
      }
      continue;
    }
    if (tag && tag.end !== -1) {
      tokens.push(tag);
      position = tag.end;
      continue;
    }

    // Declarations and other oddities that browsers treat as comments.
    if (!tag && /[!?/]/.test(html[position + 1] ?? '')) {
      const end = html.indexOf('>', position);
      if (end !== -1) {
        position = end + 1;
        continue;
      }
    }

    // A lone "<". It is harmless only when the next character cannot start a tag.
    const harmless = /[\s\d=]/.test(html[position + 1] ?? '');
    tokens.push({ kind: 'text', text: '<', escaped: harmless ? '<' : '&lt;' });
    position += 1;
  }
  return tokens;
}

function isScriptUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0]/g, '');
  if (/^(?:javascript|vbscript|livescript):/i.test(url)) return true;
  return /^data:/i.test(url) && !/^data:image\/(?:png|gif|jpe?g|webp|avif)[;,]/i.test(url);
}

function renderTag(tag, allowsAttribute) {
  if (tag.closing) return `</${tag.name}>`;
  const kept = tag.attributes.filter(
    ({ name, value }) =>
      /^[a-z_:@][\w:.@-]*$/.test(name) &&
      allowsAttribute(name) &&
      !(value !== null && URL_ATTRIBUTES.has(name) && isScriptUrl(value)),
  );
  if (kept.length === tag.attributes.length) return tag.raw;
  const attributes = kept
    .map(({ name, value }) =>
      value === null ? ` ${name}` : ` ${name}="${value.replace(/"/g, '&quot;')}"`)
    .join('');
  return `<${tag.name}${attributes}${tag.raw.endsWith('/>') ? ' /' : ''}>`;
}

// For items by authors and contributors: ordinary markup stays, scripts go.
function removeScripts(html) {
  return tokenize(html, SCRIPT_AND_STYLE)
    .map((token) => {
      if (token.kind === 'text') return token.escaped ?? token.text;
      if (token.kind === 'comment') {
        return /[<>]|--/.test(token.text) ? '' : `<!--${token.text}-->`;
      }
      if (!/^[a-z][a-z0-9-]*$/.test(token.name) || UNSAFE_TAGS.has(token.name)) return '';
      return renderTag(token, (name) => !name.startsWith('on') && name !== 'srcdoc');
    })
    .join('');
}

function cleanComment(html) {
  return tokenize(html, SCRIPT_ONLY)
    .map((token) => {
      if (token.kind === 'text') return token.escaped ?? token.text;
      if (token.kind === 'comment') return '';
      const allowed = COMMENT_TAGS.get(token.name);
      return allowed ? renderTag(token, (name) => allowed.includes(name)) : '';
    })
    .join('')
    .trim();
}

function stripTags(html) {
  return tokenize(html, SCRIPT_AND_STYLE)
    .map((token) => {
      if (token.kind === 'text') return token.text;
      // Block elements separate words; inline ones do not.
      return token.kind === 'tag' && !INLINE_TAGS.has(token.name) ? ' ' : '';
    })
    .join('');
}

function plainText(html) {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                       */
/* ------------------------------------------------------------------ */

function toText(value) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

const LETTERS = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i', '×': 'x',
};

function truncate(text, length) {
  return Array.from(text).slice(0, length).join('');
}

function slugify(text) {
  const slug = stripTags(text)
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, '')
    .toLowerCase()
    .replace(/[ßæœøđðłþı×]/g, (letter) => LETTERS[letter])
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .replace(/[\s./\u2010-\u2015]+/g, '-')
    .replace(/[^\p{L}\p{N}\p{M}_-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return truncate(slug, MAX_SLUG).replace(/-$/, '');
}

function uniqueSlug(base, isTaken) {
  let slug = base;
  for (let n = 2; isTaken(slug); n += 1) {
    const suffix = `-${n}`;
    slug = truncate(base, MAX_SLUG - suffix.length) + suffix;
  }
  return slug;
}

// Makes text comparable regardless of case and accents.
function fold(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// Words are separate terms, "quoted text" is one term, and "-" excludes.
function parseSearch(search) {
  const wanted = [];
  const unwanted = [];
  for (const match of search.matchAll(/(-?)"([^"]*)"|(\S+)/g)) {
    let exclude = match[1] === '-';
    let term = match[2];
    if (term === undefined) {
      exclude = match[3].startsWith('-');
      term = (exclude ? match[3].slice(1) : match[3]).replace(/"/g, '');
    }
    term = fold(term).replace(/\s+/g, ' ').trim();
    if (term) (exclude ? unwanted : wanted).push(term);
  }
  return { wanted, unwanted };
}

function isEmail(email) {
  return (
    email.length <= 254 &&
    !/^\.|\.\.|\.@/.test(email) &&
    /^[^\s@<>(),;:"\\[\]]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(email)
  );
}

const isLive = (status) =>
  status === 'published' || status === 'scheduled' || status === 'private';

/* ------------------------------------------------------------------ */
/* Site                                                               */
/* ------------------------------------------------------------------ */

export function createSite({ now = Date.now } = {}) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // lower-case name -> { name, slug }
  const lastVisitorComment = new Map(); // email -> time
  let lastId = 0;

  const newId = () => (lastId += 1);
  const roleOf = (userId) => users.get(userId)?.role ?? null;
  const isEditor = (role) => role === 'administrator' || role === 'editor';

  // Scheduled items go live when their time comes. Every method that depends
  // on status calls this first.
  function publishDue() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === 'scheduled' && item.date <= time) item.status = 'published';
    }
    return time;
  }

  /* ---- views ---- */

  // Comments keep their own status while their item is in the trash, so
  // restoring the item puts them back exactly as they were.
  const commentStatus = (comment) =>
    items.get(comment.item)?.status === 'trashed' ? 'trashed' : comment.status;

  function viewComment(comment) {
    return {
      id: comment.id,
      item: comment.item,
      text: comment.text,
      status: commentStatus(comment),
      parent: comment.parent,
    };
  }

  function viewItem(item) {
    let approved = 0;
    for (const comment of comments.values()) {
      if (comment.item === item.id && commentStatus(comment) === 'approved') approved += 1;
    }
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
      tags: [...item.tags],
      comments: approved,
    };
  }

  /* ---- slugs, parents and tags ---- */

  // Articles share one set of slugs. Pages only need to differ from siblings.
  function availableSlug(base, item) {
    return uniqueSlug(base, (slug) => {
      if (RESERVED_SLUGS.has(slug)) return true;
      for (const other of items.values()) {
        if (
          other.id !== item.id &&
          other.status !== 'trashed' &&
          other.type === item.type &&
          other.slug === slug &&
          (item.type !== 'page' || other.parent === item.parent)
        ) {
          return true;
        }
      }
      return false;
    });
  }

  function validParent(parentId, itemId) {
    if (!items.has(parentId)) return null;
    for (let id = parentId; id !== null; id = items.get(id)?.parent ?? null) {
      if (id === itemId) return null;
    }
    return parentId;
  }

  function registerTags(names) {
    const result = [];
    for (const value of Array.isArray(names) ? names : []) {
      const name = stripTags(toText(value)).replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (!tags.has(key)) {
        const base = slugify(name) || String(newId());
        const slug = uniqueSlug(base, (candidate) =>
          [...tags.values()].some((tag) => tag.slug === candidate));
        tags.set(key, { name, slug });
      }
      const known = tags.get(key).name;
      if (!result.includes(known)) result.push(known);
    }
    return result;
  }

  function findTag(value) {
    const name = toText(value).replace(/\s+/g, ' ').trim().toLowerCase();
    if (!name) return null;
    return tags.get(name) ?? [...tags.values()].find((tag) => tag.slug === name) ?? null;
  }

  /* ---- permissions ---- */

  function allowed(userId, action, item) {
    const role = roleOf(userId);
    const owns = role !== null && item.author === userId;

    if (action === 'publish') return isEditor(role) || role === 'author';

    if (action === 'read') {
      return item.status === 'published' || isEditor(role) || owns;
    }

    if (action === 'edit' || action === 'delete') {
      if (isEditor(role)) return true;
      if (!owns || item.type === 'page') return false;
      if (role === 'author') return true;
      // Contributors lose control of their work once it has been accepted.
      const status = item.status === 'trashed' ? item.trashedFrom : item.status;
      return role === 'contributor' && status !== 'published' && status !== 'scheduled';
    }

    return false;
  }

  function moveToTrash(item) {
    item.trashedFrom = item.status;
    item.status = 'trashed';
  }

  /* ---- users ---- */

  function addUser(input) {
    const { role } = input ?? {};
    if (!ROLES.has(role)) return null;
    const user = { id: newId(), role };
    users.set(user.id, user);
    return { ...user };
  }

  // Without someone to give them to, the user's items go to the trash, where
  // they can still be recovered.
  function removeUser(id, options) {
    publishDue();
    const giveTo = options?.giveTo ?? null;
    if (!users.has(id)) return null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
    for (const item of items.values()) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (item.status !== 'trashed') moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  /* ---- items ---- */

  function save(input) {
    const time = publishDue();
    const fields = input ?? {};
    const given = (name) => fields[name] !== undefined;

    const isNew = fields.id === undefined || fields.id === null;
    const old = isNew ? null : items.get(fields.id);
    if (!isNew && !old) return null;

    const next = old
      ? { ...old }
      : {
          id: null,
          type: 'article',
          title: '',
          content: '',
          excerpt: '',
          slug: '',
          status: 'draft',
          trashedFrom: null,
          date: time,
          dateFixed: false,
          author: null,
          parent: null,
          tags: [],
          sticky: false,
          password: '',
          history: [],
        };

    next.type = fields.type ?? next.type;
    next.status = fields.status ?? next.status;
    next.author = fields.author ?? next.author;
    if (!TYPES.has(next.type) || !STATUSES.has(next.status)) return null;
    if ((isNew || next.author !== old.author) && !users.has(next.author)) return null;

    const trusted = isEditor(roleOf(next.author));
    for (const name of ['title', 'content', 'excerpt']) {
      if (!given(name)) continue;
      const text = toText(fields[name]);
      next[name] = trusted ? text : removeScripts(text);
    }
    if (![next.title, next.content, next.excerpt].some((text) => text.trim())) return null;

    if (fields.date !== undefined && fields.date !== null) {
      if (!Number.isFinite(fields.date)) return null;
      // Handing back an unchanged date does not pin a draft to it.
      if (isNew || fields.date !== old.date) next.dateFixed = true;
      next.date = fields.date;
    }

    // Everything has been checked; nothing below refuses.
    if (isNew) next.id = newId();
    if (given('parent')) next.parent = validParent(fields.parent, next.id);
    if (given('tags')) next.tags = registerTags(fields.tags);
    if (given('sticky')) next.sticky = Boolean(fields.sticky);
    if (given('password')) next.password = toText(fields.password);

    // An unpublished item with no chosen date takes the date it goes live.
    if (!next.dateFixed && next.status !== 'trashed') next.date = time;
    if (next.status === 'published' || next.status === 'scheduled') {
      next.status = next.date > time ? 'scheduled' : 'published';
    }
    if (isLive(next.status)) next.dateFixed = true;

    if (next.status !== 'trashed') next.trashedFrom = null;
    else if (old?.status !== 'trashed') next.trashedFrom = old?.status ?? 'draft';

    if (given('slug')) {
      let slug = toText(fields.slug);
      if (old?.status === 'trashed' && slug.endsWith(TRASH_SUFFIX)) {
        slug = slug.slice(0, -TRASH_SUFFIX.length);
      }
      next.slug = slugify(slug);
    }
    if (isLive(next.status)) {
      const settled =
        old &&
        isLive(old.status) &&
        next.slug !== '' &&
        next.slug === old.slug &&
        next.type === old.type &&
        next.parent === old.parent;
      if (!settled) {
        next.slug = availableSlug(next.slug || slugify(next.title) || String(next.id), next);
      }
    }

    if (
      old &&
      (next.title !== old.title || next.content !== old.content || next.excerpt !== old.excerpt)
    ) {
      next.history = [...old.history, { title: next.title, content: next.content }];
    }

    items.set(next.id, next);
    return viewItem(next);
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
    item.status = 'draft';
    item.trashedFrom = null;
    return viewItem(item);
  }

  function erase(id) {
    publishDue();
    const item = items.get(id);
    if (!item) return null;
    const result = viewItem(item);
    items.delete(id);
    for (const comment of [...comments.values()]) {
      if (comment.item === id) comments.delete(comment.id);
    }
    // Children move up a level, where their slugs may clash with new siblings.
    for (const child of items.values()) {
      if (child.parent !== id) continue;
      child.parent = item.parent;
      if (isLive(child.status)) child.slug = availableSlug(child.slug, child);
    }
    return result;
  }

  function list(options) {
    publishDue();
    const { search, tag, page } = options ?? {};
    const query = toText(search).trim();
    const tagName = toText(tag).trim();

    let found = [...items.values()].filter(
      (item) => item.type === 'article' && item.status === 'published',
    );

    if (tagName) {
      const wantedTag = findTag(tagName);
      found = wantedTag ? found.filter((item) => item.tags.includes(wantedTag.name)) : [];
    }

    const rank = new Map();
    if (query) {
      const { wanted, unwanted } = parseSearch(query);
      found = found.filter((item) => {
        // A search must not reveal what a protected item says.
        if (item.password) return false;
        const title = fold(plainText(item.title));
        const text = [title, fold(plainText(item.content)), fold(plainText(item.excerpt))].join('\n');
        if (unwanted.some((term) => text.includes(term))) return false;
        if (!wanted.every((term) => text.includes(term))) return false;
        rank.set(item.id, wanted.every((term) => title.includes(term)) ? 0 : 1);
        return true;
      });
    } else if (!tagName) {
      // Sticky articles lead the main list only.
      for (const item of found) rank.set(item.id, item.sticky ? 0 : 1);
    }

    found.sort(
      (a, b) =>
        (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0) || b.date - a.date || b.id - a.id,
    );

    const number = Math.max(1, Math.floor(Number(toText(page))) || 1);
    return found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE).map((item) => item.id);
  }

  function can(user, action, itemId) {
    publishDue();
    const item = items.get(itemId);
    return item ? allowed(user, action, item) : false;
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

  function tag(name) {
    publishDue();
    const found = findTag(name);
    if (!found) return null;
    // Counts what a visitor would find by following the tag.
    let count = 0;
    for (const item of items.values()) {
      if (
        item.type === 'article' &&
        item.status === 'published' &&
        item.tags.includes(found.name)
      ) {
        count += 1;
      }
    }
    return { name: found.name, slug: found.slug, count };
  }

  /* ---- comments ---- */

  // Staff and the item's own author are approved at once. Others are held until
  // they have had a comment approved, and whenever they post several links.
  function initialStatus(item, draft) {
    if (draft.user !== null && (isEditor(roleOf(draft.user)) || item.author === draft.user)) {
      return 'approved';
    }
    const links = draft.text.match(/<a\s[^>]*href|https?:\/\/(?![^<>]*>)/gi) ?? [];
    const anchors = links.filter((link) => link.startsWith('<')).length;
    if (Math.max(anchors, links.length - anchors) >= LINKS_BEFORE_HOLD) return 'held';
    for (const earlier of comments.values()) {
      if (commentStatus(earlier) !== 'approved') continue;
      const samePerson =
        draft.user !== null
          ? earlier.user === draft.user
          : earlier.user === null && earlier.email === draft.email && earlier.name === draft.name;
      if (samePerson) return 'approved';
    }
    return 'held';
  }

  function comment(input) {
    const time = publishDue();
    const fields = input ?? {};
    const user = fields.user ?? null;
    const parent = fields.parent ?? null;

    if (user !== null && !users.has(user)) return null;

    const item = items.get(fields.item);
    if (!item || item.type === 'page') return null;
    if (item.status !== 'published' && item.status !== 'private') return null;
    if (!allowed(user, 'read', item)) return null;
    // There is no way to supply the password here, so only those who could
    // see past it anyway may comment.
    if (item.password && !allowed(user, 'edit', item)) return null;

    if (parent !== null) {
      const replyTo = comments.get(parent);
      if (!replyTo || replyTo.item !== item.id || replyTo.status !== 'approved') return null;
    }

    const text = cleanComment(toText(fields.text));
    if (!text || text.length > MAX_COMMENT_LENGTH) return null;

    let name = '';
    let email = '';
    if (user === null) {
      name = plainText(toText(fields.name));
      email = toText(fields.email).trim().toLowerCase();
      if (!name || !isEmail(email)) return null;
      const last = lastVisitorComment.get(email);
      if (last !== undefined && time - last < COMMENT_INTERVAL) return null;
      lastVisitorComment.set(email, time);
    }

    const created = { id: null, item: item.id, text, status: 'held', parent, user, name, email };
    created.status = initialStatus(item, created);
    created.id = newId();
    comments.set(created.id, created);
    return viewComment(created);
  }

  function moderate(commentId, status) {
    const found = comments.get(commentId);
    if (!found || !COMMENT_STATUSES.has(status)) return null;
    // Comments in the trash with their item can only come back with it.
    if (items.get(found.item)?.status === 'trashed') return null;
    found.status = status;
    return viewComment(found);
  }

  function getComment(id) {
    const found = comments.get(id);
    return found ? viewComment(found) : null;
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

I haven't run this code. Where the definition was open, I chose the following:

**Items**
- **Dates:** An undated draft takes the date it goes live. A published item with a future date becomes `scheduled`, and goes live by itself when that time comes.
- **Slugs:** Clashes get `-2`, `-3` and so on. Articles must differ from other articles, and pages only from pages with the same parent.
- **Script removal:** `save` doesn't say who is saving, so the item's author decides whether scripts are removed. Removal also covers event-handler attributes, `javascript:` links, styles and embeds such as `iframe`.
- **Erasing a parent:** Its children move up to the erased item's own parent.

**Users and permissions**
- **Removing a user:** Without `giveTo`, their items go to the trash.
- **Contributors:** They can edit or delete their own items only until those are published or scheduled.
- **Pages:** Only editors and administrators can edit or delete them. An author still gets `true` for `publish` on a page, because your rule says that depends only on the role.

**Lists and search**
- **Order:** Lists show 10 articles per page, newest first. Sticky articles lead the main list, but not search or tag results.
- **Protected items:** Items with a password never appear in search results, so a search can't reveal their content.
- **Tag counts:** `count` covers published articles only.

**Comments**
- **Approval:** Comments from editors, administrators and the item's own author are approved at once. Anyone else is held until they have had a comment approved, and whenever they post two or more links.
- **Where allowed:** Comments are taken on published articles, and on private ones from people who can read them. If the article has a password, only people who can edit it may comment.
- **Moderation:** Comments on a trashed item can't be moderated until the item is restored.