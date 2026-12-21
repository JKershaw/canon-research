```js
/**
 * The page frame: the chrome every page wears (rail, phone band, heading, way
 * back, footer, tab title, skip link).
 *
 * `renderFrame` draws signed-in pages, `renderPublicFrame` draws public ones.
 * The module also answers who is looking and which workspace the page is in,
 * read from the request being rendered (see `frameViewerContext`).
 *
 * The markup is matched as text by tests, stylesheets and browser scripts, so
 * attribute order and spacing are part of the behaviour.
 */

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

const PRODUCT_NAME = 'Harbour';
const ACCOUNT_HREF = '/account';
const ACCOUNT_LABEL = 'Your account';

const BASE_STYLESHEET = '/style.css';
const FRAME_STYLESHEET = '/frame.css';
const COMMON_SCRIPT = '/common.js';
const FRAME_SCRIPT = '/frame.js';

/** Settings areas the rail links to directly, for owners. */
export const SETUP_LINKS = Object.freeze([
  Object.freeze({ area: 'taking-work', hint: 'run queued work' }),
  Object.freeze({ area: 'agent-access', hint: 'keys for agents' }),
]);

// Fail at load, not on the first owner's page view.
for (const { area } of SETUP_LINKS) {
  if (!getArea(area)) {
    throw new Error(
      `SETUP_LINKS names the settings area "${area}", which is not in AREAS (lib/settings-areas.js)`,
    );
  }
}

const FOOTER_LINKS = Object.freeze([
  Object.freeze({ name: 'Library', href: '/library' }),
  Object.freeze({ name: 'Templates', href: '/templates' }),
  Object.freeze({ name: 'Privacy', href: '/privacy' }),
  Object.freeze({ name: 'Terms', href: '/terms' }),
  Object.freeze({ name: 'Source', href: PUBLIC_REPO_URL }),
]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const isNonEmptyString = (value) => typeof value === 'string' && value !== '';

const isOwner = (featureFlags) => featureFlags?.owner === true;

/** Joins the parts that exist, one per line. Never indents: content may hold <pre>. */
const lines = (...parts) => parts.filter(Boolean).join('\n');

/** An unescaped path inside a workspace. */
const workspacePath = (urlKey, rest = '') =>
  `/workspace/${encodeURIComponent(urlKey)}/${rest}`;

const withUrlKey = (workspaces) =>
  Array.isArray(workspaces) ? workspaces.filter((workspace) => workspace?.urlKey) : [];

/** The name of the workspace in the address, looked up in exactly this list. */
function labelIn(workspaces, urlKey) {
  const found = findWorkspaceByUrlKey(workspaces, urlKey);
  return found ? workspaceLabel(found, urlKey) : String(urlKey ?? '');
}

/** A caller's non-empty list wins; anything else falls back to the request's. */
const workspacesOrCurrent = (workspaces) =>
  Array.isArray(workspaces) && workspaces.length > 0 ? workspaces : currentFrameWorkspaces();

const scriptSrc = (script) => (typeof script === 'string' ? script : script?.module);

/** Drops empty entries and repeats, keeping the first of each. */
function uniqueScripts(scripts) {
  const seen = new Set();
  return (scripts ?? []).filter((script) => {
    const src = scriptSrc(script);
    if (!src) return false;
    const key = typeof script === 'string' ? `classic ${src}` : `module ${src}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** `/style.css` first and `/frame.css` last, wherever the page listed them. */
function frameStylesheets(stylesheets) {
  const own = (stylesheets ?? []).filter(
    (sheet) => sheet && sheet !== BASE_STYLESHEET && sheet !== FRAME_STYLESHEET,
  );
  return [BASE_STYLESHEET, ...new Set(own), FRAME_STYLESHEET];
}

function signedInScripts(scripts) {
  const own = uniqueScripts(scripts).filter(
    (script) => ![COMMON_SCRIPT, FRAME_SCRIPT].includes(scriptSrc(script)),
  );
  return [COMMON_SCRIPT, ...own, { module: FRAME_SCRIPT }];
}

// ---------------------------------------------------------------------------
// Who is looking, and where
// ---------------------------------------------------------------------------

const requestContext = new AsyncLocalStorage();

/**
 * Express middleware, mounted once after the session middleware. Holds the
 * request itself, not its session, so a session replaced mid-request is seen.
 */
export function frameViewerContext(req, res, next) {
  requestContext.run(req, () => next());
}

const currentSession = () => requestContext.getStore()?.session;

/** Whether the session is signed in and has an account. */
export function frameHasAccount(session) {
  return Boolean(session && isSignedIn(session) && isNonEmptyString(session.accountId));
}

/** `frameHasAccount` for the request being rendered. */
export function currentFrameHasAccount() {
  return frameHasAccount(currentSession());
}

/** Who is looking, from the session alone. */
export function frameViewer(session) {
  if (!session || !isSignedIn(session)) {
    return { signedIn: false, homeHref: null, workspaceName: null };
  }

  const email = session[ACCOUNT_EMAIL_FIELD];
  const emailPart = isNonEmptyString(email) ? { email } : {};
  const workspaces = withUrlKey(session.workspaces);

  if (workspaces.length === 0) {
    if (!frameHasAccount(session)) {
      return { signedIn: true, homeHref: null, workspaceName: null };
    }
    return {
      signedIn: true,
      homeHref: ACCOUNT_HREF,
      workspaceName: null,
      account: true,
      ...emailPart,
    };
  }

  const active =
    workspaces.find((workspace) => workspace.id === session.activeWorkspaceId) ?? workspaces[0];
  return {
    signedIn: true,
    homeHref: workspacePath(active.urlKey),
    workspaceName: workspaceLabel(active, active.urlKey),
    ...emailPart,
  };
}

/** `frameViewer` for the request being rendered; signed out outside a request. */
export function currentFrameViewer() {
  return frameViewer(currentSession());
}

/** The request's session workspaces that can be linked to. */
export function currentFrameWorkspaces() {
  return withUrlKey(currentSession()?.workspaces);
}

/** The label the frame draws for the workspace in the address. */
export function frameWorkspaceLabel({ urlKey, workspaces = [] } = {}) {
  return labelIn(workspacesOrCurrent(workspaces), urlKey);
}

/** The body attribute read by `ProxyToggle.isActive` in public/common.js. */
export function proxyActiveAttr(proxyDefault) {
  return `data-proxy-active="${proxyDefault !== false}"`;
}

// ---------------------------------------------------------------------------
// Counts: always drawn hidden at zero, filled and shown by public/common.js
// ---------------------------------------------------------------------------

function renderQuestionsCount(urlKey, testid) {
  const href = escapeHtml(workspacePath(urlKey, '#waiting-on-you'));
  return (
    `<a class="frame-count frame-count--needs-you rulings-badge hidden" data-rulings-badge data-url-key="${escapeHtml(urlKey)}" data-testid="${testid}" href="${href}" title="Open the questions waiting for you">` +
    '<span class="rulings-count">0 questions</span></a>'
  );
}

function renderQueueCount(urlKey) {
  return (
    `<span class="frame-count queue-count-badge hidden" data-queue-badge data-url-key="${escapeHtml(urlKey)}" data-testid="rail-queued">` +
    '<span class="queue-count">0</span> queued</span>'
  );
}

// ---------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------

function renderSwitchLink({ workspace, active, lit }) {
  const { urlKey } = workspace;
  // Keep the reader on the same place only if it exists for everyone there.
  const keepsPlace = Boolean(lit) && !isDrilled(lit.key) && Boolean(lit.who({}));
  const href = keepsPlace ? placeHref(lit, urlKey) : workspacePath(urlKey);
  return (
    `<li><a href="${escapeHtml(href)}" class="frame-menu__row" data-testid="rail-workspace-${escapeHtml(urlKey)}"${active ? ' aria-current="true"' : ''}>` +
    `<span class="frame-menu__mark" aria-hidden="true">${active ? '●' : '○'}</span>` +
    `${escapeHtml(workspaceLabel(workspace, urlKey))}</a></li>`
  );
}

function renderAccountLink({ email, account }) {
  const hasEmail = isNonEmptyString(email);
  if (!hasEmail && account !== true) return '';
  const inner = hasEmail
    ? `<span class="frame-workspace__label">Signed in as</span> <span class="frame-workspace__email" data-testid="rail-account-email">${escapeHtml(email)}</span>`
    : `<span class="frame-workspace__account">${ACCOUNT_LABEL}</span>`;
  return `<a class="frame-workspace__who" href="${ACCOUNT_HREF}" data-testid="rail-account" title="${ACCOUNT_LABEL}">${inner}</a>`;
}

function renderWorkspaceBlock({ urlKey, workspaces, lit, email, account }) {
  const listed = withUrlKey(workspaces);
  // By position, so entries sharing a urlKey never produce two active rows.
  const activeIndex = listed.indexOf(findWorkspaceByUrlKey(listed, urlKey));
  const switchRows = listed
    .map((workspace, index) => renderSwitchLink({ workspace, active: index === activeIndex, lit }))
    .join('');
  const addLink = renderAddWorkspaceLink({
    className: 'frame-menu__row frame-menu__add',
    testid: 'rail-workspace-add',
  });

  return lines(
    '<div class="frame-workspace">',
    '<button type="button" class="frame-workspace__toggle" id="frame-workspace-toggle" aria-expanded="false" aria-controls="frame-workspace-menu" data-testid="rail-workspace-toggle">' +
      `<span class="frame-workspace__label">Workspace</span> <span class="frame-workspace__name">${escapeHtml(labelIn(listed, urlKey))}</span></button>`,
    renderAccountLink({ email, account }),
    '<div class="frame-menu" id="frame-workspace-menu" hidden data-testid="rail-workspace-menu">',
    `<ul class="frame-menu__list" aria-label="Switch workspace">${switchRows}</ul>`,
    `<ul class="frame-menu__list" aria-label="Add a workspace"><li>${addLink}</li></ul>`,
    '</div>',
    '</div>',
  );
}

function renderSearchInput({ label, placeholder, value, testid }) {
  const valueAttr = value === undefined ? '' : ` value="${escapeHtml(value)}"`;
  return `<input type="search" name="q" class="frame-search__input" aria-label="${label}" placeholder="${placeholder}"${valueAttr} maxlength="${SEARCH_MAX_LENGTH}" autocomplete="off" data-testid="${testid}">`;
}

function renderRailSearch(urlKey, q) {
  const input = renderSearchInput({
    label: 'Search tasks',
    placeholder: 'Search tasks',
    value: String(q ?? ''),
    testid: 'rail-search-input',
  });
  return `<form class="frame-search" role="search" action="${escapeHtml(workspacePath(urlKey, 'search'))}" method="get" data-testid="rail-search">${input}</form>`;
}

function renderPlaceRow(place, { urlKey, owner, lit, current }) {
  const isLit = lit?.key === place.key;
  const key = escapeHtml(place.key);
  const ariaCurrent = isLit ? ` aria-current="${current ? 'page' : 'true'}"` : '';
  const queue = owner && place.key === 'dispatch' ? ` ${renderQueueCount(urlKey)}` : '';
  // A link cannot hold a link, so the questions count sits beside Home's.
  const questions =
    owner && place.key === 'home' ? renderQuestionsCount(urlKey, 'rail-questions') : '';
  return (
    '<li class="frame-rail__row">' +
    `<a href="${escapeHtml(placeHref(place, urlKey))}" class="frame-rail__item${isLit ? ' is-lit' : ''}" data-testid="rail-place-${key}" data-place="${key}"${ariaCurrent}>` +
    `<span class="frame-rail__label">${escapeHtml(place.label)}</span>${queue}</a>` +
    `${questions}</li>`
  );
}

function renderRailGroup({ key, label, rows, testid }) {
  const safeKey = escapeHtml(key);
  const titleId = `frame-group-${safeKey}`;
  return lines(
    `<div class="frame-rail__group" data-group="${safeKey}"${testid ? ` data-testid="${testid}"` : ''}>`,
    `<span class="frame-rail__group-title" id="${titleId}">${escapeHtml(label)}</span>`,
    `<ul class="frame-rail__list" aria-labelledby="${titleId}">${rows}</ul>`,
    '</div>',
  );
}

function renderSetupGroup(urlKey) {
  const rows = SETUP_LINKS.map(
    ({ area, hint }) =>
      '<li class="frame-rail__row">' +
      `<a href="${escapeHtml(settingsAreaUrl(urlKey, area))}" class="frame-rail__setup-item" data-testid="rail-setup-${escapeHtml(area)}">` +
      `<span class="frame-rail__label">${escapeHtml(getArea(area).label)}</span> <span class="frame-rail__hint">${escapeHtml(hint)}</span></a></li>`,
  ).join('');
  return renderRailGroup({ key: 'setup', label: 'Set up', rows, testid: 'rail-setup' });
}

/**
 * The rail alone. Uses only what it is given: no fallback to the request.
 * `lit` is a place object; `current` says whether it is the page itself.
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
  const owner = isOwner(featureFlags);
  const groups = railFor(featureFlags);
  const renderRows = (places) =>
    places.map((place) => renderPlaceRow(place, { urlKey, owner, lit, current })).join('');

  const placeGroups = groups
    .filter((group) => group.key !== 'settings' && group.places.length > 0)
    .map((group) =>
      renderRailGroup({ key: group.key, label: group.label, rows: renderRows(group.places) }),
    );
  const settingsPlaces = groups.find((group) => group.key === 'settings')?.places ?? [];

  return lines(
    '<nav class="frame-rail" id="frame-rail" aria-label="Places" data-testid="frame-rail">',
    '<div class="frame-rail__top">',
    renderWordmark({ context: 'rail', href: workspacePath(urlKey) }),
    renderWorkspaceBlock({ urlKey, workspaces, lit, email, account }),
    renderRailSearch(urlKey, q),
    '</div>',
    ...placeGroups,
    owner && renderSetupGroup(urlKey),
    '<div class="frame-rail__foot">',
    `<ul class="frame-rail__list" aria-label="Settings">${renderRows(settingsPlaces)}</ul>`,
    '<div class="frame-rail__status">',
    renderAiStatus(openRouterSource, urlKey),
    featureFlags?.feedbackWidget === true && renderFeedbackTrigger(),
    '</div>',
    '</div>',
    '</nav>',
  );
}

// ---------------------------------------------------------------------------
// Parts shared by both frames
// ---------------------------------------------------------------------------

const SKIP_LINK =
  '<a class="frame-skip" href="#main" data-testid="frame-skip">Skip to the page</a>';

function renderWayBack({ href, label, className = 'frame-back' }) {
  return `<a class="${className}" href="${escapeHtml(href)}" data-testid="frame-back">← ${escapeHtml(label)}</a>`;
}

/** The column both frames share: main, then the footer. */
function renderFramePage({ mainAttrs, parts, deployInfo }) {
  const extra = mainAttrs ? ` ${mainAttrs.trim()}` : '';
  return lines(
    '<div class="frame-page">',
    `<main id="main" class="frame-main" tabindex="-1" data-testid="frame-main"${extra}>`,
    ...parts,
    '</main>',
    renderFrameFooter(deployInfo),
    '</div>',
  );
}

/** The footer: the same on every page, with no link marked as current. */
export function renderFrameFooter(deployInfo = {}) {
  const links = FOOTER_LINKS.map(
    ({ name, href }) =>
      `<a href="${escapeHtml(href)}" class="frame-footer__link" data-testid="frame-footer-${name.toLowerCase()}">${name}</a>`,
  ).join(' · ');
  const hasStamp = Boolean(deployInfo?.version || deployInfo?.commit);
  return lines(
    '<footer class="frame-footer" data-testid="frame-footer">',
    `<nav class="frame-footer__links" aria-label="About ${PRODUCT_NAME}">${links}</nav>`,
    hasStamp &&
      `<span class="frame-footer__stamp" data-testid="frame-footer-stamp">${renderDeployInfo(deployInfo)}</span>`,
    '</footer>',
  );
}

// ---------------------------------------------------------------------------
// Signed-in frame
// ---------------------------------------------------------------------------

function renderBandFind(urlKey) {
  const input = renderSearchInput({
    label: 'Filter tasks on Home',
    placeholder: 'Filter tasks',
    testid: 'frame-band-search-input',
  });
  return `<form class="frame-band__find" role="search" action="${escapeHtml(workspacePath(urlKey, 'search'))}" method="get" hidden data-testid="frame-band-find">${input}</form>`;
}

/** The phone band. Always in the markup; CSS decides when it shows. */
function renderBand({ urlKey, name, where, owner, isHome }) {
  return lines(
    '<header class="frame-band" data-testid="frame-band">',
    '<button type="button" class="frame-band__menu" aria-label="Open the menu" aria-controls="frame-rail" aria-expanded="false" data-testid="frame-band-menu">☰</button>',
    `<span class="frame-band__name" data-testid="frame-band-name">${escapeHtml(name)}</span>`,
    `<span class="frame-band__where" data-testid="frame-band-workspace">${escapeHtml(where)}</span>`,
    owner && renderQuestionsCount(urlKey, 'band-questions'),
    `<a class="frame-band__search" href="${escapeHtml(workspacePath(urlKey, 'search'))}" data-testid="frame-band-search">Search</a>`,
    isHome && renderBandFind(urlKey),
    '</header>',
  );
}

/** The complete document for a signed-in page. */
export function renderFrame({
  place,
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
  const page = placeFor(place);
  if (!page) {
    throw new Error(`renderFrame: ${JSON.stringify(place)} is not in lib/places.js`);
  }
  if (!urlKey) {
    throw new Error(
      'renderFrame: a signed-in page needs its urlKey (renderPublicFrame draws the public frame)',
    );
  }

  const name = title || page.label;
  const knownWorkspaces = workspacesOrCurrent(workspaces);
  const where = labelIn(knownWorkspaces, urlKey);
  const lit = litPlaceFor(place, { from, flags: featureFlags }) ?? null;
  const current = lit?.key === page.key;

  const body = lines(
    SKIP_LINK,
    '<div class="frame" data-testid="frame">',
    renderBand({
      urlKey,
      name,
      where,
      owner: isOwner(featureFlags),
      isHome: page.key === 'home',
    }),
    renderRail({
      urlKey,
      workspaces: knownWorkspaces,
      featureFlags,
      openRouterSource,
      lit,
      current,
      q,
      email: viewer?.email ?? null,
      account,
    }),
    '<div class="frame-scrim" data-testid="frame-scrim" hidden></div>',
    renderFramePage({
      mainAttrs,
      deployInfo,
      parts: [
        lit && !current && renderWayBack({ href: placeHref(lit, urlKey), label: lit.label }),
        renderPageHeader({ title: name, subtitle, subtitleHtml, headerClass: 'frame-head' }),
        filters,
        content,
      ],
    }),
    '</div>',
    renderFeedbackMount(urlKey, featureFlags, dispatchDefaults),
  );

  return renderPage({
    title: escapeHtml(`${name} · ${where}`),
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: ['frame-body', bodyClass].filter(Boolean).join(' '),
    bodyAttrs: [`data-place="${escapeHtml(page.key)}"`, bodyAttrs?.trim()]
      .filter(Boolean)
      .join(' '),
    headExtra,
    htmlComment,
    embeddedData,
    scripts: signedInScripts(scripts),
    content: body,
  });
}

// ---------------------------------------------------------------------------
// Public frame
// ---------------------------------------------------------------------------

function renderWho({ email, workspaceName }) {
  const parts = [];
  if (isNonEmptyString(email)) {
    parts.push(
      `<span class="frame-who__email" data-testid="frame-who-email">${escapeHtml(email)}</span>`,
    );
  }
  if (workspaceName) {
    parts.push(
      `<span class="frame-who__workspace" data-testid="frame-who-workspace">${escapeHtml(workspaceName)}</span>`,
    );
  }
  if (parts.length === 0) return '';
  return `<span class="frame-who" data-testid="frame-who">${parts.join(' · ')}</span>`;
}

function renderSignedInActions(viewer) {
  const label = viewer.account ? ACCOUNT_LABEL : 'Open your workspace';
  return lines(
    renderWho(viewer),
    `<a class="frame-public__action" href="${escapeHtml(viewer.homeHref)}" data-testid="frame-open-workspace">${label}</a>`,
    renderActionControl({
      href: '/logout',
      label: SIGN_OUT_LABEL,
      className: 'frame-public__action frame-public__button',
      attrs: `title="${escapeHtml(SIGN_OUT_NOTE)}" data-testid="frame-sign-out"`,
    }),
  );
}

function defaultPublicBack(viewer, hasHome) {
  if (!hasHome) return { href: '/', label: PRODUCT_NAME };
  return { href: viewer.homeHref, label: viewer.account ? ACCOUNT_LABEL : 'Home' };
}

function renderPublicBand({ viewer, back, signIn }) {
  // Signed in with nowhere to go gets the signed-out band.
  const hasHome = viewer?.signedIn === true && Boolean(viewer.homeHref);
  const { href, label } = back ?? defaultPublicBack(viewer, hasHome);
  const actions = hasHome
    ? renderSignedInActions(viewer)
    : (signIn ??
      '<a class="frame-public__action" href="/" data-testid="frame-sign-in">Sign in</a>');

  return lines(
    '<header class="frame-public" data-testid="frame-public-band">',
    renderWordmark({ context: 'rail', href: hasHome ? viewer.homeHref : '/' }),
    renderWayBack({ href, label, className: 'frame-back frame-public__back' }),
    `<span class="frame-public__actions">${actions}</span>`,
    '</header>',
  );
}

/** The complete document for a public or signed-out page. */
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
  if (!title) {
    throw new Error('renderPublicFrame: a page needs its name');
  }

  const body = lines(
    SKIP_LINK,
    '<div class="frame frame--public" data-testid="frame">',
    renderPublicBand({ viewer, back, signIn }),
    renderFramePage({
      deployInfo,
      parts: [
        renderPageHeader({ title, subtitle, subtitleHtml, headerClass: 'frame-head' }),
        content,
      ],
    }),
    '</div>',
  );

  return renderPage({
    title: escapeHtml(`${title} · ${PRODUCT_NAME}`),
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: ['frame-body frame-body--public', bodyClass].filter(Boolean).join(' '),
    headExtra,
    embeddedData,
    followSystemTheme,
    scripts: uniqueScripts(scripts),
    content: body,
  });
}
```

I haven't run this. I had no way to execute code or read the project here, so run your existing frame tests before merging.

Where the definition left something open, I chose:

- **Workspaces without a `urlKey`:** these are left out of the switch list, since they have no address to link to.
- **Empty titles:** an empty or null `title` in `renderFrame` falls back to the registry label, the same as a missing one.
- **Empty `signIn`:** passing `signIn: ''` counts as given, so a login page can use it to drop the sign-in link.
- **Duplicate `/frame.js`:** if a page lists `/frame.js` itself, that copy is dropped so it loads only once, last.
- **Empty rail groups:** a group with no places is skipped, so there is no title above an empty list.