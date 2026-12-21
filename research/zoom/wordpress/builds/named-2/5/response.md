This is the complete module. I haven't run it, because there are no execution tools in this session.

```js
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FLOOD_WINDOW = 15_000;
const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const SLUG_LENGTH = 200;
const MAX_LINKS = 2;
const TRASH_SUFFIX = "__trashed";

const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const TYPES = new Set(["article", "page"]);
const ITEM_STATUSES = new Set(["draft", "pending", "scheduled", "published", "private", "trashed"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);

const isStaff = (role) => role === "administrator" || role === "editor";
const isUnfinished = (status) => status === "draft" || status === "pending";
const isPublic = (status) => status === "published" || status === "scheduled";
const asObject = (value) => (value !== null && typeof value === "object" ? value : {});

/* ------------------------------------------------------------------ */
/* Text helpers                                                        */
/* ------------------------------------------------------------------ */

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©", reg: "®",
  trade: "™", bull: "•", middot: "·", deg: "°", times: "×", euro: "€",
  pound: "£", yen: "¥", cent: "¢", sect: "§", colon: ":", tab: "\t",
  newline: "\n", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç",
  uuml: "ü", ouml: "ö", auml: "ä", szlig: "ß", ntilde: "ñ",
};

function decodeEntities(text) {
  return text.replace(
    /&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z]+);)/gi,
    (whole, hex, decimal, name) => {
      if (name) return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : "\ufffd";
    },
  );
}

const TAG = /<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi;
const BLOCK_TAG =
  /<\/?(?:address|article|aside|blockquote|br|caption|dd|details|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi;

/** Removes markup, leaving entities as they are. */
function stripMarkup(html) {
  return html
    .replace(/<(script|style)(?=[\s/>])[\s\S]*?(?:<\/\1(?=[\s/>])[^>]*>|$)/gi, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(BLOCK_TAG, " ")
    .replace(TAG, "");
}

const splitWords = (text) => text.split(/[\n\r\t ]+/).filter(Boolean);
const plainText = (html) => decodeEntities(splitWords(stripMarkup(html)).join(" ")).trim();

/** Case- and accent-insensitive form used for matching. */
const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const LETTERS = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", ł: "l", þ: "th", ı: "i", "×": "x",
};

/** Shortens a slug without cutting a percent-encoded character in half. */
function cutSlug(slug, length) {
  if (slug.length <= length) return slug;
  const cut = slug.slice(0, length);
  for (let drop = 0; drop < 12 && drop < cut.length; drop++) {
    const candidate = cut.slice(0, cut.length - drop);
    try {
      decodeURIComponent(candidate);
      return candidate.replace(/-+$/, "");
    } catch {
      // Ends inside an encoded character: drop one more.
    }
  }
  return cut;
}

function slugify(text) {
  const slug = text
    .replace(TAG, "")
    .normalize("NFD")
    .replace(/([A-Za-z])[\u0300-\u036f]+/g, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[ßæœøđðłþı×]/g, (letter) => LETTERS[letter])
    .replace(/&[^;\s]+;/g, "")
    .replace(/[\u2013\u2014\u00a0/.]/g, "-")
    .replace(/[¡¿‹›«»„“”‘’‚‛‟…•©®°™´\u200b-\u200f\u2060\ufeff]/g, "")
    .replace(/[\ud800-\udfff]/gu, "")
    .replace(/%(?![0-9a-f]{2})/g, "")
    .replace(/[\x00-\x7f]/g, (char) => (/[%a-z0-9\s_-]/.test(char) ? char : ""))
    .replace(/\s+/g, "-")
    .replace(/[^\x00-\x7f]+/g, (run) => encodeURIComponent(run).toLowerCase())
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cutSlug(slug, SLUG_LENGTH);
}

function isEmail(text) {
  return (
    text.length >= 6 &&
    text.length <= 100 &&
    /^[\w!#$%&'*+/=?^`{|}~.-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/i.test(text) &&
    !text.includes("..")
  );
}

/* ------------------------------------------------------------------ */
/* Markup filter                                                       */
/* ------------------------------------------------------------------ */

const words = (text) => new Set(text.trim().split(/\s+/));

const POST_TAGS = words(`
  a abbr acronym address area article aside audio b bdi bdo big blockquote br
  button caption cite code col colgroup dd del details dfn div dl dt em
  fieldset figcaption figure font footer h1 h2 h3 h4 h5 h6 header hgroup hr i
  img ins kbd label legend li main map mark menu nav ol p picture pre q rb rp
  rt rtc ruby s samp section small source span strike strong sub summary sup
  table tbody td tfoot th thead time tr track tt u ul var video wbr
`);

const POST_ATTRIBUTES = words(`
  abbr align alt autoplay axis background bgcolor border cellpadding
  cellspacing char charoff cite class clear color cols colspan controls coords
  datetime default dir disabled download face for frame headers height hidden
  href hreflang hspace id kind label lang loading longdesc loop media muted
  name noshade nowrap open playsinline poster preload rel reversed rev role
  rows rowspan rules scope shape size sizes span src srclang srcset start style
  summary tabindex target title type usemap valign value vspace width xml:lang
`);

const COMMENT_TAGS = words(
  "a abbr b blockquote cite code del em i q s strike strong",
);

const COMMENT_ATTRIBUTES = {
  a: words("href title"),
  abbr: words("title"),
  blockquote: words("cite"),
  del: words("datetime"),
  q: words("cite"),
};

const URL_ATTRIBUTES = words("background cite href longdesc poster src");
const SCHEMES = words(`
  http https ftp ftps mailto news irc irc6 ircs gopher nntp feed telnet mms
  rtsp sms svn tel fax xmpp webcal urn
`);

function isSafeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\ufeff]/g, "");
  const head = url.split(/[/?#\\]/, 1)[0];
  const colon = head.indexOf(":");
  return colon < 0 || SCHEMES.has(head.slice(0, colon).toLowerCase());
}

function isSafeAttribute(name, value) {
  if (URL_ATTRIBUTES.has(name)) return isSafeUrl(value);
  if (name === "srcset") return value.split(",").every((part) => isSafeUrl(part.trim()));
  if (name === "style") {
    return !/expression|javascript|behaviou?r|-moz-binding|@import|\\|\/\*|data:/i.test(
      decodeEntities(value),
    );
  }
  return true;
}

const POST_POLICY = {
  tags: POST_TAGS,
  allows: (tag, name) => POST_ATTRIBUTES.has(name) || /^(?:data|aria)-[a-z0-9_-]+$/.test(name),
  keepComments: true,
  linkRel: "",
};

const COMMENT_POLICY = {
  tags: COMMENT_TAGS,
  allows: (tag, name) => COMMENT_ATTRIBUTES[tag]?.has(name) ?? false,
  keepComments: false,
  linkRel: ' rel="nofollow ugc"',
};

/** Reads the tag starting at `start`, or returns null if it is malformed. */
function readTag(html, start) {
  const opening = /<(\/?)([a-z][^\s/>]*)/iy;
  opening.lastIndex = start;
  const head = opening.exec(html);
  if (!head) return null;

  const attribute =
    /[\s/]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"'][^\s>]*)|(?=>)))?/y;
  const closing = /\s*(\/?)[\s/]*>/y;
  const attributes = [];
  let position = opening.lastIndex;

  for (;;) {
    closing.lastIndex = position;
    const end = closing.exec(html);
    if (end) {
      return {
        name: head[2].toLowerCase(),
        isClosing: head[1] === "/",
        selfClosing: end[1] === "/",
        attributes,
        end: closing.lastIndex,
      };
    }
    attribute.lastIndex = position;
    const found = attribute.exec(html);
    if (!found) return null;
    attributes.push({
      name: found[1].toLowerCase(),
      value: found[2] ?? found[3] ?? found[4] ?? "",
      source: found[0].replace(/^[\s/]+/, ""),
    });
    position = attribute.lastIndex;
  }
}

/**
 * Every "<" in the result is either escaped or begins a complete, permitted
 * tag, so removing one piece can never assemble a new tag from its neighbours.
 */
function filterMarkup(html, policy) {
  let output = "";
  let position = 0;

  while (position < html.length) {
    const start = html.indexOf("<", position);
    if (start < 0) return output + html.slice(position);
    output += html.slice(position, start);

    const script = /<script(?=[\s/>])[\s\S]*?(?:<\/script(?=[\s/>])[^>]*>|$)/iy;
    script.lastIndex = start;
    if (script.test(html)) {
      position = script.lastIndex;
      continue;
    }

    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end >= 0) {
        if (policy.keepComments) {
          output += `<!--${html.slice(start + 4, end).replace(/[<>]/g, "")}-->`;
        }
        position = end + 3;
        continue;
      }
    }

    const tag = readTag(html, start);
    if (!tag) {
      output += "&lt;";
      position = start + 1;
      continue;
    }
    position = tag.end;
    if (!policy.tags.has(tag.name)) continue;
    if (tag.isClosing) {
      output += `</${tag.name}>`;
      continue;
    }

    const kept = tag.attributes.filter(
      ({ name, value }) => policy.allows(tag.name, name) && isSafeAttribute(name, value),
    );
    const rel =
      tag.name === "a" && kept.some(({ name }) => name === "href") ? policy.linkRel : "";
    const isUntouched =
      !rel &&
      kept.length === tag.attributes.length &&
      !/[<>]/.test(html.slice(start + 1, tag.end - 1));
    if (isUntouched) {
      output += html.slice(start, tag.end);
      continue;
    }
    const attributes = kept
      .map(({ source }) => ` ${source.replace(/</g, "&lt;").replace(/>/g, "&gt;")}`)
      .join("");
    output += `<${tag.name}${attributes}${rel}${tag.selfClosing ? " /" : ""}>`;
  }
  return output;
}

/** Counts links as they would appear once bare addresses become clickable. */
function countLinks(html) {
  const anchors = html.match(/<a [^>]*href/gi)?.length ?? 0;
  const rest = html.replace(/<a [^>]*>[\s\S]*?(?:<\/a>|$)/gi, " ").replace(TAG, " ");
  const bare = rest.match(/(?:https?|ftp):\/\/[^\s]+|\bwww\.[^\s]+|[^\s@]+@[^\s@]+\.[a-z]+/gi);
  return anchors + (bare?.length ?? 0);
}

/* ------------------------------------------------------------------ */
/* Search                                                              */
/* ------------------------------------------------------------------ */

const STOP_WORDS = words(`
  about an are as at be by com for from how in is it of on or that the this to
  was what when where who will with www
`);

function parseSearch(search) {
  const sentence = search.replace(/[\r\n]+/g, " ").trim();
  const found = sentence.match(/"[^"]*(?:"|$)|[^\t ",+]+/g) ?? [];
  const terms = found
    .map((term) => (term.startsWith('"') ? term.replace(/"/g, "") : term).trim())
    .filter((term) => term && !/^[a-z-]$/i.test(term) && !STOP_WORDS.has(term.toLowerCase()));
  const chosen = terms.length === 0 || terms.length > 9 ? [sentence] : terms;

  const include = [];
  const exclude = [];
  for (const term of chosen) {
    if (term.length > 1 && term.startsWith("-")) exclude.push(fold(term.slice(1)));
    else include.push(fold(term));
  }
  return { sentence: fold(sentence), include, exclude };
}

/** Returns a rank, where lower is more relevant, or null for no match. */
function rankMatch(item, { sentence, include, exclude }) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const contains = (term) =>
    title.includes(term) || excerpt.includes(term) || content.includes(term);

  if (!include.every(contains) || exclude.some(contains)) return null;
  if (include.length === 0) return 0;
  if (include.length === 1) return title.includes(include[0]) ? 0 : 1;
  if (title.includes(sentence)) return 1;
  if (include.every((term) => title.includes(term))) return 2;
  if (include.length < 7 && include.some((term) => title.includes(term))) return 3;
  if (excerpt.includes(sentence)) return 4;
  if (content.includes(sentence)) return 5;
  return 6;
}

/* ------------------------------------------------------------------ */
/* Site                                                                */
/* ------------------------------------------------------------------ */

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const terms = new Map();
  let lastUser = 0;
  let lastItem = 0;
  let lastComment = 0;
  let lastTerm = 0;

  /** Publishes scheduled items whose time has come, and returns the time. */
  function tick() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === "scheduled" && item.date <= time) item.status = "published";
    }
    return time;
  }

  const roleOf = (id) => users.get(id)?.role;
  const commentsOn = (id) => [...comments.values()].filter((comment) => comment.item === id);
  const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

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
      tags: item.tags.map((key) => terms.get(key).name),
      comments: commentsOn(item.id).filter(
        (comment) => (comment.statusBeforeTrash ?? comment.status) === "approved",
      ).length,
    };
  }

  const viewComment = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  /* Slugs and tags */

  function uniqueSlug(slug, item) {
    if (!slug || isUnfinished(item.status)) return slug;
    const isTaken = (candidate) => {
      if (/^(?:feed|rdf|rss|rss2|atom|embed)$/.test(candidate)) return true;
      if (item.type === "page" && /^(?:page)?\d+$/.test(candidate)) return true;
      for (const other of items.values()) {
        if (
          other.id !== item.id &&
          other.slug === candidate &&
          other.type === item.type &&
          (item.type !== "page" || other.parent === item.parent)
        ) {
          return true;
        }
      }
      return false;
    };
    let candidate = slug;
    for (let number = 2; isTaken(candidate); number++) {
      const suffix = `-${number}`;
      candidate = cutSlug(slug, SLUG_LENGTH - suffix.length) + suffix;
    }
    return candidate;
  }

  const termKey = (name) => slugify(name) || `name:${name.toLowerCase()}`;

  function ensureTerm(name) {
    const key = termKey(name);
    if (!terms.has(key)) {
      const id = ++lastTerm;
      terms.set(key, { name, slug: slugify(name) || String(id) });
    }
    return key;
  }

  /* Trash */

  function moveToTrash(item) {
    item.statusBeforeTrash = item.status;
    item.slugBeforeTrash = item.slug;
    item.status = "trashed";
    item.sticky = false;
    if (item.slug) {
      const base = cutSlug(item.slug, SLUG_LENGTH - TRASH_SUFFIX.length);
      item.slug = uniqueSlug(base + TRASH_SUFFIX, item);
    }
    for (const comment of commentsOn(item.id)) {
      comment.statusBeforeTrash = comment.status;
      comment.status = "trashed";
    }
  }

  function leaveTrash(item) {
    item.slug = item.slugBeforeTrash;
    item.statusBeforeTrash = null;
    item.slugBeforeTrash = "";
    for (const comment of commentsOn(item.id)) {
      if (comment.statusBeforeTrash) comment.status = comment.statusBeforeTrash;
      comment.statusBeforeTrash = null;
    }
  }

  function eraseItem(item) {
    items.delete(item.id);
    for (const comment of commentsOn(item.id)) comments.delete(comment.id);
    for (const child of items.values()) {
      if (child.parent === item.id) {
        child.parent = item.parent;
        child.slug = uniqueSlug(child.slug, child);
      }
    }
  }

  /** Whether giving `item` this parent would make it its own ancestor. */
  function makesLoop(id, parent) {
    const seen = new Set();
    for (let current = parent; current !== null && !seen.has(current); ) {
      if (current === id) return true;
      seen.add(current);
      current = items.get(current)?.parent ?? null;
    }
    return false;
  }

  /* Users */

  function addUser(input) {
    const { role = "subscriber" } = asObject(input);
    if (!ROLES.has(role)) return null;
    const user = { id: ++lastUser, role };
    users.set(user.id, user);
    return { ...user };
  }

  function removeUser(id, options) {
    tick();
    if (!users.has(id)) return null;
    const giveTo = asObject(options).giveTo ?? null;
    if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;

    for (const item of [...items.values()]) {
      if (item.author !== id) continue;
      if (giveTo !== null) item.author = giveTo;
      else if (item.status === "trashed") eraseItem(item);
      else moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  /* Items */

  function save(input) {
    const time = tick();
    const fields = asObject(input);
    const isUpdate = fields.id !== undefined && fields.id !== null;
    const existing = isUpdate ? items.get(fields.id) : null;
    if (isUpdate && !existing) return null;

    const next = existing
      ? { ...existing }
      : {
          id: lastItem + 1,
          type: "article",
          title: "",
          content: "",
          excerpt: "",
          slug: "",
          status: "draft",
          date: time,
          hasDate: false,
          author: null,
          parent: null,
          tags: [],
          sticky: false,
          password: "",
          history: [],
          statusBeforeTrash: null,
          slugBeforeTrash: "",
        };

    // Validate everything before changing anything.
    const text = {};
    for (const name of ["title", "content", "excerpt", "slug", "password"]) {
      const value = fields[name];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string" && typeof value !== "number") return null;
      text[name] = String(value);
    }
    if (fields.password === null) text.password = "";

    const type = fields.type ?? next.type;
    const requested = fields.status ?? next.status;
    const author = fields.author ?? next.author;
    if (!TYPES.has(type) || !ITEM_STATUSES.has(requested)) return null;
    if (!users.has(author) && !(existing && author === existing.author)) return null;
    if (fields.date !== undefined && fields.date !== null && !Number.isFinite(fields.date)) {
      return null;
    }
    const hasTags = fields.tags !== undefined && fields.tags !== null;
    if (hasTags && !Array.isArray(fields.tags)) return null;
    if (fields.parent !== undefined && fields.parent !== null && !items.has(fields.parent)) {
      return null;
    }

    next.type = type;
    next.author = author;
    next.title = text.title ?? next.title;
    next.content = text.content ?? next.content;
    next.excerpt = text.excerpt ?? next.excerpt;
    next.password = text.password ?? next.password;

    const role = roleOf(author);
    if (!isStaff(role)) {
      for (const name of ["title", "content", "excerpt"]) {
        next[name] = filterMarkup(next[name], POST_POLICY);
      }
    }
    next.title = next.title.trim();
    if (!next.title && !next.content.trim() && !next.excerpt.trim()) return null;

    if (fields.parent !== undefined) {
      next.parent = makesLoop(next.id, fields.parent) ? null : fields.parent;
    }

    const wasTrashed = existing?.status === "trashed";
    const staysTrashed = wasTrashed && requested === "trashed";
    const goesToTrash = !wasTrashed && requested === "trashed";
    next.status = goesToTrash ? next.status : requested;

    // The date of an unfinished item floats until it is set or published.
    if (fields.date === null) {
      next.date = time;
      next.hasDate = false;
    } else if (fields.date !== undefined) {
      next.date = fields.date;
      next.hasDate = true;
    } else if (!next.hasDate && !staysTrashed) {
      next.date = time;
    }
    if (isPublic(next.status)) {
      next.status = next.date - time >= MINUTE ? "scheduled" : "published";
    }
    if (!isUnfinished(next.status) && !staysTrashed) next.hasDate = true;

    if (fields.sticky !== undefined && fields.sticky !== null) next.sticky = Boolean(fields.sticky);
    if (next.status === "private") next.password = "";
    if (next.status === "private" || next.status === "trashed" || next.password) {
      next.sticky = false;
    }

    // Everything is acceptable: commit.
    if (!existing) lastItem = next.id;
    if (wasTrashed && !staysTrashed) leaveTrash(next);

    if (type === "page") {
      next.tags = [];
    } else if (hasTags) {
      const names = fields.tags
        .filter((name) => typeof name === "string" || typeof name === "number")
        .map((name) => plainText(String(name)))
        .filter(Boolean);
      next.tags = [...new Set(names.map(ensureTerm))];
    }

    if (staysTrashed) {
      if (text.slug !== undefined) next.slugBeforeTrash = slugify(text.slug);
    } else {
      if (text.slug !== undefined) next.slug = slugify(text.slug);
      if (next.status === "pending" && !isStaff(role) && role !== "author") next.slug = "";
      if (!next.slug && !isUnfinished(next.status)) {
        next.slug = slugify(next.title) || String(next.id);
      }
    }
    next.slug = uniqueSlug(next.slug, next);

    if (
      existing &&
      (next.title !== existing.title ||
        next.content !== existing.content ||
        next.excerpt !== existing.excerpt)
    ) {
      next.history = [...existing.history, { title: next.title, content: next.content }];
    }

    items.set(next.id, next);
    if (goesToTrash) moveToTrash(next);
    return viewItem(next);
  }

  function get(id) {
    tick();
    const item = items.get(id);
    return item ? viewItem(item) : null;
  }

  function trash(id) {
    tick();
    const item = items.get(id);
    if (!item || item.status === "trashed") return null;
    moveToTrash(item);
    return viewItem(item);
  }

  function restore(id) {
    tick();
    const item = items.get(id);
    if (!item || item.status !== "trashed") return null;
    leaveTrash(item);
    item.status = "draft";
    return viewItem(item);
  }

  function erase(id) {
    tick();
    const item = items.get(id);
    if (!item) return null;
    const view = viewItem(item);
    eraseItem(item);
    return view;
  }

  function list(options) {
    tick();
    const { search, tag: tagName, page } = asObject(options);
    const query = typeof search === "string" || typeof search === "number" ? String(search).trim() : "";
    const hasTag = tagName !== undefined && tagName !== null && tagName !== "";
    const pageNumber = Math.max(1, Math.abs(Math.trunc(typeof page === "symbol" ? 1 : Number(page ?? 1))) || 1);

    let found = [...items.values()]
      .filter((item) => item.type === "article" && item.status === "published")
      .sort(newestFirst);

    if (hasTag) {
      const key = typeof tagName === "symbol" ? "" : termKey(plainText(String(tagName)));
      found = found.filter((item) => item.tags.includes(key));
    }
    if (query) {
      const parsed = parseSearch(query);
      found = found
        .filter((item) => !item.password)
        .map((item) => ({ item, rank: rankMatch(item, parsed) }))
        .filter(({ rank }) => rank !== null)
        .sort((a, b) => a.rank - b.rank || newestFirst(a.item, b.item))
        .map(({ item }) => item);
    }

    const start = (pageNumber - 1) * PAGE_SIZE;
    let shown = found.slice(start, start + PAGE_SIZE);
    // Sticky articles lead the front page, in addition to its usual ten.
    if (!query && !hasTag && pageNumber === 1) {
      shown = [...found.filter((item) => item.sticky), ...shown.filter((item) => !item.sticky)];
    }
    return shown.map((item) => item.id);
  }

  /* Permissions */

  function canChange(userId, role, item) {
    if (isStaff(role)) return true;
    if (item.type === "page" || item.author !== userId) return false;
    if (role === "author") return true;
    if (role !== "contributor") return false;
    const status = item.status === "trashed" ? item.statusBeforeTrash : item.status;
    return !isPublic(status);
  }

  function can(userId, action, itemId) {
    tick();
    const item = items.get(itemId);
    if (!item) return false;
    const role = roleOf(userId);

    switch (action) {
      case "read":
        if (item.status === "published") return true;
        if (!role) return false;
        return item.author === userId || isStaff(role);
      case "edit":
      case "delete":
        return role ? canChange(userId, role, item) : false;
      case "publish":
        return isStaff(role) || role === "author";
      default:
        return false;
    }
  }

  /* Comments */

  function comment(input) {
    const time = tick();
    const fields = asObject(input);
    const item = items.get(fields.item);
    if (!item || item.type === "page" || item.password) return null;
    if (item.status !== "published" && item.status !== "private") return null;

    const userId = fields.user ?? null;
    const role = roleOf(userId);
    if (userId !== null && !role) return null;
    if (item.status === "private" && !can(userId, "read", item.id)) return null;

    let name = "";
    let email = "";
    if (userId === null) {
      if (typeof fields.name !== "string" || typeof fields.email !== "string") return null;
      name = plainText(fields.name);
      email = fields.email.trim().toLowerCase();
      if (!name || name.length > 245 || !isEmail(email)) return null;
    }

    if (typeof fields.text !== "string" && typeof fields.text !== "number") return null;
    const text = filterMarkup(String(fields.text), COMMENT_POLICY).trim();
    if (!text || Buffer.byteLength(text) > 65525) return null;

    const parentId = fields.parent ?? null;
    if (parentId !== null) {
      const parent = comments.get(parentId);
      if (!parent || parent.item !== item.id || parent.status !== "approved") return null;
    }

    const sameName = (other) => other.name.toLowerCase() === name.toLowerCase();
    const everyone = [...comments.values()];

    const isDuplicate = everyone.some(
      (other) =>
        other.item === item.id &&
        other.parent === parentId &&
        other.status !== "trashed" &&
        other.text === text &&
        other.user === userId &&
        (userId !== null || sameName(other) || other.email === email),
    );
    if (isDuplicate) return null;

    if (!isStaff(role)) {
      const isFlood = everyone.some(
        (other) =>
          other.user === userId &&
          other.email === email &&
          time - other.time < FLOOD_WINDOW &&
          time - other.time > -HOUR,
      );
      if (isFlood) return null;
    }

    const isTrusted = userId !== null && (userId === item.author || isStaff(role));
    const wasApprovedBefore = everyone.some(
      (other) =>
        other.status === "approved" &&
        other.user === userId &&
        (userId !== null || (sameName(other) && other.email === email)),
    );
    const isApproved = isTrusted || (wasApprovedBefore && countLinks(text) < MAX_LINKS);

    const created = {
      id: ++lastComment,
      item: item.id,
      user: userId,
      name,
      email,
      text,
      parent: parentId,
      status: isApproved ? "approved" : "held",
      statusBeforeTrash: null,
      time,
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  function moderate(id, status) {
    tick();
    const found = comments.get(id);
    if (!found || !COMMENT_STATUSES.has(status)) return null;
    found.status = status;
    // A decision made while the item is in the trash outlives its restoration.
    found.statusBeforeTrash = null;
    return viewComment(found);
  }

  function getComment(id) {
    tick();
    const found = comments.get(id);
    return found ? viewComment(found) : null;
  }

  /* Tags, history and summaries */

  function tag(name) {
    tick();
    if (typeof name !== "string" && typeof name !== "number") return null;
    const key = termKey(plainText(String(name)));
    const term = terms.get(key);
    if (!term) return null;
    const count = [...items.values()].filter(
      (item) => item.status === "published" && item.tags.includes(key),
    ).length;
    return { name: term.name, slug: term.slug, count };
  }

  function history(id) {
    tick();
    const item = items.get(id);
    return item ? item.history.map((entry) => ({ ...entry })) : null;
  }

  function summary(id) {
    tick();
    const item = items.get(id);
    if (!item) return null;
    if (item.password) return "There is no excerpt because this is a protected post.";
    if (item.excerpt.trim()) return plainText(item.excerpt);

    const teaser = item.content
      .split(/<!--nextpage-->/, 1)[0]
      .split(/<!--more[\s\S]*?-->/, 1)[0]
      .replace(
        /\[(caption|wp_caption|gallery|playlist|audio|video|embed)(?=[\s\]/])[^\]]*\](?:(?:(?!\[\1[\s\]])[\s\S])*?\[\/\1\])?/g,
        "",
      );
    const all = splitWords(stripMarkup(teaser));
    const shown = decodeEntities(all.slice(0, SUMMARY_WORDS).join(" ")).trim();
    return all.length > SUMMARY_WORDS ? `${shown} […]` : shown;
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

Some behaviour, mostly inherited from WordPress defaults, may surprise you:

**Items**
- **Who is saving:** `save` has no separate "saver", so the item's `author` decides whether markup is filtered. For authors and contributors I also remove event handlers, `javascript:` links and tags WordPress would not allow them.
- **Publishing pages:** your rule says `publish` depends only on the role, so authors get `true` even for pages. WordPress itself would say no.
- **Scheduling:** publishing with a date at least a minute ahead schedules the item, and it becomes published when that time arrives.
- **Restoring:** an item comes back from the trash as a draft with its old slug.
- **Removing a user:** without `giveTo`, their items go to the trash, and any already there are erased.
- **Pages:** they take no comments or tags.

**Comments**
- **Visitors:** they must give a name and a valid email.
- **Approval:** a first comment is held until approved. After that, comments from the same person are approved automatically unless they contain two or more links. Editors, administrators and the item's own author skip this.
- **Refusals:** exact duplicates are refused, and so is a second comment from the same person within 15 seconds. Editors and administrators are exempt from the 15-second limit.
- **Links:** they gain `rel="nofollow ugc"`.

**Lists**
- **Paging:** each page holds ten articles. Sticky articles lead the first page and can take it past ten.
- **Search:** it covers articles only, because you described a list of articles, and it leaves out password-protected ones.