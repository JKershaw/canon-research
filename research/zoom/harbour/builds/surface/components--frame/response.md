```js
// lib/components/frame.js
//
// The page frame: the chrome every page wears. That is the rail, the phone
// band, the heading, the way back, the footer, the tab title and the skip link.
//
//   renderFrame        signed-in pages
//   renderPublicFrame  public and signed-out pages
//
// This module also answers who is looking and which workspaces they have, read
// from the request being rendered. It only ever reads the session.
//
// Options documented as raw HTML are inserted as given, and callers must escape
// them. Everything else is escaped here or by the component that draws it.

import { AsyncLocalStorage } from 'node:async_hooks';

import { escapeHtml } from '../utils/html.js';
import { renderPage } from './page.js';
import { renderActionControl } from './post-only.js';
import { SIGN_OUT_LABEL, SIGN_OUT_NOTE } from './sign-out.js';
import { renderPageHeader } from './page-header.js';
import { renderWordmark } from './wordmark.js';
import { renderDeployInfo, renderAiStatus, renderFeedbackMount } from './footer.js';
import { renderFeedbackTrigger } from './navbar.js';
import { renderAddWorkspaceLink } from './add-workspace.js';
import { findWorkspaceByUrlKey, workspaceLabel } from '../workspace-lookup.js';
import { isSignedIn } from '../public-routes.js';
import { ACCOUNT_EMAIL_FIELD } from '../session-codec.js';
import { placeFor, litPlaceFor, placeHref, railFor, isDrilled } from '../places.js';
import { getArea, settingsAreaUrl } from '../settings-areas.js';
import { SEARCH_MAX_LENGTH } from '../home-rows.js';
import { getDeployInfo } from '../deploy-info.js';
import { PUBLIC_REPO_URL } from '../public-repo.js';

const SIGN_IN_HREF = '/login';
const SIGN_OUT_HREF = '/logout';
const PUBLIC_HOME_HREF = '/';

const MAIN_ID = 'main';
const RAIL_ID = 'frame-rail';

/** Settings areas the rail links to directly, in the order it draws them. */
export const SETUP_LINKS = Object.freeze([
  Object.freeze({ area: 'taking-work', hint: 'run queued work' }),
  Object.freeze({ area: 'agent-access', hint: 'keys for agents' }),
]);

// ---------------------------------------------------------------------------
// Who is looking
// ---------------------------------------------------------------------------

// Holds the request, not its session: a handler may regenerate the session
// partway through, and the frame should see the one in force when it renders.
const requestStore = new AsyncLocalStorage();

/**
 * Express middleware. Mount once, after the session middleware.
 */
export function frameViewerContext(req, res, next) {
  requestStore.run(req, () => next());
}

function currentSession() {
  return requestStore.getStore()?.session ?? null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function addressableWorkspaces(workspaces) {
  return Array.isArray(workspaces) ? workspaces.filter((workspace) => workspace?.urlKey) : [];
}

function homeHrefFor(urlKey) {
  return placeHref(placeFor('home'), urlKey);
}

/**
 * Who is looking, from the session alone.
 *
 * @returns {{signedIn: boolean, homeHref: string, workspaceName: string|null,
 *   account?: boolean, email?: string}}
 */
export function frameViewer(session) {
  if (!session || !isSignedIn(session)) {
    return { signedIn: false, homeHref: PUBLIC_HOME_HREF, workspaceName: null };
  }

  const workspaces = addressableWorkspaces(session.workspaces);
  const active =
    workspaces.find((workspace) => workspace.id === session.activeWorkspaceId) ?? workspaces[0];

  const viewer = {
    signedIn: true,
    homeHref: active ? homeHrefFor(active.urlKey) : PUBLIC_HOME_HREF,
    workspaceName: active ? workspaceLabel(active, active.urlKey) : null,
  };

  if (frameHasAccount(session)) viewer.account = true;

  const email = session[ACCOUNT_EMAIL_FIELD];
  if (isNonEmptyString(email)) viewer.email = email;

  return viewer;
}

/** `frameViewer` for the request being rendered. Signed out when there is none. */
export function currentFrameViewer() {
  return frameViewer(currentSession());
}

/** Whether the session is signed in and tied to an account. */
export function frameHasAccount(session) {
  return Boolean(session && isSignedIn(session) && isNonEmptyString(session.accountId));
}

/** `frameHasAccount` for the request being rendered. */
export function currentFrameHasAccount() {
  return frameHasAccount(currentSession());
}

/** The current session's workspaces that have an address. */
export function currentFrameWorkspaces() {
  return addressableWorkspaces(currentSession()?.workspaces);
}

/** The label the frame draws for the workspace in the address. */
export function frameWorkspaceLabel({ urlKey, workspaces = [] } = {}) {
  const workspace = findWorkspaceByUrlKey(workspaces ?? [], urlKey);
  return workspaceLabel(workspace ?? {}, urlKey) ?? '';
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

function joinLines(...parts) {
  return parts.filter(Boolean).join('\n');
}

function joinClasses(...names) {
  return names.filter(Boolean).join(' ');
}

function renderSkipLink() {
  return `<a class="skip-link" href="#${MAIN_ID}">Skip to content</a>`;
}

function renderWayBack({ href, label }) {
  return `<a class="frame-back" href="${escapeHtml(href)}" data-testid="frame-back"><span aria-hidden="true">←</span> ${escapeHtml(label)}</a>`;
}

function renderSignOut(className) {
  return renderActionControl({
    href: SIGN_OUT_HREF,
    label: SIGN_OUT_LABEL,
    className,
    attrs: `title="${escapeHtml(SIGN_OUT_NOTE)}"`,
  });
}

// tabindex lets the skip link move focus here, not just the scroll position.
function renderMain(body, attrs = '') {
  const extra = attrs ? ` ${attrs.trim()}` : '';
  return `<main id="${MAIN_ID}" class="frame-main" tabindex="-1"${extra}>
${body}
</main>`;
}

/**
 * The body attribute `ProxyToggle.isActive` reads in public/common.js.
 */
export function proxyActiveAttr(proxyDefault) {
  return `data-proxy-active="${proxyDefault ? 'true' : 'false'}"`;
}

/** The footer both frames share. */
export function renderFrameFooter(deployInfo = {}) {
  return `<footer class="frame-foot" data-testid="frame-footer">
${joinLines(
  renderDeployInfo(deployInfo ?? {}),
  `<a class="frame-foot-link" href="${escapeHtml(PUBLIC_REPO_URL)}" rel="noopener">Source</a>`,
)}
</footer>`;
}

// ---------------------------------------------------------------------------
// The rail
// ---------------------------------------------------------------------------

function renderRailLink({ href, label, hint, ariaCurrent, testid }) {
  const className = joinClasses('rail-link', ariaCurrent && 'is-lit');
  const currentAttr = ariaCurrent ? ` aria-current="${ariaCurrent}"` : '';
  const hintHtml = isNonEmptyString(hint)
    ? ` <span class="rail-hint">${escapeHtml(hint)}</span>`
    : '';
  return `<li><a class="${className}" href="${escapeHtml(href)}"${currentAttr} data-testid="${escapeHtml(testid)}"><span class="rail-label">${escapeHtml(label)}</span>${hintHtml}</a></li>`;
}

function renderRailGroup({ key, label, items }) {
  if (items.length === 0) return '';
  const headingId = `rail-group-${escapeHtml(key)}`;
  const heading = label ? `<p class="rail-heading" id="${headingId}">${escapeHtml(label)}</p>` : '';
  const labelledBy = label ? ` aria-labelledby="${headingId}"` : '';
  return `<div class="rail-group">
${joinLines(heading, `<ul class="rail-list"${labelledBy}>`, ...items, '</ul>')}
</div>`;
}

function renderRailPlaces({ urlKey, featureFlags, lit, current }) {
  return railFor(featureFlags).map((group) =>
    renderRailGroup({
      key: group.key,
      label: group.label,
      items: group.places.map((place) => {
        const isLit = lit?.key === place.key;
        return renderRailLink({
          href: placeHref(place, urlKey),
          label: place.label,
          hint: place.who(featureFlags),
          // "page" is only true of the page itself. A parent lit on behalf of
          // a page beneath it is current in the weaker sense.
          ariaCurrent: isLit ? (current ? 'page' : 'true') : null,
          testid: `rail-${place.key}`,
        });
      }),
    }),
  );
}

function renderRailSetup(urlKey) {
  return renderRailGroup({
    key: 'setup',
    label: 'Setup',
    items: SETUP_LINKS.map(({ area, hint }) =>
      renderRailLink({
        href: settingsAreaUrl(urlKey, area),
        label: getArea(area).label,
        hint,
        testid: `rail-setup-${area}`,
      }),
    ),
  });
}

function renderRailWorkspace({ urlKey, workspaces, account }) {
  const label = escapeHtml(frameWorkspaceLabel({ urlKey, workspaces }));
  const here = findWorkspaceByUrlKey(workspaces, urlKey);
  const others = addressableWorkspaces(workspaces).filter((workspace) => workspace !== here);

  // With nowhere to switch to and nothing to add, a menu would open on nothing.
  if (others.length === 0 && !account) {
    return `<p class="rail-workspace" data-testid="rail-workspace">${label}</p>`;
  }

  const items = others.map(
    (workspace) =>
      `<li><a class="rail-workspace-link" href="${escapeHtml(homeHrefFor(workspace.urlKey))}">${escapeHtml(workspaceLabel(workspace, workspace.urlKey))}</a></li>`,
  );
  const addLink = account
    ? renderAddWorkspaceLink({ className: 'rail-workspace-add', testid: 'rail-add-workspace' })
    : '';

  return `<details class="rail-workspace" data-testid="rail-workspace">
<summary><span class="visually-hidden">Workspace: </span>${label}</summary>
${joinLines(
  items.length > 0 && `<ul class="rail-workspace-list" aria-label="Switch workspace">\n${items.join('\n')}\n</ul>`,
  addLink,
)}
</details>`;
}

function renderRailSearch({ urlKey, q }) {
  // A repeated ?q= reaches us as an array, so only echo a real string.
  const text = typeof q === 'string' ? q.slice(0, SEARCH_MAX_LENGTH) : '';
  return `<form class="rail-search" role="search" method="get" action="${escapeHtml(homeHrefFor(urlKey))}">
<input class="rail-search-input" type="search" name="q" value="${escapeHtml(text)}" maxlength="${SEARCH_MAX_LENGTH}" placeholder="Search" aria-label="Search" autocomplete="off" data-testid="rail-search">
</form>`;
}

/**
 * The rail alone.
 *
 * @param {object} opts
 * @param {object|null} opts.lit - the place to light
 * @param {boolean} opts.current - whether the lit place is the page itself
 * @param {boolean} opts.account - whether the viewer can add workspaces
 */
export function renderRail({
  urlKey,
  workspaces = [],
  featureFlags = {},
  openRouterSource = null,
  lit = null,
  current = false,
  q = '',
  email = null,
  account = false,
} = {}) {
  const list = workspaces ?? [];
  const flags = featureFlags ?? {};

  const emailHtml = isNonEmptyString(email)
    ? `<p class="rail-email" title="${escapeHtml(email)}" data-testid="rail-email">${escapeHtml(email)}</p>`
    : '';

  return `<aside class="rail" id="${RAIL_ID}" aria-label="Workspace" tabindex="-1" data-testid="rail">
<div class="rail-top">
${renderWordmark({ context: 'rail', href: homeHrefFor(urlKey) })}
<a class="rail-close" href="#${MAIN_ID}">Close menu</a>
</div>
${renderRailWorkspace({ urlKey, workspaces: list, account })}
${renderRailSearch({ urlKey, q })}
<nav class="rail-nav" aria-label="Main">
${joinLines(
  ...renderRailPlaces({ urlKey, featureFlags: flags, lit, current }),
  renderRailSetup(urlKey),
)}
</nav>
<div class="rail-foot">
${joinLines(
  renderAiStatus(openRouterSource, urlKey),
  renderFeedbackTrigger(),
  emailHtml,
  renderSignOut('rail-sign-out'),
)}
</div>
</aside>`;
}

// The band stands in for the rail on a phone. Its menu control is a plain link
// to the rail, so it works before, or without, any script.
function renderPhoneBand({ urlKey, workspaces }) {
  return `<header class="frame-band" data-testid="frame-band">
<a class="frame-band-home" href="${escapeHtml(homeHrefFor(urlKey))}">${escapeHtml(frameWorkspaceLabel({ urlKey, workspaces }))}</a>
<a class="frame-band-menu" href="#${RAIL_ID}" data-testid="frame-menu">Menu</a>
</header>`;
}

// ---------------------------------------------------------------------------
// Signed-in pages
// ---------------------------------------------------------------------------

/**
 * The complete document for a signed-in page.
 *
 * Raw HTML options: subtitleHtml, filters, content, bodyAttrs, headExtra,
 * mainAttrs. `mainAttrs` must not repeat id, class or tabindex.
 */
export function renderFrame({
  place: placeKey,
  title,
  subtitle,
  subtitleHtml,
  from,
  urlKey,
  workspaces = [],
  featureFlags = {},
  openRouterSource = null,
  deployInfo = {},
  dispatchDefaults = {},
  filters = '',
  q = '',
  content = '',
  stylesheets = [],
  scripts = [],
  bodyClass,
  bodyAttrs,
  headExtra,
  htmlComment,
  embeddedData,
  mainAttrs = '',
  viewer = currentFrameViewer(),
  account = currentFrameHasAccount(),
} = {}) {
  const place = placeFor(placeKey);
  if (!place) throw new Error(`renderFrame: unknown place "${placeKey}"`);
  if (!urlKey) throw new Error('renderFrame: urlKey is required');

  const flags = featureFlags ?? {};
  const pageTitle = title || place.label;
  const lit = litPlaceFor(placeKey, { from, flags }) ?? null;

  // A drilled page always gets a way back, even when nothing in the rail is lit.
  const parent = isDrilled(placeKey) ? (lit ?? placeFor('home')) : null;
  const wayBack =
    parent && parent.key !== place.key
      ? renderWayBack({ href: placeHref(parent, urlKey), label: parent.label })
      : '';

  const main = renderMain(
    joinLines(
      wayBack,
      renderPageHeader({ title: pageTitle, subtitle, subtitleHtml, headerClass: 'frame-head' }),
      filters && `<div class="frame-filters">${filters}</div>`,
      content,
    ),
    mainAttrs,
  );

  const body = joinLines(
    renderSkipLink(),
    '<div class="frame">',
    renderPhoneBand({ urlKey, workspaces }),
    renderRail({
      urlKey,
      workspaces,
      featureFlags: flags,
      openRouterSource,
      lit,
      current: lit?.key === place.key,
      q,
      email: viewer?.email ?? null,
      account,
    }),
    '<div class="frame-body">',
    main,
    renderFrameFooter(deployInfo),
    '</div>',
    '</div>',
    renderFeedbackMount(urlKey, flags, dispatchDefaults),
  );

  return renderPage({
    title: escapeHtml(`${pageTitle} · ${frameWorkspaceLabel({ urlKey, workspaces })}`),
    stylesheets,
    bodyClass: joinClasses('has-frame', bodyClass),
    bodyAttrs,
    headExtra,
    htmlComment,
    embeddedData,
    scripts,
    content: body,
  });
}

// ---------------------------------------------------------------------------
// Public pages
// ---------------------------------------------------------------------------

function renderPublicViewer({ viewer, signIn }) {
  if (viewer?.signedIn) {
    const label = viewer.workspaceName ? `Go to ${viewer.workspaceName}` : 'Go to home';
    return joinLines(
      `<a class="public-home" href="${escapeHtml(viewer.homeHref)}" data-testid="public-home">${escapeHtml(label)}</a>`,
      renderSignOut('public-sign-out'),
    );
  }
  // An empty string is a deliberate "no sign-in link here", so only fall back
  // to the default when nothing was passed.
  return (
    signIn ??
    `<a class="public-sign-in" href="${SIGN_IN_HREF}" data-testid="public-sign-in">Sign in</a>`
  );
}

/**
 * The complete document for a public or signed-out page.
 *
 * Raw HTML options: subtitleHtml, signIn, content, headExtra.
 */
export function renderPublicFrame({
  title,
  subtitle,
  subtitleHtml,
  viewer = currentFrameViewer(),
  back,
  signIn,
  deployInfo = getDeployInfo(),
  content = '',
  stylesheets = [],
  scripts = [],
  bodyClass,
  headExtra,
  followSystemTheme = false,
  embeddedData,
} = {}) {
  if (!title) throw new Error('renderPublicFrame: title is required');

  const main = renderMain(
    joinLines(
      back && renderWayBack(back),
      renderPageHeader({ title, subtitle, subtitleHtml, headerClass: 'frame-head' }),
      content,
    ),
  );

  const body = joinLines(
    renderSkipLink(),
    '<div class="frame frame-public">',
    '<header class="public-band" data-testid="public-band">',
    renderWordmark({ context: 'rail', href: viewer?.homeHref ?? PUBLIC_HOME_HREF }),
    '<div class="public-viewer">',
    renderPublicViewer({ viewer, signIn }),
    '</div>',
    '</header>',
    '<div class="frame-body">',
    main,
    renderFrameFooter(deployInfo),
    '</div>',
    '</div>',
  );

  return renderPage({
    title: escapeHtml(title),
    stylesheets,
    bodyClass: joinClasses('has-frame', 'has-public-frame', bodyClass),
    headExtra,
    embeddedData,
    followSystemTheme,
    scripts,
    content: body,
  });
}
```

I haven't run this. The definition left these points open, so check them against the project:

- **Sign-in and sign-out paths:** I assumed `/login` and `/logout`. Both are constants at the top of the file.
- **`renderActionControl` attributes:** I pass `attrs` as a raw attribute string. If it expects an object, change `renderSignOut`.
- **`place.who(flags)`:** I draw it as the muted hint beside the place's label, and skip it if it isn't a non-empty string.
- **`account` in the rail:** it controls whether "add workspace" appears. Sign-out always shows.
- **Search:** it submits `q` by GET to the home place.
- **Tab title:** signed-in pages use `Page · Workspace`, and public pages use the title alone. I left the product name out because the definition doesn't give it.
- **CSS and test hooks:** the class names, ids and `data-testid` values are my own, so match them to your stylesheet and tests. The phone "Menu" control is a plain link to `#frame-rail`, meant to be styled with `:target`, so it needs no script.
- **Errors:** `renderFrame` throws on an unknown `place` or missing `urlKey`, and `renderPublicFrame` throws on a missing `title`.