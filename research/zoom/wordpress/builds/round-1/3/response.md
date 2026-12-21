This is a complete in-memory implementation; I haven't run it.

```js
const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const TYPES = new Set(["article", "page"]);
const STATUSES = new Set(["draft", "pending", "scheduled", "published", "private", "trashed"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG = 200;
const LINKS_BEFORE_HOLD = 2;
const PROTECTED_SUMMARY = "This content is password protected.";

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", bull: "•",
  middot: "·", copy: "©", reg: "®", trade: "™", euro: "€", pound: "£",
};

const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "del", "dfn", "em", "font",
  "i", "ins", "kbd", "mark", "q", "s", "samp", "small", "span", "strike",
  "strong", "sub", "sup", "time", "tt", "u", "var", "wbr",
]);

const options = (value) => (value !== null && typeof value === "object" ? value : {});

function decodeEntities(text) {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (whole, hex, dec, name) => {
    if (name) {
      const key = name.toLowerCase();
      return Object.hasOwn(ENTITIES, key) ? ENTITIES[key] : whole;
    }
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });
}

/** Turns HTML into a single line of plain text. */
function plainText(html) {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/?([a-z][a-z0-9-]*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (_, name) =>
      INLINE_TAGS.has(name.toLowerCase()) ? "" : " ");
  // Entities are decoded last, so escaped markup stays visible as text.
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

/** Removes Latin-style accents while leaving other scripts intact. */
function foldAccents(text) {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
}

const searchable = (text) => foldAccents(text).toLowerCase();

function slugify(text) {
  const slug = foldAccents(plainText(text))
    .toLowerCase()
    .replace(/['’‘"“”]/g, "")
    .replace(/[^\p{L}\p{N}\p{M}_]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return [...slug].slice(0, MAX_SLUG).join("").replace(/-+$/, "");
}

function firstFree(base, isTaken) {
  if (!isTaken(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!isTaken(candidate)) return candidate;
  }
}

/** Splits a search into words and "quoted phrases", all of which must match. */
function searchTerms(search) {
  const terms = [];
  for (const [, phrase, word] of searchable(search).matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    const term = (phrase ?? word).replace(/\s+/g, " ").trim();
    if (term) terms.push(term);
  }
  return terms;
}

const cleanTagName = (name) => name.normalize("NFC").replace(/\s+/g, " ").trim();
const tagKey = (name) => cleanTagName(name).toLowerCase();

export function createSite({ now }) {
  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // key -> { name, slug }
  let lastId = 0;
  const nextId = () => ++lastId;

  // ---- Items -------------------------------------------------------------

  /** Finds an item, first publishing it if its scheduled time has come. */
  function find(id) {
    const item = items.get(id);
    if (!item) return null;
    if (item.status === "scheduled" && item.date <= now()) item.status = "published";
    return item;
  }

  const allItems = () => [...items.keys()].map(find);

  function commentCount(item) {
    if (item.status === "trashed") return 0;
    let count = 0;
    for (const c of comments.values()) {
      if (c.item === item.id && c.status === "approved") count++;
    }
    return count;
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
      tags: item.tags.map((key) => tags.get(key).name),
      comments: commentCount(item),
    };
  }

  /** Articles share one set of slugs; pages only need to differ from siblings. */
  function uniqueSlug(base, { id, type, parent }) {
    const taken = new Set();
    for (const other of items.values()) {
      if (other.id === id || other.type !== type || other.status === "trashed") continue;
      if (type === "page" && other.parent !== parent) continue;
      taken.add(other.slug);
    }
    return firstFree(base, (slug) => taken.has(slug));
  }

  /** Moves the children of a page that is going away up one level. */
  function liftChildren(id, newParent) {
    for (const child of items.values()) {
      if (child.parent !== id) continue;
      child.parent = newParent;
      if (child.status !== "trashed") child.slug = uniqueSlug(child.slug, child);
    }
  }

  function isValidParent(parentId, itemId) {
    const parent = items.get(parentId);
    if (!parent || parent.type !== "page" || parent.status === "trashed") return false;
    for (let page = parent; page; page = items.get(page.parent)) {
      if (page.id === itemId) return false;
    }
    return true;
  }

  function registerTags(names) {
    const keys = new Set();
    for (const raw of names) {
      const name = cleanTagName(raw);
      if (!name) continue;
      const key = tagKey(name);
      if (!tags.has(key)) {
        const taken = new Set([...tags.values()].map((t) => t.slug));
        tags.set(key, { name, slug: firstFree(slugify(name) || "tag", (s) => taken.has(s)) });
      }
      keys.add(key);
    }
    return [...keys];
  }

  /** Looks a tag up by name, or failing that by slug. */
  function findTagKey(name) {
    if (typeof name !== "string") return null;
    const key = tagKey(name);
    if (tags.has(key)) return key;
    for (const [otherKey, t] of tags) if (t.slug === key) return otherKey;
    return null;
  }

  function moveToTrash(item) {
    item.statusBeforeTrash = item.status;
    item.status = "trashed";
  }

  function save(input) {
    const fields = options(input);
    const isNew = fields.id === undefined || fields.id === null;
    const existing = isNew ? null : find(fields.id);
    if (!isNew && (!existing || existing.status === "trashed")) return null;

    const time = now();
    const next = existing
      ? { ...existing }
      : {
          id: null, type: "article", title: "", content: "", excerpt: "", password: "",
          slug: "", slugFixed: false, status: "draft", statusBeforeTrash: null,
          date: time, dateFixed: false, author: null, parent: null, tags: [],
          sticky: false, revisions: [],
        };

    // Validate everything first, so that a refused save changes nothing.
    for (const key of ["title", "content", "excerpt", "password"]) {
      if (fields[key] === undefined) continue;
      const value = fields[key] ?? "";
      if (typeof value !== "string") return null;
      next[key] = value;
    }
    if (fields.type !== undefined) {
      if (!TYPES.has(fields.type)) return null;
      next.type = fields.type;
    }
    if (fields.status !== undefined) {
      if (!STATUSES.has(fields.status)) return null;
      if (fields.status !== "trashed") next.status = fields.status;
    }
    if (isNew || fields.author !== undefined) {
      if (!users.has(fields.author)) return null;
      next.author = fields.author;
    }
    if (fields.date !== undefined) {
      if (fields.date !== null && !Number.isFinite(fields.date)) return null;
      next.dateFixed = fields.date !== null;
      if (next.dateFixed) next.date = fields.date;
    }
    if (fields.sticky !== undefined) next.sticky = Boolean(fields.sticky);
    if (fields.tags !== undefined) {
      const names = fields.tags ?? [];
      if (!Array.isArray(names) || !names.every((n) => typeof n === "string")) return null;
    }
    if (fields.slug !== undefined && fields.slug !== null && typeof fields.slug !== "string") {
      return null;
    }
    if (fields.parent !== undefined) {
      const parent = fields.parent;
      if (parent !== null && (next.type !== "page" || !isValidParent(parent, next.id))) return null;
      next.parent = parent;
    }
    if (next.type === "article") next.parent = null;

    // Nothing below can be refused.
    if (isNew) next.id = nextId();
    if (fields.tags !== undefined) next.tags = registerTags(fields.tags ?? []);

    // A draft has no fixed date until one is chosen or it first goes live.
    const goesLive = next.status !== "draft" && next.status !== "pending";
    if (!next.dateFixed) {
      next.date = time;
      next.dateFixed = goesLive;
    }
    if (next.status === "published" || next.status === "scheduled") {
      next.status = next.date > time ? "scheduled" : "published";
    }

    // The slug follows the title until it is chosen or the item goes live;
    // after that it stays put so that links keep working.
    if (fields.slug !== undefined) {
      next.slug = slugify(fields.slug ?? "");
      next.slugFixed = next.slug !== "";
    }
    if (!next.slugFixed) next.slug = slugify(next.title) || `${next.type}-${next.id}`;
    next.slug = uniqueSlug(next.slug, next);
    if (goesLive) next.slugFixed = true;

    if (!existing || existing.title !== next.title || existing.content !== next.content) {
      next.revisions = [...next.revisions, { title: next.title, content: next.content }];
    }

    if (existing && existing.type === "page" && next.type === "article") {
      liftChildren(existing.id, existing.parent);
    }

    items.set(next.id, next);
    if (fields.status === "trashed") moveToTrash(next);
    return viewItem(next);
  }

  function get(id) {
    const item = find(id);
    return item && viewItem(item);
  }

  function trash(id) {
    const item = find(id);
    if (!item || item.status === "trashed") return null;
    moveToTrash(item);
    return viewItem(item);
  }

  function restore(id) {
    const item = find(id);
    if (!item || item.status !== "trashed") return null;
    const previous = item.statusBeforeTrash;
    // An item whose slot passed while it was in the trash should not suddenly
    // go live, so it comes back as a draft.
    item.status = previous === "scheduled" && item.date <= now() ? "draft" : previous;
    item.statusBeforeTrash = null;
    // Its slug may have been taken in the meantime.
    item.slug = uniqueSlug(item.slug, item);
    return viewItem(item);
  }

  function erase(id) {
    const item = find(id);
    if (!item) return null;
    const view = viewItem(item);
    items.delete(id);
    liftChildren(id, item.parent);
    for (const c of [...comments.values()]) if (c.item === id) comments.delete(c.id);
    return view;
  }

  function history(id) {
    const item = find(id);
    return item && item.revisions.map((revision) => ({ ...revision }));
  }

  function summary(id) {
    const item = find(id);
    if (!item) return null;
    if (item.password) return PROTECTED_SUMMARY;
    const excerpt = plainText(item.excerpt);
    if (excerpt) return excerpt;
    const teaser = item.content.split(/<!--\s*more\b[\s\S]*?-->/i)[0];
    const words = plainText(teaser).split(" ");
    if (words.length <= SUMMARY_WORDS) return words.join(" ");
    return `${words.slice(0, SUMMARY_WORDS).join(" ")} […]`;
  }

  // ---- Listing and tags --------------------------------------------------

  const isListed = (item) => item.type === "article" && item.status === "published";

  function matches(item, terms) {
    // Searching must not reveal what is behind a password.
    const parts = item.password
      ? [plainText(item.title)]
      : [item.title, item.excerpt, item.content].map(plainText);
    const text = searchable(parts.join("\n"));
    return terms.every((term) => text.includes(term));
  }

  function list(query) {
    const { search, tag: tagName, page = 1 } = options(query);
    if (!Number.isInteger(page) || page < 1) return [];

    let found = allItems().filter(isListed);
    let filtered = false;

    if (tagName !== undefined && tagName !== null) {
      const key = findTagKey(tagName);
      if (key === null) return [];
      found = found.filter((item) => item.tags.includes(key));
      filtered = true;
    }
    const terms = typeof search === "string" ? searchTerms(search) : [];
    if (terms.length) {
      found = found.filter((item) => matches(item, terms));
      filtered = true;
    }

    // Sticky articles lead the main list, but not search or tag results.
    found.sort((a, b) =>
      (filtered ? 0 : Number(b.sticky) - Number(a.sticky)) || b.date - a.date || b.id - a.id);
    return found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((item) => item.id);
  }

  function tag(name) {
    const key = findTagKey(name);
    if (key === null) return null;
    const count = allItems().filter((item) => isListed(item) && item.tags.includes(key)).length;
    return { ...tags.get(key), count };
  }

  // ---- Users and permissions ---------------------------------------------

  function addUser(input) {
    const { role } = options(input);
    if (!ROLES.has(role)) return null;
    const user = { id: nextId(), role };
    users.set(user.id, user);
    return { ...user };
  }

  function removeUser(id, input) {
    const { giveTo } = options(input);
    if (!users.has(id)) return null;
    const hasHeir = giveTo !== undefined && giveTo !== null;
    if (hasHeir && (giveTo === id || !users.has(giveTo))) return null;

    for (const item of allItems()) {
      if (item.author !== id) continue;
      if (hasHeir) item.author = giveTo;
      else if (item.status !== "trashed") moveToTrash(item);
    }
    users.delete(id);
    return { id };
  }

  const isStaff = (user) => user.role === "administrator" || user.role === "editor";

  /** Whether the user has control of an item, judged by its pre-trash status. */
  function controls(user, item) {
    if (!user) return false;
    if (isStaff(user)) return true;
    if (item.type !== "article" || item.author !== user.id) return false;
    if (user.role === "author") return true;
    const status = item.status === "trashed" ? item.statusBeforeTrash : item.status;
    return user.role === "contributor" && (status === "draft" || status === "pending");
  }

  function canRead(user, item) {
    if (item.status === "published" && !item.password) return true;
    return Boolean(user) && (item.author === user.id || controls(user, item));
  }

  function can(userId, action, itemId) {
    const item = find(itemId);
    if (!item) return false;
    const user = users.get(userId) ?? null;
    switch (action) {
      case "read":
        return canRead(user, item);
      case "edit":
        return item.status !== "trashed" && controls(user, item);
      case "publish":
        return item.status !== "trashed" && controls(user, item) && user.role !== "contributor";
      case "delete":
        return controls(user, item);
      default:
        return false;
    }
  }

  // ---- Comments ----------------------------------------------------------

  function viewComment(c) {
    // Comments go to the trash and come back along with their item.
    const status = items.get(c.item).status === "trashed" ? "trashed" : c.status;
    return { id: c.id, item: c.item, text: c.text, status, parent: c.parent };
  }

  /** Identifies a commenter, or null if a visitor did not say who they are. */
  function commenterKey(user, name, email) {
    if (user) return `user:${user.id}`;
    const who = name.trim().toLowerCase();
    const address = email.trim().toLowerCase();
    return who && address ? `visitor:${JSON.stringify([who, address])}` : null;
  }

  function comment(input) {
    const fields = options(input);
    const item = find(fields.item);
    if (!item || (item.status !== "published" && item.status !== "private")) return null;

    let user = null;
    if (fields.user !== undefined && fields.user !== null) {
      user = users.get(fields.user);
      if (!user) return null;
    }
    if (!canRead(user, item)) return null;

    const name = fields.name ?? "";
    const email = fields.email ?? "";
    if (typeof name !== "string" || typeof email !== "string") return null;
    if (typeof fields.text !== "string") return null;
    const text = fields.text.trim();
    if (!text) return null;

    const trusted = user !== null && (isStaff(user) || item.author === user.id);

    const parent = fields.parent ?? null;
    if (parent !== null) {
      const target = comments.get(parent);
      if (!target || target.item !== item.id) return null;
      const answerable = target.status === "approved" || (trusted && target.status === "held");
      if (!answerable) return null;
    }

    const by = commenterKey(user, name, email);
    let approvedBefore = false;
    if (by !== null) {
      for (const c of comments.values()) {
        if (c.by !== by) continue;
        if (c.status === "approved") approvedBefore = true;
        const repeated = c.item === item.id && c.parent === parent && c.text === text;
        if (repeated && c.status !== "trashed") return null;
      }
    }

    const links = (text.match(/(?:https?:\/\/|www\.)\S+/gi) ?? []).length;
    const approved = trusted || (approvedBefore && links < LINKS_BEFORE_HOLD);
    const created = {
      id: nextId(), item: item.id, text, parent, by,
      status: approved ? "approved" : "held",
    };
    comments.set(created.id, created);
    return viewComment(created);
  }

  function moderate(id, status) {
    const c = comments.get(id);
    if (!c || !COMMENT_STATUSES.has(status)) return null;
    if (items.get(c.item).status === "trashed") return null;
    c.status = status;
    return viewComment(c);
  }

  function getComment(id) {
    const c = comments.get(id);
    return c ? viewComment(c) : null;
  }

  return {
    addUser, removeUser,
    save, get, trash, restore, erase, list, history, summary,
    can, comment, moderate, getComment, tag,
  };
}
```

The main choices I made where the definition was open:

**Publishing**
- **Scheduling:** publishing with a future date schedules the item, and it goes live once that time passes. "Scheduled" with a past date, or no date, publishes immediately.
- **Slugs:** a slug follows the title until the item goes live, then stays fixed. Articles are unique among articles, and pages among their siblings.
- **Trash:** restoring returns an item to its previous status, except that a scheduled item whose date has passed comes back as a draft. A trashed item can't be saved until it is restored. Its comments go to the trash and come back with it.
- **Pages:** only pages can have parents, and loops are refused. Erasing a page moves its children up a level.
- **History:** a revision is recorded only when the title or content changes.

**People**
- **Permissions:** authors control their own articles, and contributors control theirs only while they are draft or pending. Only editors and administrators can edit pages.
- **Removing a user:** without `giveTo`, their items go to the trash rather than being erased.

**Visitors**
- **Passwords:** no method accepts a password from a reader, so `can(…, "read", …)` is false for protected items unless the user wrote or can edit them. Summaries and searches don't reveal protected content, but `get` returns it, so check `can` first.
- **Lists:** there are 10 articles per page, newest first. Sticky articles lead the main list only, not search or tag results.
- **Comments:** a first comment is held until that person has had one approved, and so is any comment with two or more links. Editors, administrators and the item's author skip this. Exact repeats from the same person are refused.

Content and comment text are stored as given, so **escape comments and sanitise untrusted HTML when you render them**.