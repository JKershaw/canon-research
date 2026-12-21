## Surface

This module draws the page frame: the chrome every page wears (rail, phone band, heading, way back, footer, tab title, skip link). There is one renderer for signed-in pages and one for public pages. It also owns who is looking and which workspace the page is in, read from the request being rendered. All renderers return HTML strings.

### Exports

- `renderFrame(opts) → string`: the complete document for a signed-in page. Options:
  - `place` (required): a key from the places registry.
  - `title`: the page name. Defaults to the registry label.
  - `subtitle` (escaped), `subtitleHtml` (raw).
  - `from`: a task page's parent, `'home'` or `'backlog'`.
  - `urlKey` (required).
  - `workspaces = []`, `featureFlags = {}`, `openRouterSource = null`, `deployInfo = {}`, `dispatchDefaults = {}`.
  - `filters = ''` (raw HTML line), `q = ''` (search text echoed in the rail), `content = ''` (raw body).
  - `stylesheets = []`, `scripts = []` (strings or `{module: string}`).
  - `bodyClass`, `bodyAttrs` (raw), `headExtra`, `htmlComment`, `embeddedData` (`{globalVar, value}`), `mainAttrs = ''` (raw attributes on `<main>`).
  - `viewer` (defaults to `currentFrameViewer()`), `account` (boolean, defaults to `currentFrameHasAccount()`).
- `renderPublicFrame(opts) → string`: the complete document for a public or signed-out page. Options:
  - `title` (required), `subtitle`, `subtitleHtml`.
  - `viewer` (defaults to `currentFrameViewer()`).
  - `back` (`{href, label}`), `signIn` (raw HTML replacing the default sign-in link).
  - `deployInfo` (defaults to `getDeployInfo()`).
  - `content = ''`, `stylesheets = []`, `scripts = []`, `bodyClass`, `headExtra`, `followSystemTheme = false`, `embeddedData`.
- `renderRail({ urlKey, workspaces = [], featureFlags = {}, openRouterSource = null, lit = null, current = false, q = '', email = null, account = false } = {}) → string`: the rail alone. `lit` is a place object, and `current` says whether the lit place is the page itself.
- `renderFrameFooter(deployInfo = {}) → string`: the footer.
- `SETUP_LINKS`: a frozen array of frozen `{ area, hint }`, in order: `taking-work` / `run queued work`, then `agent-access` / `keys for agents`.
- `proxyActiveAttr(proxyDefault) → string`: the body attribute `data-proxy-active="true"` or `data-proxy-active="false"`, read by `ProxyToggle.isActive` in `public/common.js`.
- `frameViewer(session) → { signedIn, homeHref, workspaceName, account?, email? }`: who is looking, from the session alone.
- `frameViewerContext(req, res, next)`: Express middleware, mounted once after the session middleware. It makes `req` available to everything rendered during that request, including across async work.
- `currentFrameViewer()`: `frameViewer` for the current request's session.
- `frameHasAccount(session) → boolean`: whether the session is signed in and has a non-empty string `accountId`.
- `currentFrameHasAccount() → boolean`: the same for the current request.
- `currentFrameWorkspaces() → Array`: the current request's session workspaces that have a `urlKey`, or `[]`.
- `frameWorkspaceLabel({ urlKey, workspaces = [] } = {}) → string`: the label the frame draws for the workspace in the address.

### Reads from outside

Session fields: `workspaces` (entries with `id`, `urlKey` and a name), `activeWorkspaceId`, `accountId`, and the field named by `ACCOUNT_EMAIL_FIELD`. Request context uses `AsyncLocalStorage` from `node:async_hooks`. The module writes nothing.

### Imports from the project

- `../utils/html.js`: `escapeHtml(text)`.
- `./page.js`: `renderPage({ title, stylesheets, bodyClass, bodyAttrs, headExtra, htmlComment, embeddedData, followSystemTheme, scripts, content })` builds the document. `title` is passed already escaped.
- `./post-only.js`: `renderActionControl({ href, label, className, attrs })` draws the sign-out control. `attrs` is a raw attribute string, so values in it are passed already escaped.
- `./sign-out.js`: `SIGN_OUT_LABEL` and `SIGN_OUT_NOTE` (used as its `title`).
- `./page-header.js`: `renderPageHeader({ title, subtitle, subtitleHtml, headerClass })` draws the h1 and subtitle. Pass `headerClass` `frame-head` and an unescaped title.
- `./wordmark.js`: `renderWordmark({ context, href })`, with context `'rail'` in both frames.
- `./footer.js`: `renderDeployInfo(deployInfo)`, `renderAiStatus(openRouterSource, urlKey)`, `renderFeedbackMount(urlKey, featureFlags, dispatchDefaults)`.
- `./navbar.js`: `renderFeedbackTrigger()`.
- `./add-workspace.js`: `renderAddWorkspaceLink({ className, testid })`.
- `../workspace-lookup.js`: `findWorkspaceByUrlKey(list, urlKey)`, and `workspaceLabel(workspace, fallbackUrlKey)`, which gives the name, else the urlKey.
- `../public-routes.js`: `isSignedIn(session)`.
- `../session-codec.js`: `ACCOUNT_EMAIL_FIELD`.
- `../places.js`:
  - `placeFor(key)` returns a place or nothing.
  - `litPlaceFor(key, { from, flags })` returns the place to light, or nothing.
  - `placeHref(place, urlKey)`.
  - `railFor(featureFlags)` returns groups of `{ key, label, places }`.
  - `isDrilled(key)`.
  - A place has `key`, `label`, `path` and `who(flags)`.
- `../settings-areas.js`: `getArea(id)` (use its `label`), `settingsAreaUrl(urlKey, id)`.
- `../home-rows.js`: `SEARCH_MAX_LENGTH`.
- `../deploy-info.js`: `getDeployInfo()`.
- `../public-repo.js`: `PUBLIC_REPO_URL`.

## Rules

**Errors**

- `renderFrame` throws for an unknown place: `renderFrame: <place as JSON> is not in lib/places.js`.
- `renderFrame` throws without a `urlKey`: `renderFrame: a signed-in page needs its urlKey (renderPublicFrame draws the public frame)`. The place is checked first.
- `renderPublicFrame` throws without a title: `renderPublicFrame: a page needs its name`.
- Loading the module throws if a `SETUP_LINKS` area is unknown: `SETUP_LINKS names the settings area "<area>", which is not in AREAS (lib/settings-areas.js)`.

**Viewer and workspace**

- `frameViewer` for a session that is not signed in returns exactly `{ signedIn: false, homeHref: null, workspaceName: null }`. Outside a request the viewer is this one.
- Signed in with no workspace that has a `urlKey`, but with an `accountId`: `homeHref` is `/account`, `workspaceName` is null, `account` is true, plus `email` if known.
- Signed in with neither workspace nor account: `signedIn` true, `homeHref` and `workspaceName` null, and no other keys, even if an email is present.
- Signed in with workspaces: use the one whose `id` matches `activeWorkspaceId`, else the first. `homeHref` is `/workspace/<encoded urlKey>/` and `workspaceName` is its workspace label. `account` is not set here.
- `email` is present only when it is a non-empty string; otherwise the key is absent.
- `frameHasAccount` is deliberately separate; do not add its answer to the `frameViewer` result.
- A non-empty `workspaces` list passed by a caller wins; an empty or non-array one falls back to the request's list. This applies to `renderFrame` and `frameWorkspaceLabel`. `renderRail` uses only what it is given.
- The tab title, workspace button and phone band all use the same label for the workspace in the address. If it is not in the list, the label is the `urlKey`.
- `proxyActiveAttr` is `false` only for an explicit `false`; unset or anything else is `true`.

**Titles, sheets and scripts**

- The tab title is `<Page> · <Workspace label>` in the signed-in frame and `<Page> · Harbour` in the public one.
- Both frames put `/style.css` first, the page's sheets next and `/frame.css` last, without duplicates.
- Signed-in scripts are `/common.js` first, then the page's own (any `/common.js` among them dropped), then `{ module: '/frame.js' }` last. Public pages get only their own scripts, de-duplicated, with neither of those added.
- Body classes start with `frame-body` (signed in) or `frame-body frame-body--public` (public), then the page's `bodyClass`.
- The signed-in body has `data-place="<place key>"` before the caller's `bodyAttrs`.

**Exact markup**

- The markup is matched as text, so attribute order and the spacing described here are part of the behaviour. Classes, ids, `data-testid` and other attributes named in these rules are also relied on by stylesheets and browser scripts, so keep them exact. The order in which other rules mention attributes is not the order to write them in; this section gives that.
- Attributes are separated by one space, on one line, with double-quoted values. `hidden`, `data-rulings-badge` and `data-queue-badge` are written bare, with no value.
- Unless listed below, an element writes `class` first, then its other attributes, with `data-testid` last. For example, the skip link, the way back, the band's `Search` link and the public action links are `class`, `href`, `data-testid`.
- Attribute order for the rest (leave out any that do not apply):
  - rail `nav`: `class`, `id`, `aria-label`, `data-testid`;
  - rail group: `class`, `data-group`, `data-testid` (only Set up has a testid);
  - place link: `href`, `class`, `data-testid`, `data-place`, `aria-current`;
  - Set up link and footer link: `href`, `class`, `data-testid`;
  - questions count: `class`, `data-rulings-badge`, `data-url-key`, `data-testid`, `href`, `title`;
  - queue count: `class`, `data-queue-badge`, `data-url-key`, `data-testid`;
  - workspace toggle: `type="button"`, `class`, `id`, `aria-expanded`, `aria-controls`, `data-testid`;
  - workspace menu: `class`, `id`, `hidden`, `data-testid`;
  - switch link: `href`, `class`, `data-testid`, `aria-current`;
  - account link: `class`, `href`, `data-testid`, `title`;
  - both search forms: `class`, `role`, `action`, `method="get"`, `hidden` (band form only), `data-testid`;
  - both search inputs: `type="search"`, `name`, `class`, `aria-label`, `placeholder`, `value` (rail only), `maxlength`, `autocomplete`, `data-testid`;
  - phone band button: `type="button"`, `class`, `aria-label`, `aria-controls`, `aria-expanded`, `data-testid`;
  - scrim: `class`, `data-testid`, `hidden`;
  - `<main>`: `id`, `class`, `tabindex`, `data-testid`, then `mainAttrs`;
  - sign-out `attrs`: `title`, then `data-testid`.
- Lists have no whitespace between the `ul` tags and their rows, between rows, or between an `li` and what it holds. The questions count follows the Home link directly, and the switch link's mark is followed directly by the workspace label.
- Exactly one space separates these pairs: a place's label and the queue count, a Set up label and its hint, `Workspace` and the workspace name, `Signed in as` and the email.

**Document structure**

- The content starts with a link `Skip to the page` to `#main` (class and testid `frame-skip`).
- Next comes a div of class `frame` (public: `frame frame--public`), testid `frame`. Signed in, it holds in order: band, rail, a hidden div (class and testid `frame-scrim`), then a div `frame-page` with main and footer. In public it holds the public band, then `frame-page`.
- The feedback mount follows the signed-in frame div, always called whatever the flags are. The public frame has none.
- `<main>` has id `main`, class and testid `frame-main`, `tabindex="-1"`, then any `mainAttrs`. It holds, in order: way back, page header, filters if any, content.

**Way back and lit place**

- The page is current when the lit place's key equals the page's key. If not current and something is lit, `<main>` starts with a link `← <lit label>` to the lit place (class and testid `frame-back`). This includes a gated page the rail does not show. With nothing lit, there is no way back.
- The lit rail item carries `aria-current="page"` when it is the page itself and `aria-current="true"` when it is the parent. No other place item carries it.

**Rail**

- The rail is a `nav` with class, id and testid `frame-rail` and `aria-label="Places"`. In order: a div `frame-rail__top` (wordmark linking to `/workspace/<urlKey>/`, workspace block, search form), the place groups except the one keyed `settings`, the Set up group, then a div `frame-rail__foot`.
- The foot holds a `frame-rail__list` list with `aria-label="Settings"` containing the `settings` group's items and no visible title. After it, a div `frame-rail__status` holds the AI status and then the feedback trigger, the trigger only when `featureFlags.feedbackWidget` is exactly `true`.
- Each titled group is a div `frame-rail__group` with `data-group="<key>"`, a title span `frame-rail__group-title` with id `frame-group-<key>`, and a `frame-rail__list` list labelled by that id.
- Each item is an `li` `frame-rail__row` holding a link of class `frame-rail__item` (plus `is-lit` when lit), testid `rail-place-<key>`, `data-place="<key>"`, with its label in a span `frame-rail__label`.
- Everything owner-only (Set up group, questions counts, queue count) needs `featureFlags.owner` to be exactly `true`. None of it, nor any other part of the rail, may depend on the state of any key.
- The Set up group has key `setup`, title `Set up`, testid `rail-setup`. Its rows are also `li` `frame-rail__row`, and link to the settings areas with class `frame-rail__setup-item` and testid `rail-setup-<area>`: the area's own label in a span `frame-rail__label`, then the hint in a span `frame-rail__hint`. They are not places, so they never carry `data-place`, `aria-current` or the class `frame-rail__item`.

**Counts**

- Counts are always drawn hidden (class `hidden`) with a zero value; `public/common.js` fills and shows every copy.
- The questions count is a link with classes `frame-count frame-count--needs-you rulings-badge hidden`, attributes `data-rulings-badge` and `data-url-key`, href `/workspace/<urlKey>/#waiting-on-you`, title `Open the questions waiting for you`, and inner span `rulings-count` reading `0 questions`. Its testid is `rail-questions` in the rail and `band-questions` in the band.
- In the rail, the questions count sits beside the `home` item in the same row, not inside its link.
- The queue count sits inside the `dispatch` item's link, after the label. It is a span with classes `frame-count queue-count-badge hidden`, attributes `data-queue-badge` and `data-url-key`, testid `rail-queued`, containing a span `queue-count` with `0`, then ` queued`.

**Workspace block**

- It is a div `frame-workspace` holding the toggle button, the account link, then the menu.
- The button has id `frame-workspace-toggle`, class `frame-workspace__toggle`, testid `rail-workspace-toggle`, `aria-expanded="false"`, `aria-controls="frame-workspace-menu"`. It reads `Workspace` (span `frame-workspace__label`) then the workspace label (span `frame-workspace__name`).
- The menu is a hidden div with id `frame-workspace-menu`, class `frame-menu`, testid `rail-workspace-menu`. It has two `frame-menu__list` lists, with `aria-label` `Switch workspace` and `Add a workspace`.
- The switch list shows every workspace, including the active one, as links of class `frame-menu__row`, testid `rail-workspace-<urlKey>`, each in a plain `li` with no attributes. Each starts with an `aria-hidden="true"` span `frame-menu__mark`: `●` for the active one, `○` for others. The active one has `aria-current="true"`.
- At most one workspace is active: the single entry `findWorkspaceByUrlKey` returns. When several entries share the same `urlKey`, all are listed but only that one is marked.
- A switch link keeps the lit place's path only when that place is not drilled-in and `who({})` is truthy, meaning everyone can reach it. Otherwise it goes to `/workspace/<urlKey>/`.
- The add list holds exactly one add-workspace link, in a plain `li` with no attributes, with class `frame-menu__row frame-menu__add` and testid `rail-workspace-add`. The menu never offers removal, one row per tracker, or any list or count of workspaces needing reconnection.
- The account link goes to `/account`, with class `frame-workspace__who`, testid `rail-account`, title `Your account`. It is drawn when there is an email or `account` is true, and never depends on owner.
- With an email, the account link reads `Signed in as` (span `frame-workspace__label`) then the email (span `frame-workspace__email`, testid `rail-account-email`). Without one it reads `Your account` (span `frame-workspace__account`).

**Search**

- The rail search is a GET form to `/workspace/<urlKey>/search` with `role="search"`, class `frame-search`, testid `rail-search`. Its search input is named `q`, with class `frame-search__input`, testid `rail-search-input`, `aria-label` and placeholder `Search tasks`, value `q`, max length `SEARCH_MAX_LENGTH`, autocomplete off.
- On the `home` place only, the phone band ends with a second form to the same address, drawn hidden: `role="search"`, class `frame-band__find`, testid `frame-band-find`. Its input matches the rail's except for testid `frame-band-search-input`, `aria-label` `Filter tasks on Home`, placeholder `Filter tasks`, and no value.

**Phone band**

- The band is always in the markup; CSS decides when it shows. It is a `header` with class and testid `frame-band`, holding in order:
  - a button `☰`: class `frame-band__menu`, testid `frame-band-menu`, `aria-label` `Open the menu`, `aria-controls="frame-rail"`, `aria-expanded="false"`;
  - the page name: span `frame-band__name`, testid `frame-band-name`;
  - the workspace label: span `frame-band__where`, testid `frame-band-workspace`;
  - the questions count, for owners;
  - a link `Search` to the search page: class `frame-band__search`, testid `frame-band-search`.

**Public frame**

- The band is a `header` of class `frame-public`, testid `frame-public-band`: wordmark, way back, then a span `frame-public__actions`. The way back is in the band (class `frame-back frame-public__back`, testid `frame-back`), never in `<main>`.
- A viewer counts as signed in here only when `signedIn` is `true` and there is a `homeHref`. Someone signed in with no home sees the signed-out band.
- The wordmark links to the viewer's `homeHref` when signed in, else `/`.
- The way back is the caller's `back` if given. Otherwise it is `← Harbour` to `/` when signed out, or, signed in, `homeHref` labelled `Home`, or `Your account` when `viewer.account` is set.
- Signed out, the action is `signIn` if given, else a link `Sign in` to `/` (class `frame-public__action`, testid `frame-sign-in`).
- Signed in, `signIn` is ignored. The actions are who-and-where, then a link to `homeHref` (class `frame-public__action`, testid `frame-open-workspace`) reading `Open your workspace`, or `Your account` when `viewer.account` is set, then sign-out.
- Sign-out is on every signed-in public page, error pages included. It uses href `/logout`, label `SIGN_OUT_LABEL`, class `frame-public__action frame-public__button`, and the extra attributes `title` (the HTML-escaped `SIGN_OUT_NOTE`) then testid `frame-sign-out`, in that order.
- Who-and-where is a span with class and testid `frame-who` holding the email (class `frame-who__email`, testid `frame-who-email`) and the workspace name (class `frame-who__workspace`, testid `frame-who-workspace`), joined by ` · `. Each appears only when known; with neither, nothing is drawn.

**Footer**

- The footer is identical on every page and marks no link as current. It is a `footer` with class and testid `frame-footer`, containing a `nav` of class `frame-footer__links` with `aria-label="About Harbour"`.
- Its links, in order and joined by ` · `: Library `/library`, Templates `/templates`, Privacy `/privacy`, Terms `/terms`, Source `PUBLIC_REPO_URL`. Each has class `frame-footer__link` and testid `frame-footer-<lowercase name>`.
- After the nav, a span `frame-footer__stamp` (testid `frame-footer-stamp`) wraps the deploy info, only when `deployInfo` has a `version` or a `commit`.
- `renderFrame` does not look up deploy info itself, so a caller passing none gets no stamp. `renderPublicFrame` does look it up, and passing `{}` suppresses the stamp.

## Causes

- missing: The workspace menu failure (`Cannot read properties of null`) most likely comes from attribute order or list spacing in the menu markup. The definition gave neither, and the failure output does not show which one it was.
- missing: The rail search form and Home's hidden band form had their attributes in a different order. The definition listed the attributes but never said that order mattered or what it was.
- missing: The questions and queue count failures, including the badge wording one, come from the unstated attribute order on the questions link (`data-testid` directly before `href`).
- missing: The two sign-out failures (the public band and the shared error pages) fit the unstated order of `title` before `data-testid`. The definition also did not say that the note must be escaped before it is passed on. The output is cut off before the control, so either could be the trigger.
- missing: With duplicate `urlKey`s, two workspaces were marked active. The definition did not say that only the single looked-up entry is active.
- missing: All eight "exactly one add control" failures come from line breaks around the list row. The definition did not say that lists contain no whitespace around their rows.
- missing: The two Set up link failures (the keyless owner's group and the areas' own labels) fit the unstated attribute order on those links, `href`, `class`, `data-testid`.
- unclear: All the "the page has a rail" failures, across key states, owner and member, and the Home re-render, come from the `nav` being written with `id` before `class`. The definition said "id, class and testid", which could fairly be read as the order to write them in.