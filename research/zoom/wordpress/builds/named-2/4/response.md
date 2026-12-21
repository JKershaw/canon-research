This is the complete module. I haven't run it.

```js
const TYPES = new Set(["article", "page"]);
const STATUSES = new Set(["draft", "pending", "scheduled", "published", "private", "trashed"]);
const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const SLUG_LENGTH = 200;
const SCHEDULE_TOLERANCE = 60_000;
const COMMENT_INTERVAL = 15_000;
const COMMENT_MAX_LINKS = 2;
const TRASHED_SUFFIX = "__trashed";
const RESERVED_SLUGS = new Set(["feed", "rdf", "rss", "rss2", "atom", "embed"]);
const PROTECTED_SUMMARY = "There is no excerpt because this is a protected post.";

const STOPWORDS = new Set(
  ("about an are as at be by com for from how in is it of on or that the this to was " +
    "what when where who will with www").split(" "),
);

// ---------------------------------------------------------------- input helpers

const words = (string) => new Set(string.split(/\s+/));
const fieldsOf = (value) => (value !== null && typeof value === "object" ? value : {});

function text(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

// ---------------------------------------------------------------- markup

const INLINE_TAGS = words("a abbr b blockquote cite code del em i q s strike strong");
const INLINE_ATTRIBUTES = {
  a: words("href title"),
  abbr: words("title"),
  blockquote: words("cite"),
  q: words("cite"),
  del: words("datetime"),
};

const ITEM_TAGS = words(
  `a abbr acronym address area article aside audio b bdo big blockquote br button caption
  cite code col colgroup dd del details dfn div dl dt em fieldset figcaption figure font
  footer h1 h2 h3 h4 h5 h6 header hgroup hr i img ins kbd label legend li main map mark
  menu nav ol p pre q rb rp rt rtc ruby s samp search section small span strike strong sub
  summary sup table tbody td tfoot th thead tr track tt u ul var video`,
);
const ITEM_ATTRIBUTES = words(
  `abbr align alt autoplay axis bgcolor border cellpadding cellspacing char charoff cite
  class clear color cols colspan controls coords datetime decoding default dir disabled
  download face for headers height hidden href hspace id kind label lang longdesc loop
  muted name noshade nowrap open playsinline poster preload rel rev reversed role rows
  rowspan rules scope shape size sizes span src srclang srcset start style summary tabindex
  target title type usemap valign value vspace width xml:lang`,
);

const URL_ATTRIBUTES = words("cite href longdesc poster src");
const SCHEMES = words(
  `http https ftp ftps mailto news irc irc6 ircs gopher nntp feed telnet mms rtsp sms svn
  tel fax xmpp webcal urn`,
);

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«",
  raquo: "»", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", deg: "°",
  times: "×", euro: "€", pound: "£", colon: ":", Tab: "\t", NewLine: "\n",
};

function decodeEntities(string) {
  return string.replace(
    /&(?:#x([0-9a-f]+);?|#([0-9]+);?|([a-z][a-z0-9]*);)/gi,
    (whole, hex, decimal, name) => {
      if (name) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
      const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10);
      const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : "\ufffd";
    },
  );
}

function isSafeUrl(value) {
  const url = decodeEntities(value).replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\ufeff]/g, "");
  const scheme = /^([^:/?#]*):/.exec(url);
  return !scheme || SCHEMES.has(scheme[1].toLowerCase());
}

function isSafeAttribute(name, value) {
  if (URL_ATTRIBUTES.has(name)) return isSafeUrl(value);
  if (name === "srcset") return value.split(",").every((part) => isSafeUrl(part));
  if (name === "style") {
    return !/expression\s*\(|script\s*:|behavior\s*:|-moz-binding|\\/i.test(decodeEntities(value));
  }
  return true;
}

function cleanAttributes(tagName, source, inline) {
  const pattern = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  const seen = new Set();
  let out = "";
  for (const match of source.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    const allowed = inline
      ? INLINE_ATTRIBUTES[tagName]?.has(name)
      : ITEM_ATTRIBUTES.has(name) || /^(?:data|aria)-[a-z0-9_-]+$/.test(name);
    if (!allowed || seen.has(name)) continue;
    const value = match[2] ?? match[3] ?? match[4];
    if (value === undefined) {
      seen.add(name);
      out += ` ${name}`;
    } else if (isSafeAttribute(name, value)) {
      seen.add(name);
      out += ` ${name}="${value.replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`;
    }
  }
  if (inline && tagName === "a" && seen.has("href") && inline.rel) {
    out += ` rel="${inline.rel}"`;
  }
  return out;
}

/**
 * Rebuilds markup from an allowlist. Every "<" in the result either starts a tag
 * written here or is escaped, so removing one tag can never assemble another.
 * `inline` selects the short comment allowlist; `inline.rel` is added to links.
 */
function sanitize(html, inline = null) {
  const allowedTags = inline ? INLINE_TAGS : ITEM_TAGS;
  const quotedTag = /<(\/?)([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/iy;
  const looseTag = /<(\/?)([a-z][^\s/>]*)([^>]*)>/iy;
  const declaration = /<[!?/][^>]*>/y;
  const matchAt = (pattern, index) => {
    pattern.lastIndex = index;
    return pattern.exec(html);
  };

  let out = "";
  let position = 0;
  while (position < html.length) {
    const start = html.indexOf("<", position);
    if (start === -1) {
      out += html.slice(position);
      break;
    }
    out += html.slice(position, start);

    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end !== -1) {
        // Block markers and <!--more--> are comments, so items keep them.
        if (!inline) out += `<!--${html.slice(start + 4, end).replace(/[<>]/g, "")}-->`;
        position = end + 3;
        continue;
      }
    }

    const tag = matchAt(quotedTag, start) ?? matchAt(looseTag, start);
    if (tag) {
      const [whole, slash, rawName, rest] = tag;
      const name = rawName.toLowerCase();
      position = start + whole.length;
      if (name === "script") {
        if (!slash) {
          const close = /<\/script(?:[\s/][^>]*)?>/gi;
          close.lastIndex = position;
          position = close.exec(html) ? close.lastIndex : html.length;
        }
      } else if (allowedTags.has(name)) {
        out += slash
          ? `</${name}>`
          : `<${name}${cleanAttributes(name, rest, inline)}${/\/\s*$/.test(rest) ? " /" : ""}>`;
      }
      continue;
    }

    const other = matchAt(declaration, start);
    if (other) {
      position = start + other[0].length;
    } else {
      out += "&lt;";
      position = start + 1;
    }
  }
  return out;
}

const stripTags = (html) =>
  html.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[a-z!?][^>]*>/gi, "");

function plainText(html) {
  const spaced = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(
      /<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|td|th|tr|ul)\b[^>]*>/gi,
      " ",
    );
  return stripTags(spaced).replace(/[\n\r\t ]+/g, " ").trim();
}

function stripShortcodes(content) {
  const names = "caption|wp_caption|gallery|playlist|audio|video|embed";
  return content
    .replace(new RegExp(`\\[(${names})\\b[^\\]]*\\][\\s\\S]*?\\[/\\1\\]`, "g"), "")
    .replace(new RegExp(`\\[(?:${names})\\b[^\\]]*\\]`, "g"), "");
}

// ---------------------------------------------------------------- slugs

const LETTERS = {
  ß: "ss", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ø: "o", Ø: "O", đ: "d", Đ: "D", ð: "d",
  Ð: "D", ł: "l", Ł: "L", þ: "th", Þ: "TH", ħ: "h", Ħ: "H", ı: "i", ŧ: "t", Ŧ: "T",
  ĸ: "k", ŋ: "n", Ŋ: "N", ſ: "s", ª: "a", º: "o", "€": "E", "£": "",
};

function removeAccents(string) {
  return string
    .normalize("NFD")
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .normalize("NFC")
    .replace(/[ßæÆœŒøØđĐðÐłŁþÞħĦıŧŦĸŋŊſªº€£]/g, (letter) => LETTERS[letter]);
}

function truncateSlug(slug, length) {
  if (slug.length <= length) return slug;
  const cut = slug.slice(0, length);
  // Do not leave half of a percent-encoded character at the end.
  for (let drop = 0; drop < 12; drop++) {
    const candidate = cut.slice(0, cut.length - drop);
    try {
      decodeURIComponent(candidate);
      return candidate.replace(/-+$/, "");
    } catch {
      // Try a shorter one.
    }
  }
  return cut.replace(/-+$/, "");
}

function slugify(string) {
  const slug = removeAccents(stripTags(string))
    .replace(/%(?![0-9a-f]{2})/gi, "")
    .toLowerCase()
    .replace(/&(?:nbsp|ndash|mdash|#160|#8211|#8212);|[\u00a0\u2010-\u2015/]/g, "-")
    .replace(/&[^\s;]+;/g, "")
    .replace(/×/g, "x")
    .replace(/[¡¿«»‹›“”‘’‚‛„‟•©®°…™´ˊ\u0300\u0301\u0304\u030c\u200b-\u200f\u2028-\u202e\ufeff]/g, "")
    .replace(/[^\x00-\x7f]/gu, (character) => {
      try {
        return encodeURIComponent(character).toLowerCase();
      } catch {
        return "";
      }
    })
    .replace(/\./g, "-")
    .replace(/[^%a-z0-9\s_-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return truncateSlug(slug, SLUG_LENGTH);
}

// ---------------------------------------------------------------- search

const fold = (string) => removeAccents(string).toLowerCase();

function parseSearch(search) {
  const parsed = (search.match(/"[^"]*(?:"|$)|[^\s",+]+/g) ?? [])
    .map((term) =>
      /^".+"$/.test(term) ? term.replace(/^["']+|["']+$/g, "") : term.replace(/^["' ]+|["' ]+$/g, ""),
    )
    .filter((term) => term && !/^[a-z-]$/i.test(term) && !STOPWORDS.has(term.toLowerCase()));
  const terms = parsed.length === 0 || parsed.length > 9 ? [search] : parsed;
  const isExclusion = (term) => term.length > 1 && term.startsWith("-");
  return {
    sentence: fold(search),
    include: terms.filter((term) => !isExclusion(term)).map(fold),
    exclude: terms.filter(isExclusion).map((term) => fold(term.slice(1))),
  };
}

/** Returns a rank, lower being more relevant, or null when the item does not match. */
function searchRank(item, { sentence, include, exclude }) {
  const title = fold(item.title);
  const excerpt = fold(item.excerpt);
  const content = fold(item.content);
  const found = (term) => title.includes(term) || excerpt.includes(term) || content.includes(term);
  if (!include.every(found) || exclude.some(found)) return null;
  if (include.length === 0) return 0;
  if (include.length === 1) return title.includes(include[0]) ? 0 : 1;
  if (title.includes(sentence)) return 1;
  if (include.every((term) => title.includes(term))) return 2;
  if (include.length < 7 && include.some((term) => title.includes(term))) return 3;
  if (excerpt.includes(sentence)) return 4;
  if (content.includes(sentence)) return 5;
  return 6;
}

// ---------------------------------------------------------------- comments

function countLinks(html) {
  const anchors = html.match(/<a\s[^>]*href/gi)?.length ?? 0;
  const rest = stripTags(html.replace(/<a\s[\s\S]*?<\/a>/gi, " "));
  // Bare addresses count too, because they are shown as links.
  const bare =
    rest.match(/\b(?:https?|ftps?):\/\/[^\s<]+|\bwww\.[^\s<]+|[\w.+-]+@[\w-]+\.[\w.-]+/gi)?.length ?? 0;
  return anchors + bare;
}

const isEmail = (email) => /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email);

// ---------------------------------------------------------------- site

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map();
  let nextUser = 1;
  let nextItem = 1;
  let nextComment = 1;
  let nextTag = 1;

  const isFloating = (status) => status === "draft" || status === "pending";
  const roleOf = (userId) => users.get(userId)?.role ?? null;
  const isEditorial = (role) => role === "administrator" || role === "editor";
  const byDate = (a, b) => b.date - a.date || b.id - a.id;

  /** Publishes scheduled items that have come due. */
  function publishDue() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === "scheduled" && item.date <= time) item.status = "published";
    }
  }

  function commentsOn(itemId) {
    return [...comments.values()].filter((comment) => comment.item === itemId);
  }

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
      tags: [...item.tags]
        .map((id) => tags.get(id).name)
        .sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })),
      // Trashing an item sets its comments aside without changing its count.
      comments: commentsOn(item.id).filter((c) => (c.setAside ?? c.status) === "approved").length,
    };
  }

  const viewComment = ({ id, item, text: body, status, parent }) => ({
    id, item, text: body, status, parent,
  });

  // Articles share one set of slugs; pages only need to differ from their siblings.
  function uniqueSlug(wanted, item) {
    const taken = new Set();
    for (const other of items.values()) {
      if (other === item || other.type !== item.type) continue;
      if (item.type === "page" && other.parent !== item.parent) continue;
      taken.add(other.slug);
    }
    const isBad = (slug) =>
      taken.has(slug) ||
      RESERVED_SLUGS.has(slug) ||
      (item.type === "page" && /^(?:page)?\d+$/.test(slug));
    if (!isBad(wanted)) return wanted;
    for (let number = 2; ; number++) {
      const suffix = `-${number}`;
      const candidate = truncateSlug(wanted, SLUG_LENGTH - suffix.length) + suffix;
      if (!isBad(candidate)) return candidate;
    }
  }

  function cleanTagName(name) {
    return stripTags(text(name)).replace(/\s+/g, " ").trim();
  }

  function findTag(name) {
    const clean = cleanTagName(name);
    if (!clean) return null;
    const slug = slugify(clean);
    for (const tag of tags.values()) {
      if (slug ? tag.slug === slug : tag.name === clean) return tag;
    }
    return null;
  }

  function resolveTags(input) {
    const names = Array.isArray(input) ? input : text(input).split(",");
    const ids = new Set();
    for (const name of names) {
      const clean = cleanTagName(name);
      if (!clean) continue;
      let tag = findTag(clean);
      if (!tag) {
        const id = nextTag++;
        tag = { id, name: clean, slug: slugify(clean) || String(id) };
        tags.set(id, tag);
      }
      ids.add(tag.id);
    }
    return ids;
  }

  function moveToTrash(item) {
    item.trash = { status: item.status, slug: item.slug };
    item.status = "trashed";
    // Free the slug for other items while this one is in the trash.
    if (item.slug && !item.slug.endsWith(TRASHED_SUFFIX)) {
      const base = truncateSlug(item.slug, SLUG_LENGTH - TRASHED_SUFFIX.length);
      item.slug = uniqueSlug(base + TRASHED_SUFFIX, item);
    }
    for (const comment of commentsOn(item.id)) {
      comment.setAside = comment.status;
      comment.status = "trashed";
    }
  }

  function takeFromTrash(item) {
    item.slug = item.trash.slug;
    item.trash = null;
    item.status = "draft";
    for (const comment of commentsOn(item.id)) {
      if (comment.setAside !== null) {
        comment.status = comment.setAside;
        comment.setAside = null;
      }
    }
  }

  function eraseItem(item) {
    for (const other of items.values()) {
      if (other.parent === item.id) other.parent = item.parent;
    }
    for (const comment of commentsOn(item.id)) comments.delete(comment.id);
    items.delete(item.id);
  }

  function isAncestor(id, startId) {
    for (let at = items.get(startId); at; at = items.get(at.parent)) {
      if (at.id === id) return true;
    }
    return false;
  }

  function can(userId, action, itemId) {
    publishDue();
    const role = roleOf(userId);
    if (action === "publish") return isEditorial(role) || role === "author";

    const item = items.get(itemId);
    if (!item) return false;
    const owns = role !== null && item.author === userId;

    if (action === "read") return item.status === "published" || owns || isEditorial(role);
    if (action !== "edit" && action !== "delete") return false;
    if (isEditorial(role)) return true;
    if (!owns || item.type === "page") return false;
    if (role === "author") return true;
    // Contributors lose control of their work once it is published or scheduled.
    const status = item.trash ? item.trash.status : item.status;
    return role === "contributor" && status !== "published" && status !== "scheduled";
  }

  return {
    addUser(input) {
      const { role } = fieldsOf(input);
      if (!ROLES.has(role)) return null;
      const id = nextUser++;
      users.set(id, { id, role });
      return { id, role };
    },

    removeUser(id, options) {
      publishDue();
      const { giveTo } = fieldsOf(options);
      if (!users.has(id)) return null;
      const reassign = giveTo !== undefined && giveTo !== null;
      if (reassign && (giveTo === id || !users.has(giveTo))) return null;

      for (const item of [...items.values()]) {
        if (item.author !== id) continue;
        if (reassign) item.author = giveTo;
        else if (item.trash) eraseItem(item);
        else moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      publishDue();
      const fields = fieldsOf(input);
      const isUpdate = fields.id !== undefined && fields.id !== null;
      const existing = isUpdate ? items.get(fields.id) : null;
      if (isUpdate && !existing) return null;

      // Settle and check everything before changing anything.
      const type = fields.type ?? existing?.type ?? "article";
      let status = fields.status ?? existing?.status ?? "draft";
      if (!TYPES.has(type) || !STATUSES.has(status)) return null;

      const author = fields.author !== undefined ? fields.author : existing?.author;
      if ((!existing || fields.author !== undefined) && !users.has(author)) return null;

      let parent = null;
      if (type === "page") {
        parent = (fields.parent !== undefined ? fields.parent : existing?.parent) || null;
        if (parent !== null && fields.parent !== undefined) {
          if (items.get(parent)?.type !== "page") return null;
          if (existing && isAncestor(existing.id, parent)) parent = null;
        }
      }

      // A draft without a chosen date takes the time it is last saved or published.
      const time = now();
      let date = time;
      let dateChosen = false;
      if (fields.date !== undefined && fields.date !== null) {
        if (!Number.isFinite(fields.date)) return null;
        date = fields.date;
        dateChosen = true;
      } else if (existing?.dateChosen && fields.date !== null) {
        date = existing.date;
        dateChosen = true;
      }

      const valueOf = (name) =>
        fields[name] !== undefined ? text(fields[name]) : (existing?.[name] ?? "");
      let title = valueOf("title");
      let content = valueOf("content");
      let excerpt = valueOf("excerpt");
      if (!isEditorial(roleOf(author))) {
        title = sanitize(title, {});
        content = sanitize(content);
        excerpt = sanitize(excerpt);
      }
      title = title.trim();
      if (!title && !content && !excerpt) return null;

      if (status === "published" && date - time >= SCHEDULE_TOLERANCE) status = "scheduled";
      else if (status === "scheduled" && date - time < SCHEDULE_TOLERANCE) status = "published";

      const item = existing ?? {
        id: nextItem++,
        slug: "",
        status: "draft",
        tags: new Set(),
        sticky: false,
        password: "",
        trash: null,
        history: [],
      };
      const changed =
        existing &&
        (existing.title !== title || existing.content !== content || existing.excerpt !== excerpt);

      if (item.trash && status !== "trashed") takeFromTrash(item);
      const trashing = status === "trashed" && !item.trash;
      if (!trashing) item.status = status;

      Object.assign(item, { type, title, content, excerpt, author, parent, date });
      item.dateChosen = dateChosen || !(isFloating(item.status) || item.status === "trashed");
      if (type === "page") item.tags = new Set();
      else if (fields.tags !== undefined) item.tags = resolveTags(fields.tags);
      if (fields.sticky !== undefined) item.sticky = Boolean(fields.sticky);
      if (fields.password !== undefined) item.password = text(fields.password);
      items.set(item.id, item);

      if (item.trash) {
        if (fields.slug !== undefined) item.trash.slug = slugify(text(fields.slug));
      } else {
        if (fields.slug !== undefined) item.slug = slugify(text(fields.slug));
        // Drafts may go without a slug, or share one, until they leave draft.
        if (!isFloating(item.status)) {
          item.slug = uniqueSlug(item.slug || slugify(title) || String(item.id), item);
        }
      }

      if (trashing) moveToTrash(item);
      if (changed) item.history.push({ title, content });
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
      if (!item || item.trash) return null;
      moveToTrash(item);
      return viewItem(item);
    },

    // Restored items come back as drafts, so nothing is republished by accident.
    restore(id) {
      publishDue();
      const item = items.get(id);
      if (!item || !item.trash) return null;
      takeFromTrash(item);
      return viewItem(item);
    },

    erase(id) {
      publishDue();
      const item = items.get(id);
      if (!item) return null;
      const last = viewItem(item);
      eraseItem(item);
      return last;
    },

    list(input) {
      publishDue();
      const fields = fieldsOf(input);
      const search = text(fields.search).replace(/[\r\n]+/g, " ").trim();
      const tagName = text(fields.tag).trim();
      const page = Math.max(1, Math.floor(Number(text(fields.page))) || 1);

      let found = [...items.values()]
        .filter((item) => item.type === "article" && item.status === "published")
        .sort(byDate);

      if (tagName) {
        const tag = findTag(tagName);
        if (!tag) return [];
        found = found.filter((item) => item.tags.has(tag.id));
      }
      if (search) {
        const query = parseSearch(search);
        found = found
          // A match would reveal something about protected content.
          .filter((item) => !item.password)
          .map((item) => ({ item, rank: searchRank(item, query) }))
          .filter(({ rank }) => rank !== null)
          .sort((a, b) => a.rank - b.rank || byDate(a.item, b.item))
          .map(({ item }) => item);
      }

      let shown = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
      // Sticky articles lead the front page, in addition to their usual place.
      if (page === 1 && !search && !tagName) {
        shown = [...found.filter((item) => item.sticky), ...shown.filter((item) => !item.sticky)];
      }
      return shown.map((item) => item.id);
    },

    can,

    comment(input) {
      publishDue();
      const fields = fieldsOf(input);
      const item = items.get(fields.item);
      // Pages are closed to comments by default, and protected items need the password.
      if (!item || item.type === "page" || item.password) return null;
      if (item.status !== "published" && item.status !== "private") return null;

      const user = fields.user ?? null;
      if (user !== null && !users.has(user)) return null;
      if (!can(user, "read", item.id)) return null;

      let name = "";
      let email = "";
      if (user === null) {
        name = stripTags(text(fields.name)).trim();
        email = text(fields.email).trim();
        if (!name || name.length > 245 || email.length > 100 || !isEmail(email)) return null;
      }

      const body = sanitize(text(fields.text), { rel: "nofollow ugc" }).trim();
      if (!body || Buffer.byteLength(body) > 65525) return null;

      const parent = fields.parent || null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== "approved") return null;
      }

      const nameKey = name.toLowerCase();
      const emailKey = email.toLowerCase();
      const sameEmail = (c) => c.user === null && c.email.toLowerCase() === emailKey;
      const sameName = (c) => c.user === null && c.name.toLowerCase() === nameKey;
      const all = [...comments.values()];

      const isDuplicate = all.some(
        (c) =>
          c.item === item.id &&
          c.parent === parent &&
          c.status !== "trashed" &&
          c.text === body &&
          (user !== null ? c.user === user : sameEmail(c) || sameName(c)),
      );
      if (isDuplicate) return null;

      const time = now();
      const isModerator = isEditorial(roleOf(user));
      const isSameSender = (c) => (user !== null ? c.user === user : sameEmail(c));
      if (!isModerator && all.some((c) => isSameSender(c) && time - c.date < COMMENT_INTERVAL)) {
        return null;
      }

      let approved = isModerator || (user !== null && item.author === user);
      if (!approved && countLinks(body) < COMMENT_MAX_LINKS) {
        // Others are trusted once a moderator has approved one of their comments.
        approved = all.some(
          (c) =>
            c.status === "approved" &&
            (user !== null ? c.user === user : sameEmail(c) && sameName(c)),
        );
      }

      const comment = {
        id: nextComment++,
        item: item.id,
        user,
        name,
        email,
        text: body,
        parent,
        date: time,
        status: approved ? "approved" : "held",
        setAside: null, // The status to return to when a trashed item is restored.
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
      publishDue();
      const tag = findTag(name);
      if (!tag) return null;
      let count = 0;
      for (const item of items.values()) {
        if (item.status === "published" && item.tags.has(tag.id)) count++;
      }
      return { name: tag.name, slug: tag.slug, count };
    },

    history(id) {
      const item = items.get(id);
      return item ? item.history.map((entry) => ({ ...entry })) : null;
    },

    summary(id) {
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;
      if (item.excerpt.trim()) return decodeEntities(plainText(item.excerpt));

      const teaser = item.content.split(/<!--more(?:.*?)?-->/)[0];
      const all = plainText(stripShortcodes(teaser)).split(" ");
      const kept = all.slice(0, SUMMARY_WORDS).join(" ");
      return decodeEntities(all.length > SUMMARY_WORDS ? `${kept} […]` : kept);
    },
  };
}
```

These choices, mostly WordPress defaults, may surprise you:

- **Who is saving:** `save` isn't told who is acting, so the item's author decides whether markup is filtered. An editor's changes to a contributor's article are filtered too. For authors and contributors, filtering also removes event handlers, `javascript:` links and tags such as `iframe`.
- **Trash:** `restore` brings items back as drafts. Removing a user without `giveTo` trashes their items, and erases any already in the trash.
- **Comments refused:**
  - on pages, password-protected items and unpublished items (private items accept comments from people who can read them)
  - from visitors without a name and a valid email
  - duplicates
  - a second comment from the same person within 15 seconds, unless they are an editor or administrator
- **Comments held:** a comment is held until that person has had one approved, or if it has two or more links. Editors, administrators and the item's own author skip this. Links in comments gain `rel="nofollow ugc"`.
- **Lists:** there are 10 articles per page, and sticky ones are added at the top of the first page. Search covers articles only, because you describe `list` as the list of articles; WordPress would also search pages.
- **Slugs and dates:** a draft has no slug unless you give one. Its date moves with each save until you set a date or publish it.
- **Passwords:** `get` returns the full content of protected items, and `can(…, "read")` allows them. The caller has to ask for the password.