This is a single-file implementation. I haven't run it or tested it.

```js
const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const TRUSTED_ROLES = new Set(["administrator", "editor"]);
const PUBLISHING_ROLES = new Set(["administrator", "editor", "author"]);
const TYPES = new Set(["article", "page"]);
const ITEM_STATUSES = new Set(["draft", "pending", "scheduled", "published", "private", "trashed"]);
const LIVE_STATUSES = new Set(["scheduled", "published", "private"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);
const RESERVED_SLUGS = ["feed", "rss", "rss2", "rdf", "atom", "embed"];

const TRASH_SUFFIX = "__trashed";
const MAX_SLUG_LENGTH = 200;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const COMMENT_INTERVAL = 15_000;
const LINKS_BEFORE_REVIEW = 2;
const PROTECTED_SUMMARY = "There is no excerpt because this is a protected post.";

/* ------------------------------------------------------------------ */
/* Markup                                                              */
/* ------------------------------------------------------------------ */

const words = (text) => text.trim().split(/\s+/).filter(Boolean);

const BLOCK_TAGS = new Set(words(`
  address article aside blockquote br caption dd details div dl dt figcaption
  figure footer h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section
  summary table tbody td tfoot th thead tr ul
`));

const ITEM_TAGS = new Set(words(`
  a abbr address area article aside audio b bdi bdo big blockquote br button
  caption cite code col colgroup dd del details dfn div dl dt em figcaption
  figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label li
  main map mark menu nav ol p picture pre q rp rt ruby s samp section small
  source span strike strong sub summary sup table tbody td tfoot th thead time
  tr track tt u ul var video wbr
`));

const COMMENT_TAGS = new Map([
  ["a", ["href", "title"]],
  ["abbr", ["title"]],
  ["b", []],
  ["blockquote", ["cite"]],
  ["cite", []],
  ["code", []],
  ["del", ["datetime"]],
  ["em", []],
  ["i", []],
  ["q", ["cite"]],
  ["s", []],
  ["strike", []],
  ["strong", []],
]);

const URL_ATTRIBUTES = new Set([
  "href", "src", "cite", "action", "formaction", "poster", "background",
  "longdesc", "data", "xlink:href",
]);
const SAFE_SCHEMES = new Set([
  "http", "https", "mailto", "tel", "sms", "ftp", "ftps", "news", "irc", "feed", "webcal",
]);

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©", reg: "®",
  trade: "™", times: "×", middot: "·", bull: "•", euro: "€", pound: "£",
  colon: ":", Tab: "\t", NewLine: "\n",
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z]+);)/gi,
    (whole, hex, decimal, name) => {
      if (name) return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : "\ufffd";
    },
  );
}

/**
 * Splits markup into text, stray "<" characters, tags and HTML comments.
 * Elements named in `dropped` are skipped along with everything inside them.
 */
function* tokenize(html, dropped) {
  const comment = /<!--[\s\S]*?-->/y;
  const bogus = /<(?:[!?]|\/(?![a-z]))[^>]*>/iy;
  const tag = /<(\/?)([a-z][^\s\/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/iy;
  const looseTag = /<(\/?)([a-z][^\s\/>]*)([^>]*)>/iy;
  const unfinishedScript = /<script(?:[\s\/]|$)/iy;
  const matchAt = (pattern, index) => {
    pattern.lastIndex = index;
    return pattern.exec(html);
  };

  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open === -1) {
      yield { kind: "text", raw: html.slice(at) };
      return;
    }
    if (open > at) yield { kind: "text", raw: html.slice(at, open) };

    let match = matchAt(comment, open);
    if (match) {
      yield { kind: "comment", raw: match[0] };
      at = open + match[0].length;
      continue;
    }
    match = matchAt(bogus, open);
    if (match) {
      at = open + match[0].length;
      continue;
    }
    match = matchAt(tag, open) ?? matchAt(looseTag, open);
    if (match) {
      const name = match[2].toLowerCase();
      const closing = match[1] === "/";
      at = open + match[0].length;
      if (dropped.has(name) && !closing) {
        const end = new RegExp(`</${name}(?=[\\s/>])[^>]*>`, "gi");
        end.lastIndex = at;
        if (!end.exec(html)) return;
        at = end.lastIndex;
        continue;
      }
      yield { kind: "tag", name, closing, attributes: match[3] };
      continue;
    }
    if (matchAt(unfinishedScript, open)) return;
    yield { kind: "stray", next: html[open + 1] ?? "" };
    at = open + 1;
  }
}

function isSafeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0]/g, "");
  const beforePath = url.split(/[/?#]/, 1)[0];
  const colon = beforePath.indexOf(":");
  return colon === -1 || SAFE_SCHEMES.has(beforePath.slice(0, colon).toLowerCase());
}

function isSafeStyle(value) {
  return !/expression|javascript|url\s*\(|@import|behavior|binding|\\|\/\*/i.test(decodeEntities(value));
}

function cleanAttributes(source, allows) {
  const pattern = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;
  const seen = new Set();
  let result = "";
  for (const [, rawName, double, single, bare] of source.matchAll(pattern)) {
    const name = rawName.toLowerCase();
    if (seen.has(name) || !/^[a-z_][\w:.-]*$/.test(name) || !allows(name)) continue;
    seen.add(name);
    const value = double ?? single ?? bare;
    if (value === undefined) {
      result += ` ${name}`;
      continue;
    }
    if (URL_ATTRIBUTES.has(name) && !isSafeUrl(value)) continue;
    if (name === "style" && !isSafeStyle(value)) continue;
    const escaped = value
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    result += ` ${name}="${escaped}"`;
  }
  return result;
}

function cleanMarkup(html, { dropped, allowsTag, allowsAttribute, keepComments }) {
  let result = "";
  for (const token of tokenize(html, dropped)) {
    if (token.kind === "text") {
      result += token.raw;
    } else if (token.kind === "stray") {
      // Only leave "<" bare where it cannot become a tag once its
      // neighbours have been removed.
      result += /[\s\d=]/.test(token.next) ? "<" : "&lt;";
    } else if (token.kind === "comment") {
      if (keepComments && /^<!--(?!-?>)[^<>]*-->$/.test(token.raw)) result += token.raw;
    } else if (allowsTag(token.name)) {
      if (token.closing) {
        result += `</${token.name}>`;
      } else {
        const attributes = cleanAttributes(
          token.attributes,
          (name) => allowsAttribute(token.name, name),
        );
        const selfClosing = /(?:^|[\s"'])\/\s*$/.test(token.attributes);
        result += `<${token.name}${attributes}${selfClosing ? " /" : ""}>`;
      }
    }
  }
  return result;
}

const SCRIPT_ONLY = new Set(["script"]);
const SCRIPT_AND_STYLE = new Set(["script", "style"]);

const cleanItemMarkup = (html) => cleanMarkup(html, {
  dropped: SCRIPT_AND_STYLE,
  allowsTag: (tag) => ITEM_TAGS.has(tag),
  allowsAttribute: (_tag, name) =>
    !name.startsWith("on") && name !== "srcdoc" && name !== "formaction",
  keepComments: true,
});

const cleanCommentMarkup = (html) => cleanMarkup(html, {
  dropped: SCRIPT_ONLY,
  allowsTag: (tag) => COMMENT_TAGS.has(tag),
  allowsAttribute: (tag, name) => COMMENT_TAGS.get(tag).includes(name),
  keepComments: false,
});

/** The readable text of some markup, on one line. */
function plainText(html) {
  let text = "";
  for (const token of tokenize(html, SCRIPT_AND_STYLE)) {
    if (token.kind === "text") text += token.raw;
    else if (token.kind === "stray") text += "<";
    else if (token.kind === "tag" && BLOCK_TAGS.has(token.name)) text += " ";
  }
  return words(decodeEntities(text)).join(" ");
}

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const SPECIAL_LETTERS = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i",
};

function cutSlug(slug, length) {
  if (slug.length <= length) return slug;
  return slug.slice(0, length).replace(/[\ud800-\udbff]$/, "").replace(/-+$/, "");
}

function slugify(source) {
  const slug = plainText(source)
    .normalize("NFKD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (letter) => SPECIAL_LETTERS[letter])
    .replace(/[\s./\u2010-\u2015\u2212]+/g, "-")
    .replace(/[^\p{L}\p{N}\p{M}_-]+/gu, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cutSlug(slug, MAX_SLUG_LENGTH);
}

/** Folds case and accents so searches match the way readers expect. */
const fold = (text) =>
  text.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/\s+/g, " ");

/** Splits a search into words and "quoted phrases", either negated by "-". */
function parseSearch(search) {
  const include = [];
  const exclude = [];
  for (const [, minus, phrase, word] of search.matchAll(/(-?)"([^"]*)"|(\S+)/g)) {
    let term = phrase ?? word;
    let negative = minus === "-";
    if (word !== undefined && word.startsWith("-")) {
      negative = true;
      term = word.slice(1);
    }
    term = fold(term).trim();
    if (term) (negative ? exclude : include).push(term);
  }
  return { include, exclude };
}

function isEmail(value) {
  if (typeof value !== "string" || value.length > 254) return false;
  const parts = value.split("@");
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!/^[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*$/i.test(local)) {
    return false;
  }
  const labels = domain.split(".");
  return labels.length > 1
    && labels.every((label) => /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(label));
}

/* ------------------------------------------------------------------ */
/* Site                                                                */
/* ------------------------------------------------------------------ */

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // folded name -> { name, slug }
  const lastVisit = new Map(); // visitor email -> time of last comment
  let lastUserId = 0;
  let lastItemId = 0;
  let lastCommentId = 0;

  /* ---- lookups ---- */

  /** A scheduled item becomes published once its time has come. */
  function settle(item) {
    if (item.status === "scheduled" && item.date <= now()) item.status = "published";
    return item;
  }

  function findItem(id) {
    const item = items.get(id);
    return item ? settle(item) : null;
  }

  const allItems = () => [...items.values()].map(settle);

  const shownSlug = (item) => (item.status === "trashed" ? item.trashSlug : item.slug);

  /** Comments follow their item into the trash without losing their own status. */
  const commentStatus = (comment) =>
    (items.get(comment.item)?.status === "trashed" ? "trashed" : comment.status);

  function countComments(item) {
    let count = 0;
    for (const comment of comments.values()) {
      if (comment.item === item.id && commentStatus(comment) === "approved") count += 1;
    }
    return count;
  }

  const showItem = (item) => ({
    id: item.id,
    type: item.type,
    title: item.title,
    content: item.content,
    slug: shownSlug(item),
    status: item.status,
    date: item.date,
    author: item.author,
    parent: item.parent,
    tags: item.tags.map((key) => tags.get(key).name),
    comments: countComments(item),
  });

  const showComment = (comment) => ({
    id: comment.id,
    item: comment.item,
    text: comment.text,
    status: commentStatus(comment),
    parent: comment.parent,
  });

  /* ---- slugs ---- */

  /** Pages are addressed beneath their parent, so only siblings can clash. */
  const sameScope = (a, b) =>
    a.type === b.type && (a.type !== "page" || a.parent === b.parent);

  function firstFree(wanted, taken) {
    if (!taken.has(wanted)) return wanted;
    for (let n = 2; ; n += 1) {
      const suffix = `-${n}`;
      const candidate = cutSlug(wanted, MAX_SLUG_LENGTH - suffix.length) + suffix;
      if (!taken.has(candidate)) return candidate;
    }
  }

  function uniqueSlug(item, wanted) {
    const taken = new Set(RESERVED_SLUGS);
    for (const other of items.values()) {
      if (other.id !== item.id && sameScope(item, other)) taken.add(shownSlug(other));
    }
    return firstFree(wanted, taken);
  }

  const makeTrashSlug = (item) => uniqueSlug(
    item,
    cutSlug(item.slug, MAX_SLUG_LENGTH - TRASH_SUFFIX.length) + TRASH_SUFFIX,
  );

  /* ---- tags ---- */

  const tagName = (name) => plainText(name);
  const tagKey = (name) => tagName(name).normalize("NFC").toLowerCase();

  function registerTag(name) {
    const key = tagKey(name);
    if (!tags.has(key)) {
      const taken = new Set([...tags.values()].map((entry) => entry.slug));
      const slug = firstFree(slugify(name) || String(tags.size + 1), taken);
      tags.set(key, { name: tagName(name), slug });
    }
    return key;
  }

  /* ---- trash ---- */

  function moveToTrash(item) {
    item.trashSlug = makeTrashSlug(item);
    item.trashedFrom = item.status;
    item.status = "trashed";
  }

  /* ---- hierarchy ---- */

  function resolveParent(id, parent) {
    if (parent === null || !items.has(parent)) return null;
    const seen = new Set();
    for (let at = parent; at !== null && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (at === id) return null;
      seen.add(at);
    }
    return parent;
  }

  /* ---- permissions ---- */

  function canRead(user, item) {
    if (item.status === "published") return true;
    if (!user) return false;
    return TRUSTED_ROLES.has(user.role) || item.author === user.id;
  }

  /** Editing and deleting follow the same rules. */
  function canChange(user, item) {
    if (!user) return false;
    if (TRUSTED_ROLES.has(user.role)) return true;
    if (item.type === "page" || item.author !== user.id) return false;
    if (user.role === "author") return true;
    if (user.role !== "contributor") return false;
    const status = item.status === "trashed" ? item.trashedFrom : item.status;
    return status !== "published" && status !== "scheduled";
  }

  /* ---- methods ---- */

  function addUser(input) {
    const role = input?.role;
    if (!ROLES.has(role)) return null;
    lastUserId += 1;
    users.set(lastUserId, { id: lastUserId, role });
    return { id: lastUserId, role };
  }

  function removeUser(id, options) {
    const giveTo = options?.giveTo ?? null;
    if (!users.has(id)) return null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
    for (const item of allItems()) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (item.status !== "trashed") moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  function save(input) {
    const fields = input ?? {};
    const creating = fields.id === undefined || fields.id === null;
    const existing = creating ? null : findItem(fields.id);
    if (!creating && !existing) return null;

    const time = now();
    // Work on a copy, so that a refusal leaves nothing half done.
    const next = existing ? { ...existing } : {
      id: lastItemId + 1,
      type: "article",
      title: "",
      content: "",
      excerpt: "",
      slug: "",
      trashSlug: "",
      status: "draft",
      trashedFrom: null,
      date: time,
      dateIsOpen: true, // no date chosen yet: publishing will set it
      author: null,
      parent: null,
      tags: [],
      sticky: false,
      password: "",
      history: [],
    };

    if (fields.type !== undefined) {
      if (!TYPES.has(fields.type)) return null;
      next.type = fields.type;
    }

    if (fields.author !== undefined && fields.author !== next.author) {
      if (!users.has(fields.author)) return null;
      next.author = fields.author;
    }
    if (next.author === null) return null;

    const trusted = TRUSTED_ROLES.has(users.get(next.author)?.role);
    for (const name of ["title", "content", "excerpt"]) {
      if (fields[name] === undefined) continue;
      const value = fields[name] ?? "";
      if (typeof value !== "string") return null;
      next[name] = trusted ? value : cleanItemMarkup(value);
    }
    if (![next.title, next.content, next.excerpt].some((text) => text.trim())) return null;

    if (fields.password !== undefined) {
      const password = fields.password ?? "";
      if (typeof password !== "string") return null;
      next.password = password;
    }
    if (fields.sticky !== undefined) next.sticky = Boolean(fields.sticky);

    if (fields.tags !== undefined) {
      const names = fields.tags ?? [];
      if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) return null;
    }

    if (fields.parent !== undefined) next.parent = resolveParent(next.id, fields.parent);

    if (fields.date !== undefined && fields.date !== null) {
      if (!Number.isFinite(fields.date)) return null;
      if (!existing || fields.date !== existing.date) {
        next.date = fields.date;
        next.dateIsOpen = false;
      }
    }

    const wasTrashed = next.status === "trashed";
    const wanted = fields.status ?? next.status;
    if (!ITEM_STATUSES.has(wanted)) return null;
    const trashing = wanted === "trashed" && !wasTrashed;
    if (!trashing) next.status = wanted;

    if (LIVE_STATUSES.has(next.status)) {
      if (next.dateIsOpen) {
        next.date = time;
        next.dateIsOpen = false;
      }
      if (next.status !== "private") {
        next.status = next.date > time ? "scheduled" : "published";
      }
    }

    if (fields.slug !== undefined && !(existing && fields.slug === shownSlug(existing))) {
      const slug = fields.slug ?? "";
      if (typeof slug !== "string") return null;
      next.slug = slugify(slug);
    }
    if (!next.slug && LIVE_STATUSES.has(next.status)) {
      next.slug = slugify(next.title) || String(next.id);
    }
    const slugMoved = !existing || next.slug !== existing.slug || !sameScope(next, existing);
    if (next.status === "trashed") {
      if (slugMoved) next.trashSlug = makeTrashSlug(next);
    } else {
      if (next.slug && (slugMoved || wasTrashed)) next.slug = uniqueSlug(next, next.slug);
      next.trashSlug = "";
      next.trashedFrom = null;
    }

    if (existing && ["title", "content", "excerpt"].some((name) => next[name] !== existing[name])) {
      next.history = [...existing.history, { title: next.title, content: next.content }];
    }

    // Nothing below can refuse.
    if (fields.tags !== undefined) {
      const names = (fields.tags ?? []).filter((name) => tagKey(name));
      next.tags = [...new Set(names.map(registerTag))];
    }
    if (!existing) lastItemId = next.id;
    items.set(next.id, next);
    if (trashing) moveToTrash(next);
    return showItem(next);
  }

  function get(id) {
    const item = findItem(id);
    return item ? showItem(item) : null;
  }

  function trash(id) {
    const item = findItem(id);
    if (!item || item.status === "trashed") return null;
    moveToTrash(item);
    return showItem(item);
  }

  function restore(id) {
    const item = findItem(id);
    if (!item || item.status !== "trashed") return null;
    item.status = "draft";
    item.trashedFrom = null;
    item.trashSlug = "";
    // Something else may have taken the slug in the meantime.
    if (item.slug) item.slug = uniqueSlug(item, item.slug);
    return showItem(item);
  }

  function erase(id) {
    const item = findItem(id);
    if (!item) return null;
    const shown = showItem(item);
    items.delete(id);
    for (const comment of [...comments.values()]) {
      if (comment.item === id) comments.delete(comment.id);
    }
    // Children move up to the erased item's own parent.
    for (const child of items.values()) {
      if (child.parent !== id) continue;
      child.parent = item.parent;
      if (child.status === "trashed") child.trashSlug = makeTrashSlug(child);
      else if (child.slug) child.slug = uniqueSlug(child, child.slug);
    }
    return shown;
  }

  function list(input) {
    const { search, tag: wantedTag, page } = input ?? {};
    const newestFirst = (a, b) => b.date - a.date || b.id - a.id;
    let found = allItems()
      .filter((item) => item.type === "article" && item.status === "published")
      .sort(newestFirst);

    const byTag = wantedTag !== undefined && wantedTag !== null;
    if (byTag) {
      const key = tagKey(String(wantedTag));
      found = found.filter((item) => item.tags.includes(key));
    }

    const { include, exclude } = parseSearch(typeof search === "string" ? search : "");
    const searching = include.length > 0 || exclude.length > 0;
    if (searching) {
      const inTitle = [];
      const elsewhere = [];
      for (const item of found) {
        // Finding a protected item by its words would give its content away.
        if (item.password) continue;
        const title = fold(plainText(item.title));
        const texts = [title, fold(plainText(item.content)), fold(plainText(item.excerpt))];
        const contains = (term) => texts.some((text) => text.includes(term));
        if (!include.every(contains) || exclude.some(contains)) continue;
        const titleMatches = include.length > 0 && include.every((term) => title.includes(term));
        (titleMatches ? inTitle : elsewhere).push(item);
      }
      found = [...inTitle, ...elsewhere];
    }

    // Sticky articles lead the main list only.
    if (!byTag && !searching) {
      found = [...found.filter((item) => item.sticky), ...found.filter((item) => !item.sticky)];
    }

    const number = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
    return found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE).map((item) => item.id);
  }

  function can(userId, action, itemId) {
    const user = users.get(userId) ?? null;
    if (action === "publish") return user !== null && PUBLISHING_ROLES.has(user.role);
    const item = findItem(itemId);
    if (!item) return false;
    if (action === "read") return canRead(user, item);
    if (action === "edit" || action === "delete") return canChange(user, item);
    return false;
  }

  function comment(input) {
    const fields = input ?? {};
    const item = findItem(fields.item);
    if (!item || item.type === "page") return null;

    const isVisitor = fields.user === undefined || fields.user === null;
    const user = isVisitor ? null : users.get(fields.user);
    if (!isVisitor && !user) return null;

    if (item.status !== "published" && item.status !== "private") return null;
    if (!canRead(user, item)) return null;
    // There is no way to give the password here, so only those who can
    // change a protected item are known to be allowed to see it.
    if (item.password && !canChange(user, item)) return null;

    let name = null;
    let email = null;
    if (isVisitor) {
      name = typeof fields.name === "string" ? plainText(fields.name) : "";
      email = typeof fields.email === "string" ? fields.email.trim().toLowerCase() : "";
      if (!name || !isEmail(email)) return null;
    }

    if (typeof fields.text !== "string") return null;
    const text = cleanCommentMarkup(fields.text).trim();
    if (!plainText(text)) return null;

    const parent = fields.parent ?? null;
    if (parent !== null) {
      const above = comments.get(parent);
      if (!above || above.item !== item.id) return null;
      if (above.status === "spam" || above.status === "trashed") return null;
    }

    const time = now();
    if (isVisitor) {
      const last = lastVisit.get(email);
      if (last !== undefined && time - last < COMMENT_INTERVAL) return null;
      lastVisit.set(email, time);
    }

    lastCommentId += 1;
    const created = {
      id: lastCommentId,
      item: item.id,
      user: user?.id ?? null,
      name,
      email,
      text,
      parent,
      status: firstStatus({ item, user, name, email, text }),
    };
    comments.set(created.id, created);
    return showComment(created);
  }

  /** Staff and the item's author are trusted; others once approved before. */
  function firstStatus({ item, user, name, email, text }) {
    if (user && (TRUSTED_ROLES.has(user.role) || user.id === item.author)) return "approved";
    const links = text.match(/<a\s[^>]*href=/gi)?.length ?? 0;
    if (links >= LINKS_BEFORE_REVIEW) return "held";
    for (const earlier of comments.values()) {
      if (earlier.status !== "approved") continue;
      const samePerson = user
        ? earlier.user === user.id
        : earlier.user === null && earlier.email === email && earlier.name === name;
      if (samePerson) return "approved";
    }
    return "held";
  }

  function moderate(commentId, status) {
    const found = comments.get(commentId);
    if (!found || !COMMENT_STATUSES.has(status)) return null;
    // Comments in the trash with their item come back as they were.
    if (items.get(found.item)?.status === "trashed") return null;
    found.status = status;
    return showComment(found);
  }

  function getComment(id) {
    const found = comments.get(id);
    return found ? showComment(found) : null;
  }

  function tag(name) {
    if (typeof name !== "string") return null;
    const key = tagKey(name);
    const found = tags.get(key);
    if (!found) return null;
    const count = allItems().filter((item) =>
      item.type === "article" && item.status === "published" && item.tags.includes(key)).length;
    return { name: found.name, slug: found.slug, count };
  }

  function history(id) {
    const item = findItem(id);
    return item ? item.history.map((entry) => ({ ...entry })) : null;
  }

  function summary(id) {
    const item = findItem(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    const excerpt = plainText(item.excerpt);
    if (excerpt) return excerpt;
    const all = words(plainText(item.content));
    const start = all.slice(0, SUMMARY_WORDS).join(" ");
    return all.length > SUMMARY_WORDS ? `${start} […]` : start;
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

Where the definition left things open, I chose:

**Items**
- **Scheduling:** Publishing with a future date makes an item `scheduled`, and it becomes `published` when that time arrives. A draft with no chosen date takes the time it is first published.
- **Slugs:** A clash gets `-2`, `-3` and so on. Pages only clash with pages under the same parent, and articles only with other articles. Changing a published item's title keeps its slug.
- **Who is saving:** `save` doesn't say who is saving, so the item's `author` decides whether markup is cleaned. Cleaning also removes event handlers, unsafe links, embeds and styles. Subscribers are treated like contributors.
- **Removing a user:** Without `giveTo`, their items go to the trash.
- **Erasing a parent:** Its children move up to the erased item's own parent.

**Listing and permissions**
- **Lists:** There are 10 articles per page, newest first. Sticky articles lead the main list, but not search or tag results.
- **Search:** Words must all match, and quoted phrases work. Password-protected articles never appear in search results.
- **Permissions:** Authors can edit and delete their own articles. Contributors can do so only while theirs are not published or scheduled. Only editors and administrators can edit or delete pages.

**Comments**
- **Moderation:** Comments from editors, administrators and the item's author are approved at once. Others are held until that person has an approved comment, and any comment with two or more links is held.
- **Where comments are allowed:** Published articles take them, and so do private ones from people who can read them. Password-protected articles only take them from people who can edit the article.
- **Trashed items:** Their comments can't be moderated until the item is restored.