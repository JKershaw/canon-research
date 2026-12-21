I haven't run this module. The brief doesn't define every rule, so the choices I made are listed after the code.

```js
const ROLES = new Set(["administrator", "editor", "author", "contributor", "subscriber"]);
const TYPES = new Set(["article", "page"]);
const SAVE_STATUSES = new Set(["draft", "pending", "scheduled", "published", "private"]);
const LIVE_STATUSES = new Set(["scheduled", "published", "private"]);
const COMMENT_STATUSES = new Set(["approved", "held", "spam", "trashed"]);

const PAGE_SIZE = 10;
const SUMMARY_WORDS = 55;
const MAX_SLUG = 200;
const MAX_COMMENT = 65525;
const MAX_LINKS = 2; // this many links or more always waits for a moderator
const MAX_DATE = 8.64e15;
const PROTECTED_SUMMARY = "There is no excerpt because this is a protected post.";

const INVALID = Symbol("invalid");

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", copy: "©", reg: "®", trade: "™",
  laquo: "«", raquo: "»", bull: "•", middot: "·", euro: "€", pound: "£",
};

const LETTERS = {
  ß: "ss", æ: "ae", œ: "oe", ø: "o", đ: "d", ð: "d", þ: "th", ł: "l", ı: "i",
};

const BLOCK_TAG =
  /^<\/?(?:address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)(?![a-z0-9-])/i;

const asObject = (value) => (value !== null && typeof value === "object" ? value : {});

/** undefined means absent, null clears, and anything that isn't text is INVALID. */
function asText(value) {
  if (value === undefined) return undefined;
  if (value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return INVALID;
}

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

function plainText(html) {
  const stripped = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi, (tag) => (BLOCK_TAG.test(tag) ? " " : ""));
  return decodeEntities(stripped).replace(/\s+/g, " ").trim();
}

/** Case- and accent-insensitive form, for searching. */
const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const cut = (text, length) => Array.from(text).slice(0, length).join("").replace(/-+$/, "");

function slugify(text) {
  const slug = fold(plainText(text))
    .replace(/[ßæœøđðþłı]/g, (letter) => LETTERS[letter])
    .normalize("NFC")
    .replace(/['’‘]/g, "")
    .replace(/[^\p{L}\p{N}\p{M}_]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  return cut(slug, MAX_SLUG);
}

function makeUnique(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const candidate = cut(base, MAX_SLUG - suffix.length) + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Splits a search into words and "quoted phrases"; a leading "-" excludes. */
function parseSearch(search) {
  const include = [];
  const exclude = [];
  for (const [, minus, phrase, word] of search.matchAll(/(-?)"([^"]+)"|(\S+)/g)) {
    let term = phrase ?? word;
    let negative = minus === "-";
    if (word && word.length > 1 && word.startsWith("-")) {
      negative = true;
      term = word.slice(1);
    }
    term = fold(term).replace(/\s+/g, " ").trim();
    if (term) (negative ? exclude : include).push(term);
  }
  return { include, exclude };
}

export function createSite({ now = Date.now } = {}) {
  let lastId = 0;
  const nextId = () => ++lastId; // shared by everything and never reused

  const users = new Map();
  const items = new Map();
  const comments = new Map();
  const tags = new Map(); // folded name -> { key, name, slug }
  const scheduled = new Set();

  /** Publishes whatever has come due. Called at the start of each operation. */
  function tick() {
    const time = now();
    for (const item of scheduled) {
      if (item.date <= time) {
        item.status = "published";
        scheduled.delete(item);
      }
    }
    return time;
  }

  // ---- Views -------------------------------------------------------------

  function itemView(item) {
    let approved = 0;
    for (const c of comments.values()) {
      if (c.item === item.id && c.status === "approved") approved++;
    }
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
      comments: approved,
    };
  }

  const commentView = ({ id, item, text, status, parent }) => ({ id, item, text, status, parent });

  // ---- Slugs and hierarchy -----------------------------------------------

  /** Articles share one namespace; pages only have to differ from siblings. */
  function uniqueSlug(base, item) {
    const taken = new Set();
    for (const other of items.values()) {
      if (
        other.id !== item.id &&
        other.status !== "trashed" &&
        other.type === item.type &&
        other.parent === item.parent
      ) {
        taken.add(other.slug);
      }
    }
    return makeUnique(base, taken);
  }

  /** Moves the children of a page that is going away up to `parent`. */
  function liftChildren(id, parent) {
    for (const child of items.values()) {
      if (child.parent !== id) continue;
      child.parent = parent;
      if (child.status !== "trashed") child.slug = uniqueSlug(child.slug, child);
    }
  }

  function validParent(parentId, id) {
    const parent = items.get(parentId);
    if (!parent || parent.type !== "page" || parent.status === "trashed") return false;
    for (let p = parent; p; p = items.get(p.parent)) {
      if (p.id === id) return false;
    }
    return true;
  }

  // ---- Tags --------------------------------------------------------------

  const cleanTag = (name) => name.normalize("NFC").replace(/\s+/g, " ").trim();
  const tagKey = (name) => cleanTag(name).toLowerCase();

  function findTag(name) {
    if (typeof name !== "string") return null;
    const key = tagKey(name);
    if (tags.has(key)) return tags.get(key);
    for (const tag of tags.values()) if (tag.slug === key) return tag;
    return null;
  }

  function useTags(names) {
    const keys = new Set();
    for (const raw of names) {
      const name = cleanTag(raw);
      if (!name) continue;
      const key = tagKey(name);
      if (!tags.has(key)) {
        const taken = new Set(Array.from(tags.values(), (tag) => tag.slug));
        tags.set(key, { key, name, slug: makeUnique(slugify(name) || "tag", taken) });
      }
      keys.add(key);
    }
    return [...keys];
  }

  // ---- Permissions -------------------------------------------------------

  const isEditor = (user) => user?.role === "administrator" || user?.role === "editor";

  /** Whether the user may change or delete the item. */
  function controls(user, item) {
    if (!user) return false;
    if (isEditor(user)) return true;
    if (item.type !== "article" || item.author !== user.id) return false;
    if (user.role === "author") return true;
    // Contributors lose control of their work once it has been accepted.
    const status = item.status === "trashed" ? item.trashedFrom : item.status;
    return user.role === "contributor" && !LIVE_STATUSES.has(status);
  }

  function readable(user, item) {
    if (user && item.author === user.id) return true;
    if (item.status === "published" && !item.password) return true;
    return controls(user, item);
  }

  // ---- Trash -------------------------------------------------------------

  function moveToTrash(item) {
    item.trashedFrom = item.status;
    item.status = "trashed";
    scheduled.delete(item);
  }

  // ---- Public interface --------------------------------------------------

  return {
    addUser(input) {
      const { role } = asObject(input);
      if (!ROLES.has(role)) return null;
      const user = { id: nextId(), role };
      users.set(user.id, user);
      return { ...user };
    },

    removeUser(id, options) {
      tick();
      const giveTo = asObject(options).giveTo ?? null;
      if (!users.has(id)) return null;
      if (giveTo !== null && (giveTo === id || !users.has(giveTo))) return null;
      for (const item of items.values()) {
        if (item.author !== id) continue;
        if (giveTo !== null) item.author = giveTo;
        else if (item.status !== "trashed") moveToTrash(item);
      }
      users.delete(id);
      return { id };
    },

    save(input) {
      const time = tick();
      const data = asObject(input);
      const updating = data.id !== undefined && data.id !== null;
      const current = updating ? items.get(data.id) : null;
      if (updating && (!current || current.status === "trashed")) return null;

      const next = current
        ? { ...current }
        : {
            id: null, type: "article", title: "", content: "", excerpt: "",
            slug: "", slugFixed: false, status: "draft", trashedFrom: null,
            date: time, dateFixed: false, author: null, parent: null,
            tags: [], sticky: false, password: "", revisions: [],
          };

      // Check everything first, so that a refused save changes nothing.
      for (const field of ["title", "content", "excerpt", "password"]) {
        const value = asText(data[field]);
        if (value === INVALID) return null;
        if (value !== undefined) next[field] = value;
      }
      const slug = asText(data.slug);
      if (slug === INVALID) return null;

      if (data.type !== undefined) {
        if (!TYPES.has(data.type)) return null;
        next.type = data.type;
      }
      if (data.status !== undefined) {
        if (!SAVE_STATUSES.has(data.status)) return null;
        next.status = data.status;
      }
      if (data.sticky !== undefined) next.sticky = Boolean(data.sticky);

      if (data.author !== undefined && data.author !== next.author) next.author = data.author;
      if ((!current || next.author !== current.author) && !users.has(next.author)) return null;

      if (data.date !== undefined && data.date !== null) {
        if (!Number.isFinite(data.date) || Math.abs(data.date) > MAX_DATE) return null;
        // Handing back the placeholder date of a draft doesn't choose a date.
        if (!current || data.date !== current.date) {
          next.date = data.date;
          next.dateFixed = true;
        }
      }

      if (data.parent !== undefined && data.parent !== next.parent) {
        if (data.parent !== null) {
          if (next.type !== "page" || !validParent(data.parent, next.id)) return null;
        }
        next.parent = data.parent;
      }
      if (next.type !== "page") next.parent = null;

      if (data.tags !== undefined && data.tags !== null) {
        if (!Array.isArray(data.tags)) return null;
        if (!data.tags.every((name) => typeof name === "string")) return null;
      }

      // Everything is acceptable from here on.
      if (!current) next.id = nextId();
      if (data.tags !== undefined) next.tags = useTags(data.tags ?? []);

      if (LIVE_STATUSES.has(next.status)) {
        if (!next.dateFixed) next.date = time;
        next.dateFixed = true;
        if (next.status !== "private") {
          next.status = next.date > time ? "scheduled" : "published";
        }
      }
      if (next.status === "private") next.password = "";

      // An automatic slug follows the title until the item first goes live.
      const automatic = () => slugify(next.title) || String(next.id);
      let base = next.slug;
      if (slug !== undefined && !(current && slug === current.slug)) {
        const chosen = slugify(slug);
        next.slugFixed = chosen !== "";
        base = chosen || automatic();
      } else if (!current || (!next.slugFixed && next.title !== current.title)) {
        base = automatic();
      }
      next.slug = uniqueSlug(base, next);
      if (LIVE_STATUSES.has(next.status)) next.slugFixed = true;

      if (!current || next.title !== current.title || next.content !== current.content) {
        next.revisions = [...next.revisions, { title: next.title, content: next.content }];
      }

      const stoppedBeingPage = current?.type === "page" && next.type !== "page";
      const oldParent = current ? current.parent : null;
      const item = current ? Object.assign(current, next) : next;
      items.set(item.id, item);
      if (item.status === "scheduled") scheduled.add(item);
      else scheduled.delete(item);
      if (stoppedBeingPage) liftChildren(item.id, oldParent);

      return itemView(item);
    },

    get(id) {
      tick();
      const item = items.get(id);
      return item ? itemView(item) : null;
    },

    trash(id) {
      tick();
      const item = items.get(id);
      if (!item || item.status === "trashed") return null;
      moveToTrash(item);
      return itemView(item);
    },

    restore(id) {
      tick();
      const item = items.get(id);
      if (!item || item.status !== "trashed") return null;
      // Back as a draft: leaving the trash shouldn't republish anything.
      item.slug = uniqueSlug(item.slug, item);
      item.status = "draft";
      item.trashedFrom = null;
      return itemView(item);
    },

    erase(id) {
      tick();
      const item = items.get(id);
      if (!item) return null;
      const view = itemView(item);
      items.delete(id);
      scheduled.delete(item);
      for (const c of comments.values()) if (c.item === id) comments.delete(c.id);
      liftChildren(id, item.parent);
      return view;
    },

    list(options) {
      tick();
      const { search, tag, page } = asObject(options);

      let found = [...items.values()].filter(
        (item) => item.type === "article" && item.status === "published",
      );
      const newestFirst = (a, b) => b.date - a.date || b.id - a.id;

      const byTag = tag !== undefined && tag !== null && tag !== "";
      if (byTag) {
        const wanted = findTag(tag);
        if (!wanted) return [];
        found = found.filter((item) => item.tags.includes(wanted.key));
      }

      const query = asText(search);
      const bySearch = typeof query === "string" && query.trim() !== "";
      if (bySearch) {
        const { include, exclude } = parseSearch(query);
        const inTitle = new Map();
        found = found.filter((item) => {
          const title = fold(plainText(item.title));
          // Searching must not reveal what a password is hiding.
          const text = item.password
            ? title
            : [title, fold(plainText(item.excerpt)), fold(plainText(item.content))].join("\n");
          inTitle.set(item, include.every((term) => title.includes(term)) ? 1 : 0);
          return (
            include.every((term) => text.includes(term)) &&
            !exclude.some((term) => text.includes(term))
          );
        });
        found.sort((a, b) => inTitle.get(b) - inTitle.get(a) || newestFirst(a, b));
      } else if (byTag) {
        found.sort(newestFirst);
      } else {
        found.sort((a, b) => Number(b.sticky) - Number(a.sticky) || newestFirst(a, b));
      }

      const asked =
        typeof page === "number" || typeof page === "string" ? Math.floor(Number(page)) : 1;
      const start = ((asked >= 1 ? asked : 1) - 1) * PAGE_SIZE;
      return found.slice(start, start + PAGE_SIZE).map((item) => item.id);
    },

    can(userId, action, itemId) {
      tick();
      const item = items.get(itemId);
      if (!item) return false;
      const user = users.get(userId) ?? null;
      switch (action) {
        case "read":
          return readable(user, item);
        case "edit":
        case "delete":
          return controls(user, item);
        case "publish":
          return controls(user, item) && user.role !== "contributor";
        default:
          return false;
      }
    },

    comment(input) {
      tick();
      const data = asObject(input);
      const item = items.get(data.item);
      if (!item || (item.status !== "published" && item.status !== "private")) return null;

      const userId = data.user ?? null;
      const user = userId === null ? null : users.get(userId);
      if (user === undefined || !readable(user, item)) return null;

      const rawText = asText(data.text);
      const rawName = asText(data.name) ?? "";
      const rawEmail = asText(data.email) ?? "";
      if (typeof rawText !== "string" || rawName === INVALID || rawEmail === INVALID) return null;
      const text = rawText.trim();
      if (!text || text.length > MAX_COMMENT) return null;
      const name = user ? "" : rawName.trim();
      const email = user ? "" : rawEmail.trim().toLowerCase();

      const parent = data.parent ?? null;
      if (parent !== null) {
        const target = comments.get(parent);
        if (!target || target.item !== item.id || target.status !== "approved") return null;
      }

      const sameWriter = (c) => c.user === userId && c.name === name && c.email === email;
      const identified = user !== null || (name !== "" && email !== "");
      let known = false;
      for (const c of comments.values()) {
        if (!sameWriter(c)) continue;
        const duplicate =
          c.item === item.id && c.parent === parent && c.text === text && c.status !== "trashed";
        if (duplicate) return null;
        if (identified && c.status === "approved") known = true;
      }

      const trusted = user !== null && (isEditor(user) || item.author === user.id);
      const links = (text.match(/https?:\/\//gi) ?? []).length;
      const status = trusted || (known && links < MAX_LINKS) ? "approved" : "held";

      const comment = {
        id: nextId(), item: item.id, user: userId, name, email, text, status, parent,
      };
      comments.set(comment.id, comment);
      return commentView(comment);
    },

    moderate(commentId, status) {
      const comment = comments.get(commentId);
      if (!comment || !COMMENT_STATUSES.has(status)) return null;
      comment.status = status;
      return commentView(comment);
    },

    getComment(id) {
      const comment = comments.get(id);
      return comment ? commentView(comment) : null;
    },

    tag(name) {
      tick();
      const tag = findTag(name);
      if (!tag) return null;
      let count = 0;
      for (const item of items.values()) {
        if (
          item.type === "article" &&
          item.status === "published" &&
          item.tags.includes(tag.key)
        ) {
          count++;
        }
      }
      return { name: tag.name, slug: tag.slug, count };
    },

    history(id) {
      const item = items.get(id);
      return item ? item.revisions.map((revision) => ({ ...revision })) : null;
    },

    summary(id) {
      const item = items.get(id);
      if (!item) return null;
      if (item.password) return PROTECTED_SUMMARY;

      const excerpt = plainText(item.excerpt);
      if (excerpt) return excerpt;

      const [teaser] = item.content.split(/<!--\s*more\b[\s\S]*?-->/i);
      const words = plainText(teaser).split(" ");
      return words.length > SUMMARY_WORDS
        ? `${words.slice(0, SUMMARY_WORDS).join(" ")} […]`
        : words.join(" ");
    },
  };
}
```

**Publishing**
- Publishing with a future date schedules the item, and it goes live once `now()` reaches that date. "Scheduled" with a past date, or no date, publishes at once.
- A draft with no chosen date takes the time it is first published.
- Slugs are unique among articles, and among pages with the same parent. They follow the title until the item first goes live, then stay fixed unless you change them.
- A revision is recorded only when the title or content changes.

**Permissions**
- Editors and administrators control everything, and authors control their own articles.
- Contributors control their own articles only until they go live, and can never publish.
- Only editors and administrators can edit pages.

**Passwords**
- A protected article still appears in the list, but its summary is withheld and search matches only its title.
- `can(…, "read")` is false for anyone except its author, editors and administrators, because the interface has no way to supply the password. Those who can't read it can't comment either.

**Trash and removal**
- `restore` returns an item as a draft, so nothing is republished by accident.
- `save` refuses trashed items, and refuses `"trashed"` as a status.
- Erasing a page moves its children up a level.
- Removing a user without `giveTo` trashes their items.

**Lists**
- There are ten articles per page, newest first.
- Sticky articles lead the main list only, not tag or search results.
- Search puts title matches first, and supports quoted phrases and `-word` to exclude.

**Comments**
- A comment is held until its writer has an approved one. Visitors are recognised by name and email together.
- Editors, administrators and the item's own author are approved immediately.
- For everyone else, two or more links always means held.
- Exact duplicates and replies to unapproved comments are refused.

Content and comment text are stored exactly as written, apart from trimming whitespace around comments. **Escape or sanitise both when you render them as HTML.**