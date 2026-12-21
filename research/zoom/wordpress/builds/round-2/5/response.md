This is the complete module. I haven't run it or tested it.

```js
const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const TYPES = new Set(["article", "page"]);
const ITEM_STATUSES = new Set(["draft", "pending", "scheduled", "published", "private", "trashed"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);
const RESERVED_SLUGS = new Set(["feed", "rss", "rss2", "rdf", "atom", "embed"]);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const COMMENT_INTERVAL = 15_000;
const MAX_SLUG = 200;
const LINKS_THAT_HOLD = 2;
const TRASH_SUFFIX = "__trashed";
const PROTECTED_SUMMARY = "There is no excerpt because this is a protected post.";

// ---------------------------------------------------------------- text

const text = (value) =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

const ENTITIES = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  colon: ":", tab: "\t", newline: "\n", hellip: "…", mdash: "—", ndash: "–",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", copy: "©",
}));

function decodeEntities(value) {
  return value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES.get(name.toLowerCase()) ?? whole;
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

const LETTERS = { ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", ł: "l", þ: "th", ı: "i" };

// Lower case, without accents.
const fold = (value) =>
  value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");

function slugify(value) {
  const slug = fold(plainText(value))
    .replace(/[ßæœøđðłþı]/g, (letter) => LETTERS[letter])
    .replace(/[\s./\u2013\u2014]+/g, "-")
    .replace(/[^\p{L}\p{N}\p{M}_-]/gu, "")
    .replace(/-+/g, "-")
    .slice(0, MAX_SLUG)
    .replace(/^-|-$/g, "");
  return /[\p{L}\p{N}]/u.test(slug) ? slug : "";
}

function validEmail(email) {
  return email.length <= 254 &&
    /^[\w.!#$%&'*+/=?^`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i
      .test(email);
}

// ---------------------------------------------------------------- markup

// Reads the tag starting at `open` the way a browser would.
// Returns null if the tag is never finished.
function readTag(html, open) {
  const head = /<(\/?)([^\t\n\f\r />]+)/y;
  head.lastIndex = open;
  const [, slash, name] = head.exec(html);
  const attribute =
    /[\t\n\f\r /]*([^\t\n\f\r />][^\t\n\f\r />=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|(["'])|([^\t\n\f\r >"'][^\t\n\f\r >]*)|(?=>)))?/y;
  const attrs = [];
  let at = head.lastIndex;
  for (;;) {
    attribute.lastIndex = at;
    const match = attribute.exec(html);
    if (!match) break;
    if (match[4]) return null; // a quote that never closes
    attrs.push({ name: match[1].toLowerCase(), value: match[2] ?? match[3] ?? match[5] ?? null });
    at = attribute.lastIndex;
  }
  const tail = /[\t\n\f\r /]*>/y;
  tail.lastIndex = at;
  if (!tail.test(html)) return null;
  return {
    kind: "tag",
    name: name.toLowerCase(),
    closing: slash === "/",
    attrs,
    raw: html.slice(open, tail.lastIndex),
    end: tail.lastIndex,
  };
}

// Splits markup into text, comments and tags. Scripts never come out of here.
// A "<" that could join up with later text to form a tag comes out escaped.
function* tokenize(html) {
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0) {
      yield { kind: "text", raw: html.slice(at) };
      return;
    }
    if (open > at) yield { kind: "text", raw: html.slice(at, open) };

    const next = html[open + 1] ?? "";
    if (html.startsWith("<!--", open)) {
      const comment = /<!--(?:-?>|[\s\S]*?--!?>)/y;
      comment.lastIndex = open;
      const match = comment.exec(html);
      if (match) {
        yield { kind: "comment", raw: match[0] };
        at = comment.lastIndex;
        continue;
      }
    } else if (/^<\/?[a-z]/i.test(html.slice(open, open + 3))) {
      const tag = readTag(html, open);
      if (tag) {
        at = tag.end;
        if (tag.name !== "script") {
          yield tag;
        } else if (!tag.closing) {
          const close = /<\/script(?=[\t\n\f\r />])[^>]*>/gi;
          close.lastIndex = at;
          at = close.exec(html) ? close.lastIndex : html.length;
        }
        continue;
      }
      if (/^<script(?![a-z0-9-])/i.test(html.slice(open, open + 8))) return;
    } else if (next === "!" || next === "?" || next === "/") {
      const end = html.indexOf(">", open);
      if (end >= 0) {
        at = end + 1;
        continue;
      }
    } else if (next !== "<" && next !== "") {
      yield { kind: "text", raw: "<" };
      at = open + 1;
      continue;
    }
    yield { kind: "text", raw: "&lt;" };
    at = open + 1;
  }
}

function writeTag(tag, attrs) {
  if (tag.closing) return `</${tag.name}>`;
  const written = attrs.map(({ name, value }) =>
    value === null
      ? ` ${name}`
      : ` ${name}="${value.replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}"`);
  return `<${tag.name}${written.join("")}${tag.raw.endsWith("/>") ? " /" : ""}>`;
}

// An attribute value as a browser reads it when looking for a URL scheme.
const asUrl = (value) =>
  decodeEntities(value ?? "").replace(/[\u0000-\u0020\u007f-\u00a0]/g, "").toLowerCase();

function runsScript({ name, value }) {
  if (!/^[a-z_:@][\w:.@-]*$/.test(name) || name.startsWith("on") || name === "srcdoc") return true;
  const url = asUrl(value);
  return /(?:^|[;,=])(?:javascript|vbscript):/.test(url) || /^data:[^,]*(?:html|xml)/.test(url);
}

// Removes script elements, and the attributes that would run script.
function removeScripts(html) {
  let out = "";
  for (const token of tokenize(html)) {
    if (token.kind === "text") {
      out += token.raw;
    } else if (token.kind === "comment") {
      out += "<" + token.raw.slice(1).replace(/</g, "&lt;");
    } else if (/^[a-z][a-z0-9:-]*$/.test(token.name)) {
      const kept = token.attrs.filter((attr) => !runsScript(attr));
      const untouched = kept.length === token.attrs.length && token.raw.indexOf("<", 1) < 0;
      out += untouched ? token.raw : writeTag(token, kept);
    }
  }
  return out;
}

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

function cleanComment(html) {
  let out = "";
  for (const token of tokenize(html)) {
    if (token.kind === "text") {
      out += token.raw;
    } else if (token.kind === "tag" && COMMENT_TAGS.has(token.name)) {
      const allowed = COMMENT_TAGS.get(token.name);
      out += writeTag(token, token.attrs.filter(({ name, value }) => {
        if (!allowed.includes(name)) return false;
        if (name !== "href" && name !== "cite") return true;
        const scheme = /^([^/?#:]*):/.exec(asUrl(value));
        return !scheme || ["http", "https", "mailto"].includes(scheme[1]);
      }));
    }
  }
  return out.trim();
}

const INLINE_TAGS = new Set(
  ("a abbr b bdi bdo cite code del dfn em font i ins kbd mark q s samp small span " +
    "strike strong sub sup time tt u var wbr").split(" "));

function plainText(html) {
  let out = "";
  let inStyle = false;
  for (const token of tokenize(html)) {
    if (token.kind === "text") {
      if (!inStyle) out += token.raw;
    } else if (token.kind === "tag") {
      if (token.name === "style") inStyle = !token.closing;
      // Neighbouring paragraphs must not run together into one word.
      if (!INLINE_TAGS.has(token.name)) out += " ";
    }
  }
  return decodeEntities(out).replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------- search

function parseSearch(search) {
  const wanted = [];
  const unwanted = [];
  for (const [whole, minus, phrase] of search.matchAll(/(-?)"([^"]+)"|\S+/g)) {
    const negative = phrase === undefined ? whole.startsWith("-") : minus === "-";
    const word = fold(phrase ?? (negative ? whole.slice(1) : whole)).replace(/\s+/g, " ").trim();
    if (word) (negative ? unwanted : wanted).push(word);
  }
  return { wanted, unwanted };
}

// ---------------------------------------------------------------- site

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // lower-case name -> { name, slug }
  const lastComment = new Map(); // visitor's email -> time
  let lastId = 0;

  const newId = () => String(++lastId);
  const roleOf = (id) => users.get(id)?.role;
  const isEditor = (id) => roleOf(id) === "administrator" || roleOf(id) === "editor";
  const isLive = (status) =>
    status === "published" || status === "scheduled" || status === "private";
  const commentsOn = (id) => [...comments.values()].filter((c) => c.item === id);

  // Scheduled items go out once their time has come.
  function settle() {
    const time = now();
    for (const item of items.values()) {
      if (item.status === "scheduled" && item.date <= time) item.status = "published";
    }
  }

  function viewItem(item) {
    return {
      id: item.id,
      type: item.type,
      title: item.title,
      content: item.content,
      slug: item.status === "trashed" ? item.slug + TRASH_SUFFIX : item.slug,
      status: item.status,
      date: item.date,
      author: item.author,
      parent: item.parent,
      tags: [...item.tags],
      comments: commentsOn(item.id).filter((c) => c.status === "approved").length,
    };
  }

  const viewComment = ({ id, item, text: body, status, parent }) =>
    ({ id, item, text: body, status, parent });

  // Articles and top-level pages share one set of addresses.
  // A child page's address sits beneath its parent's.
  const addressSpace = (item) => (item.type === "page" ? item.parent : null);

  function firstFree(slug, isTaken) {
    let candidate = slug;
    for (let n = 2; isTaken(candidate); n++) {
      const suffix = `-${n}`;
      candidate = slug.slice(0, MAX_SLUG - suffix.length) + suffix;
    }
    return candidate;
  }

  function uniqueSlug(slug, item) {
    const space = addressSpace(item);
    const taken = new Set(RESERVED_SLUGS);
    for (const other of items.values()) {
      if (other.id !== item.id && other.status !== "trashed" && addressSpace(other) === space) {
        taken.add(other.slug);
      }
    }
    return firstFree(slug, (candidate) => taken.has(candidate));
  }

  const tagKey = (name) => plainText(text(name)).toLowerCase();

  // Names that differ only in case are the same tag, spelled as first used.
  function resolveTags(names) {
    const result = new Set();
    for (const given of Array.isArray(names) ? names : []) {
      const name = plainText(text(given));
      if (!name) continue;
      const key = tagKey(name);
      if (!tags.has(key)) {
        const used = new Set([...tags.values()].map((t) => t.slug));
        const slug = firstFree(slugify(name) || newId(), (candidate) => used.has(candidate));
        tags.set(key, { name, slug });
      }
      result.add(tags.get(key).name);
    }
    return [...result];
  }

  function resolveParent(parent, id) {
    if (!items.has(parent)) return null;
    for (let at = parent; at != null; at = items.get(at)?.parent) {
      if (at === id) return null;
    }
    return parent;
  }

  function putInTrash(item) {
    item.statusBefore = item.status;
    item.status = "trashed";
    for (const comment of commentsOn(item.id)) {
      comment.statusBefore = comment.status;
      comment.status = "trashed";
    }
  }

  // Editing and deleting follow the same rules.
  function canChange(user, item) {
    if (isEditor(user)) return true;
    if (item.author !== user || item.type === "page") return false;
    if (roleOf(user) === "author") return true;
    const status = item.status === "trashed" ? item.statusBefore : item.status;
    return roleOf(user) === "contributor" && status !== "published" && status !== "scheduled";
  }

  function canRead(user, item) {
    return item.status === "published" ||
      isEditor(user) ||
      (users.has(user) && item.author === user);
  }

  return {
    addUser(fields) {
      const { role } = fields ?? {};
      if (!ROLES.has(role)) return null;
      const user = { id: newId(), role };
      users.set(user.id, user);
      return { ...user };
    },

    // Without an heir, the user's items go to the trash, where they can still be rescued.
    removeUser(id, options) {
      settle();
      const giveTo = options?.giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of items.values()) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status !== "trashed") putInTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      settle();
      const fields = input ?? {};
      const updating = fields.id !== undefined && fields.id !== null;
      const old = updating ? items.get(fields.id) : null;
      if (updating && (!old || old.status === "trashed")) return null;

      const { type, status, date, author } = fields;
      if (type !== undefined && !TYPES.has(type)) return null;
      if (status !== undefined && !ITEM_STATUSES.has(status)) return null;
      if (date !== undefined && date !== null && !Number.isFinite(date)) return null;
      if ((!old || author !== undefined) && !users.has(author)) return null;

      const next = old ? { ...old } : {
        id: null, type: "article", title: "", content: "", excerpt: "", slug: "",
        status: "draft", statusBefore: null, date: 0, dated: false, author: null,
        parent: null, tags: [], sticky: false, password: "", history: [],
      };
      if (type !== undefined) next.type = type;
      if (author !== undefined) next.author = author;
      if (status !== undefined && status !== "trashed") next.status = status;
      if (fields.sticky !== undefined) next.sticky = Boolean(fields.sticky);
      if (fields.password !== undefined) next.password = text(fields.password);
      for (const key of ["title", "content", "excerpt"]) {
        if (fields[key] !== undefined) next[key] = text(fields[key]);
        if (!isEditor(next.author)) next[key] = removeScripts(next[key]);
      }
      if (![next.title, next.content, next.excerpt].some((part) => part.trim())) return null;

      // Nothing is refused from here on.
      if (!old) {
        next.id = newId();
        next.order = lastId;
      }
      if (fields.parent !== undefined) next.parent = resolveParent(fields.parent, next.id);
      if (fields.tags !== undefined) next.tags = resolveTags(fields.tags);

      // A draft's date moves along with it until it is published or given one.
      const time = now();
      if (date !== undefined) {
        next.dated = date !== null;
        if (next.dated) next.date = date;
      }
      if (!next.dated) next.date = time;
      if (isLive(next.status)) next.dated = true;
      if (next.status === "published" || next.status === "scheduled") {
        next.status = next.date > time ? "scheduled" : "published";
      }
      if (next.status === "private") next.password = "";

      if (fields.slug !== undefined) next.slug = slugify(text(fields.slug));
      if (!next.slug && isLive(next.status)) next.slug = slugify(next.title) || next.id;
      if (next.slug) next.slug = uniqueSlug(next.slug, next);

      if (old && ["title", "content", "excerpt"].some((key) => next[key] !== old[key])) {
        next.history = [...old.history, { title: next.title, content: next.content }];
      }

      items.set(next.id, next);
      if (status === "trashed") putInTrash(next);
      return viewItem(next);
    },

    get(id) {
      settle();
      const item = items.get(id);
      return item ? viewItem(item) : null;
    },

    trash(id) {
      settle();
      const item = items.get(id);
      if (!item || item.status === "trashed") return null;
      putInTrash(item);
      return viewItem(item);
    },

    restore(id) {
      settle();
      const item = items.get(id);
      if (!item || item.status !== "trashed") return null;
      item.status = "draft";
      item.statusBefore = null;
      // Someone else may have taken the slug in the meantime.
      if (item.slug) item.slug = uniqueSlug(item.slug, item);
      for (const comment of commentsOn(id)) comment.status = comment.statusBefore;
      return viewItem(item);
    },

    erase(id) {
      settle();
      const item = items.get(id);
      if (!item) return null;
      const result = viewItem(item);
      for (const comment of commentsOn(id)) comments.delete(comment.id);
      items.delete(id);
      // Children move up to the erased item's own parent.
      for (const child of items.values()) {
        if (child.parent !== id) continue;
        child.parent = item.parent;
        if (child.slug && child.status !== "trashed") child.slug = uniqueSlug(child.slug, child);
      }
      return result;
    },

    list(options) {
      settle();
      const { search, tag, page } = options ?? {};
      let found = [...items.values()]
        .filter((item) => item.type === "article" && item.status === "published")
        .sort((a, b) => b.date - a.date || b.order - a.order);

      const tagged = text(tag).trim() !== "";
      if (tagged) {
        const name = tags.get(tagKey(tag))?.name;
        found = found.filter((item) => name !== undefined && item.tags.includes(name));
      }

      const searching = text(search).trim() !== "";
      if (searching) {
        const { wanted, unwanted } = parseSearch(text(search));
        const inTitle = [];
        const elsewhere = [];
        for (const item of found) {
          // Searching must not reveal what a protected item says.
          if (item.password) continue;
          const title = fold(plainText(item.title));
          const parts = [title, fold(plainText(item.excerpt)), fold(plainText(item.content))];
          const contains = (word) => parts.some((part) => part.includes(word));
          if (!wanted.every(contains) || unwanted.some(contains)) continue;
          (wanted.every((word) => title.includes(word)) ? inTitle : elsewhere).push(item);
        }
        found = [...inTitle, ...elsewhere];
      }

      // Sticky articles lead the main list only.
      if (!tagged && !searching) {
        found = [...found.filter((item) => item.sticky), ...found.filter((item) => !item.sticky)];
      }

      const number = Number.isFinite(page) ? Math.max(1, Math.floor(page)) : 1;
      return found.slice((number - 1) * PAGE_SIZE, number * PAGE_SIZE).map((item) => item.id);
    },

    can(user, action, id) {
      settle();
      if (action === "publish") return isEditor(user) || roleOf(user) === "author";
      const item = items.get(id);
      if (!item) return false;
      if (action === "read") return canRead(user, item);
      if (action === "edit" || action === "delete") return canChange(user, item);
      return false;
    },

    comment(input) {
      settle();
      const fields = input ?? {};
      const item = items.get(fields.item);
      const user = fields.user ?? null;
      if (!item || item.type === "page") return null;
      if (user !== null && !users.has(user)) return null;
      if (item.status !== "published" && item.status !== "private") return null;
      if (!canRead(user, item)) return null;
      if (item.password && !canChange(user, item)) return null;

      const body = cleanComment(text(fields.text));
      if (!plainText(body)) return null;

      // Replies go to comments that people can see, on the same item.
      const parent = fields.parent ?? null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== "approved") return null;
      }

      let name = "";
      let email = "";
      if (user === null) {
        name = plainText(text(fields.name));
        email = text(fields.email).trim().toLowerCase();
        if (!name || !validEmail(email)) return null;
        const time = now();
        if (lastComment.has(email) && time - lastComment.get(email) < COMMENT_INTERVAL) return null;
        lastComment.set(email, time);
      }

      // Editors and the item's author are trusted. Anyone else waits for approval
      // until they have an approved comment, and always when posting several links.
      const trusted = user !== null && (isEditor(user) || item.author === user);
      const known = () => [...comments.values()].some((c) =>
        c.status === "approved" && c.user === user && c.name === name && c.email === email);
      const links = (body.match(/<a [^>]*href=/g) ?? []).length;
      const approved = trusted || (links < LINKS_THAT_HOLD && known());

      const comment = {
        id: newId(),
        item: item.id,
        text: body,
        status: approved ? "approved" : "held",
        statusBefore: null,
        parent,
        user,
        name,
        email,
      };
      comments.set(comment.id, comment);
      return viewComment(comment);
    },

    // Comments on a trashed item stay as they are until the item is restored.
    moderate(commentId, status) {
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      if (items.get(comment.item).status === "trashed") return null;
      comment.status = status;
      return viewComment(comment);
    },

    getComment(id) {
      const comment = comments.get(id);
      return comment ? viewComment(comment) : null;
    },

    // The count is the number of articles a visitor finds under the tag.
    tag(name) {
      settle();
      const found = tags.get(tagKey(name));
      if (!found) return null;
      const count = [...items.values()].filter((item) =>
        item.type === "article" && item.status === "published" && item.tags.includes(found.name),
      ).length;
      return { name: found.name, slug: found.slug, count };
    },

    history(id) {
      const item = items.get(id);
      return item ? item.history.map((entry) => ({ ...entry })) : null;
    },

    summary(id) {
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;
      const excerpt = plainText(item.excerpt);
      if (excerpt) return excerpt;
      const words = plainText(item.content).split(" ");
      return words.length > SUMMARY_WORDS
        ? `${words.slice(0, SUMMARY_WORDS).join(" ")} […]`
        : words.join(" ");
    },
  };
}
```

These are the main choices I made where the definition was open:

**Saving and slugs**
- **Who counts as the saver:** `save` isn't told who is saving, so the item's author decides whether scripts are removed. Inline event handlers and `javascript:` links are removed too.
- **Scheduling:** publishing with a future date makes the item scheduled, and it goes live by itself once that time passes.
- **Slugs:** a taken slug gets `-2`, `-3` and so on. Child pages only need to be unique beneath their parent.
- **Trashed items:** they can't be edited, or have their comments moderated, until they are restored.

**Listing**
- **Order:** the list shows 10 per page, newest first. Sticky articles come first only when there is no search or tag.
- **Search:** every word must match, and quoted phrases work. Password-protected items never appear in results, so a search can't reveal what they say.

**People and comments**
- **Permissions:**
  - Editors and administrators can change everything.
  - Authors can change their own articles.
  - Contributors can change their own articles until they are published or scheduled.
- **Removing a user:** without `giveTo`, their items go to the trash rather than being erased.
- **Comment approval:** comments from editors, administrators and the item's author are approved at once. Anyone else is held until they have an approved comment, and always when a comment has two or more links.
- **Comment limit:** the 15-second limit identifies visitors by email address.