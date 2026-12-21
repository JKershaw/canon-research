I haven't run this, and three points rest on assumptions about modules I couldn't see:

- **`attrs` in `renderActionControl`:** I pass it as a raw attribute string. If `post-only.js` expects an object, change that one call in `renderSignOut`.
- **Untitled groups:** if `railFor` returns a group with no `label`, it is drawn without the title span or `aria-labelledby`.
- **Switch list:** workspaces with no `urlKey` are skipped because they have no address to link to.

```js
// lib/components/frame.js
//
// The page frame: the chrome every page wears. renderFrame draws signed-in
// pages and renderPublicFrame draws public ones. This module also answers who
// is looking and which workspace the page is in, read from the request being
// rendered. It writes nothing.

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

const SITE_NAME = 'Harbour';
const ACCOUNT_HREF = '/account';

const BASE_SHEET = '/style.css';
const FRAME_SHEET = '/frame.css';
const COMMON_SCRIPT = '/common.js';
const FRAME_SCRIPT = '/frame.js';

/** The settings areas the rail's Set up group links to, in order. */
export const SETUP_LINKS = Object.freeze([
  Object.freeze({ area: 'taking-work', hint: 'run queued work' }),
  Object.freeze({ area: 'agent-access', hint: 'keys for agents' }),
]);

// Fail at load rather than draw a link to a settings area that does not exist.
for (const { area } of SETUP_LINKS) {
  if (!getArea(area)) {
    throw new Error(
      `SETUP_LINKS names the settings area "${area}", which is not in AREAS (lib/settings-areas.js)`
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

const isNonEmptyString = (value) => typeof value === 'string' && value.length > 0;

const joinPresent = (parts, separator) => parts.filter(Boolean).join(separator);

const workspaceHome = (urlKey) => `/workspace/${encodeURIComponent(urlKey)}/`;

const searchHref = (urlKey) => `${workspaceHome(urlKey)}search`;

const withUrlKey = (list) =>
  Array.isArray(list) ? list.filter((workspace) => workspace?.urlKey) : [];

const isOwner = (featureFlags) => featureFlags?.owner === true;

/** The label for the workspace in the address, from the given list only. */
function labelFrom(list, urlKey) {
  if (!urlKey) return '';
  const workspace = findWorkspaceByUrlKey(list, urlKey);
  return workspace ? workspaceLabel(workspace, urlKey) : String(urlKey);
}

/** A non-empty list from the caller wins; otherwise use the request's list. */
function resolveWorkspaces(workspaces) {
  return Array.isArray(workspaces) && workspaces.length > 0
    ? workspaces
    : currentFrameWorkspaces();
}

// ---------------------------------------------------------------------------
// Who is looking, and where
// ---------------------------------------------------------------------------

const requestContext = new AsyncLocalStorage();

/** Express middleware: mount once, after the session middleware. */
export function frameViewerContext(req, res, next) {
  requestContext.run(req, () => next());
}

// The session is read at render time, so changes made while handling the
// request (signing in, signing out) are seen.
const currentSession = () => requestContext.getStore()?.session;

const sessionIsSignedIn = (session) => Boolean(session && isSignedIn(session));

/** Whether the session is signed in and belongs to an account. */
export function frameHasAccount(session) {
  return sessionIsSignedIn(session) && isNonEmptyString(session.accountId);
}

/** Who is looking, from the session alone. */
export function frameViewer(session) {
  if (!sessionIsSignedIn(session)) {
    return { signedIn: false, homeHref: null, workspaceName: null };
  }

  const email = session[ACCOUNT_EMAIL_FIELD];
  const known = isNonEmptyString(email) ? { email } : {};
  const workspaces = withUrlKey(session.workspaces);

  if (workspaces.length > 0) {
    const active =
      workspaces.find((workspace) => workspace.id === session.activeWorkspaceId) ?? workspaces[0];
    return {
      signedIn: true,
      homeHref: workspaceHome(active.urlKey),
      workspaceName: workspaceLabel(active, active.urlKey),
      ...known,
    };
  }

  if (frameHasAccount(session)) {
    return {
      signedIn: true,
      homeHref: ACCOUNT_HREF,
      workspaceName: null,
      account: true,
      ...known,
    };
  }

  return { signedIn: true, homeHref: null, workspaceName: null };
}

/** frameViewer for the request being rendered; signed out outside a request. */
export function currentFrameViewer() {
  return frameViewer(currentSession());
}

/** frameHasAccount for the request being rendered. */
export function currentFrameHasAccount() {
  return frameHasAccount(currentSession());
}

/** The current session's workspaces that have an address, or []. */
export function currentFrameWorkspaces() {
  return withUrlKey(currentSession()?.workspaces);
}

/** The label the frame draws for the workspace in the address. */
export function frameWorkspaceLabel({ urlKey, workspaces = [] } = {}) {
  return labelFrom(resolveWorkspaces(workspaces), urlKey);
}

/**
 * The body attribute ProxyToggle.isActive (public/common.js) reads. Only an
 * explicit false turns the proxy off.
 */
export function proxyActiveAttr(proxyDefault) {
  return `data-proxy-active="${proxyDefault !== false}"`;
}

// ---------------------------------------------------------------------------
// Sheets and scripts
// ---------------------------------------------------------------------------

function frameStylesheets(sheets) {
  const own = (sheets ?? []).filter((sheet) => sheet !== FRAME_SHEET);
  return [...new Set([BASE_SHEET, ...own, FRAME_SHEET])];
}

const scriptSrc = (script) => (typeof script === 'string' ? script : script?.module);

function uniqueScripts(scripts) {
  const seen = new Set();
  return (scripts ?? []).filter((script) => {
    const src = scriptSrc(script);
    if (!src) return false;
    const key = `${typeof script === 'string' ? 'classic' : 'module'}:${src}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function signedInScripts(scripts) {
  const own = uniqueScripts(scripts).filter(
    (script) => ![COMMON_SCRIPT, FRAME_SCRIPT].includes(scriptSrc(script))
  );
  return [COMMON_SCRIPT, ...own, { module: FRAME_SCRIPT }];
}

// ---------------------------------------------------------------------------
// Pieces both frames share
// ---------------------------------------------------------------------------

const SKIP_LINK =
  '<a class="frame-skip" href="#main" data-testid="frame-skip">Skip to the page</a>';

function renderBackLink({ href, label, className = 'frame-back' }) {
  return `<a class="${className}" href="${escapeHtml(href)}" data-testid="frame-back">← ${escapeHtml(label)}</a>`;
}

function renderMain({
  back = '',
  title,
  subtitle,
  subtitleHtml,
  filters = '',
  content = '',
  mainAttrs = '',
}) {
  const header = renderPageHeader({ title, subtitle, subtitleHtml, headerClass: 'frame-head' });
  const attrs = mainAttrs ? ` ${mainAttrs}` : '';
  return `<main id="main" class="frame-main" data-testid="frame-main" tabindex="-1"${attrs}>
${joinPresent([back, header, filters, content], '\n')}
</main>`;
}

/** The footer: the same on every page, with no link marked as current. */
export function renderFrameFooter(deployInfo = {}) {
  const links = FOOTER_LINKS.map(
    ({ name, href }) =>
      `<a class="frame-footer__link" href="${escapeHtml(href)}" data-testid="frame-footer-${name.toLowerCase()}">${name}</a>`
  ).join(' · ');
  const stamp =
    deployInfo?.version || deployInfo?.commit
      ? `\n<span class="frame-footer__stamp" data-testid="frame-footer-stamp">${renderDeployInfo(deployInfo)}</span>`
      : '';
  return `<footer class="frame-footer" data-testid="frame-footer">
<nav class="frame-footer__links" aria-label="About Harbour">${links}</nav>${stamp}
</footer>`;
}

// ---------------------------------------------------------------------------
// Counts: always drawn hidden at zero. public/common.js fills every copy.
// ---------------------------------------------------------------------------

function renderQuestionsCount(urlKey, testid) {
  const href = `${workspaceHome(urlKey)}#waiting-on-you`;
  return `<a class="frame-count frame-count--needs-you rulings-badge hidden" href="${escapeHtml(href)}" data-rulings-badge data-url-key="${escapeHtml(urlKey)}" data-testid="${testid}" title="Open the questions waiting for you"><span class="rulings-count">0 questions</span></a>`;
}

function renderQueueCount(urlKey) {
  return `<span class="frame-count queue-count-badge hidden" data-queue-badge data-url-key="${escapeHtml(urlKey)}" data-testid="rail-queued"><span class="queue-count">0</span> queued</span>`;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/** The search input. Leave `value` undefined to draw no value attribute. */
function renderSearchInput({ testid, label, placeholder, value }) {
  const valueAttr = value === undefined ? '' : ` value="${escapeHtml(value)}"`;
  return `<input type="search" name="q" class="frame-search__input" data-testid="${testid}" aria-label="${label}" placeholder="${placeholder}"${valueAttr} maxlength="${SEARCH_MAX_LENGTH}" autocomplete="off">`;
}

function renderRailSearch(urlKey, q) {
  const input = renderSearchInput({
    testid: 'rail-search-input',
    label: 'Search tasks',
    placeholder: 'Search tasks',
    value: String(q ?? ''),
  });
  return `<form class="frame-search" role="search" method="get" action="${escapeHtml(searchHref(urlKey))}" data-testid="rail-search">${input}</form>`;
}

function renderBandFind(urlKey) {
  const input = renderSearchInput({
    testid: 'frame-band-search-input',
    label: 'Filter tasks on Home',
    placeholder: 'Filter tasks',
  });
  return `<form class="frame-band__find" role="search" method="get" action="${escapeHtml(searchHref(urlKey))}" data-testid="frame-band-find" hidden>${input}</form>`;
}

// ---------------------------------------------------------------------------
// Workspace block
// ---------------------------------------------------------------------------

/**
 * Where switching workspace lands. The lit place is kept only when it is not
 * drilled-in and everyone can reach it: this viewer's flags say nothing about
 * what they can open in another workspace.
 */
function switchHref(lit, urlKey) {
  const keepsPlace = lit && !isDrilled(lit.key) && lit.who({});
  return keepsPlace ? placeHref(lit, urlKey) : workspaceHome(urlKey);
}

function renderSwitchRow(workspace, { active, lit }) {
  const { urlKey } = workspace;
  const currentAttr = active ? ' aria-current="true"' : '';
  const mark = `<span class="frame-menu__mark" aria-hidden="true">${active ? '●' : '○'}</span>`;
  return `<li><a class="frame-menu__row" href="${escapeHtml(switchHref(lit, urlKey))}" data-testid="rail-workspace-${escapeHtml(urlKey)}"${currentAttr}>${mark} ${escapeHtml(workspaceLabel(workspace, urlKey))}</a></li>`;
}

function renderAccountLink({ email, account }) {
  const hasEmail = isNonEmptyString(email);
  if (!hasEmail && account !== true) return '';
  const body = hasEmail
    ? `<span class="frame-workspace__label">Signed in as</span> <span class="frame-workspace__email" data-testid="rail-account-email">${escapeHtml(email)}</span>`
    : '<span class="frame-workspace__account">Your account</span>';
  return `<a class="frame-workspace__who" href="${ACCOUNT_HREF}" data-testid="rail-account" title="Your account">${body}</a>`;
}

function renderWorkspaceBlock({ urlKey, workspaces, lit, email, account }) {
  const activeKey = findWorkspaceByUrlKey(workspaces, urlKey)?.urlKey;
  const rows = workspaces
    .map((workspace) => renderSwitchRow(workspace, { active: workspace.urlKey === activeKey, lit }))
    .join('\n');
  const addLink = renderAddWorkspaceLink({
    className: 'frame-menu__row frame-menu__add',
    testid: 'rail-workspace-add',
  });

  const toggle = `<button type="button" id="frame-workspace-toggle" class="frame-workspace__toggle" data-testid="rail-workspace-toggle" aria-expanded="false" aria-controls="frame-workspace-menu"><span class="frame-workspace__label">Workspace</span> <span class="frame-workspace__name">${escapeHtml(labelFrom(workspaces, urlKey))}</span></button>`;
  const menu = `<div id="frame-workspace-menu" class="frame-menu" data-testid="rail-workspace-menu" hidden>
<ul class="frame-menu__list" aria-label="Switch workspace">
${rows}
</ul>
<ul class="frame-menu__list" aria-label="Add a workspace">
<li>${addLink}</li>
</ul>
</div>`;

  return `<div class="frame-workspace">
${joinPresent([toggle, renderAccountLink({ email, account }), menu], '\n')}
</div>`;
}

// ---------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------

function renderPlaceItem(place, { urlKey, owner, lit, current }) {
  const isLit = lit?.key === place.key;
  const className = isLit ? 'frame-rail__item is-lit' : 'frame-rail__item';
  const currentAttr = isLit ? ` aria-current="${current ? 'page' : 'true'}"` : '';
  const key = escapeHtml(place.key);
  const queued = owner && place.key === 'dispatch' ? ` ${renderQueueCount(urlKey)}` : '';
  // The questions count is itself a link, so it sits beside the item's link.
  const questions =
    owner && place.key === 'home' ? ` ${renderQuestionsCount(urlKey, 'rail-questions')}` : '';
  return `<li class="frame-rail__row"><a class="${className}" href="${escapeHtml(placeHref(place, urlKey))}" data-testid="rail-place-${key}" data-place="${key}"${currentAttr}><span class="frame-rail__label">${escapeHtml(place.label)}</span>${queued}</a>${questions}</li>`;
}

function renderRailGroup({ key, label, rows, testid }) {
  const safeKey = escapeHtml(key);
  const titleId = `frame-group-${safeKey}`;
  const testidAttr = testid ? ` data-testid="${testid}"` : '';
  const title = label
    ? `<span class="frame-rail__group-title" id="${titleId}">${escapeHtml(label)}</span>\n`
    : '';
  const labelledBy = label ? ` aria-labelledby="${titleId}"` : '';
  return `<div class="frame-rail__group" data-group="${safeKey}"${testidAttr}>
${title}<ul class="frame-rail__list"${labelledBy}>
${rows.join('\n')}
</ul>
</div>`;
}

function renderSetupGroup(urlKey) {
  const rows = SETUP_LINKS.map(
    ({ area, hint }) =>
      `<li class="frame-rail__row"><a class="frame-rail__setup-item" href="${escapeHtml(settingsAreaUrl(urlKey, area))}" data-testid="rail-setup-${area}"><span class="frame-rail__label">${escapeHtml(getArea(area).label)}</span> <span class="frame-rail__hint">${escapeHtml(hint)}</span></a></li>`
  );
  return renderRailGroup({ key: 'setup', label: 'Set up', rows, testid: 'rail-setup' });
}

/**
 * The rail alone, drawn only from what it is given. `lit` is the place to
 * light; `current` says whether that place is the page itself or its parent.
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
  const reachable = withUrlKey(workspaces);
  const groups = railFor(featureFlags);
  const drawItems = (places) =>
    places.map((place) => renderPlaceItem(place, { urlKey, owner, lit, current }));

  const top = `<div class="frame-rail__top">
${renderWordmark({ context: 'rail', href: workspaceHome(urlKey) })}
${renderWorkspaceBlock({ urlKey, workspaces: reachable, lit, email, account })}
${renderRailSearch(urlKey, q)}
</div>`;

  const placeGroups = groups
    .filter((group) => group.key !== 'settings')
    .map(({ key, label, places }) => renderRailGroup({ key, label, rows: drawItems(places) }));

  const settingsPlaces = groups.find((group) => group.key === 'settings')?.places ?? [];
  const status = joinPresent(
    [
      renderAiStatus(openRouterSource, urlKey),
      featureFlags?.feedbackWidget === true && renderFeedbackTrigger(),
    ],
    '\n'
  );
  const foot = `<div class="frame-rail__foot">
<ul class="frame-rail__list" aria-label="Settings">
${drawItems(settingsPlaces).join('\n')}
</ul>
<div class="frame-rail__status">${status}</div>
</div>`;

  return `<nav id="frame-rail" class="frame-rail" data-testid="frame-rail" aria-label="Places">
${joinPresent([top, ...placeGroups, owner && renderSetupGroup(urlKey), foot], '\n')}
</nav>`;
}

// ---------------------------------------------------------------------------
// Signed-in frame
// ---------------------------------------------------------------------------

/** The phone band: always in the markup; CSS decides when it shows. */
function renderBand({ urlKey, title, label, owner, isHome }) {
  const parts = [
    '<button type="button" class="frame-band__menu" data-testid="frame-band-menu" aria-label="Open the menu" aria-controls="frame-rail" aria-expanded="false">☰</button>',
    `<span class="frame-band__name" data-testid="frame-band-name">${escapeHtml(title)}</span>`,
    `<span class="frame-band__where" data-testid="frame-band-workspace">${escapeHtml(label)}</span>`,
    owner && renderQuestionsCount(urlKey, 'band-questions'),
    `<a class="frame-band__search" href="${escapeHtml(searchHref(urlKey))}" data-testid="frame-band-search">Search</a>`,
    isHome && renderBandFind(urlKey),
  ];
  return `<header class="frame-band" data-testid="frame-band">
${joinPresent(parts, '\n')}
</header>`;
}

/** The complete document for a signed-in page. */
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
  if (!place) {
    throw new Error(`renderFrame: ${JSON.stringify(placeKey)} is not in lib/places.js`);
  }
  if (!urlKey) {
    throw new Error(
      'renderFrame: a signed-in page needs its urlKey (renderPublicFrame draws the public frame)'
    );
  }

  const pageTitle = title || place.label;
  const knownWorkspaces = resolveWorkspaces(workspaces);
  const label = labelFrom(knownWorkspaces, urlKey);
  const lit = litPlaceFor(placeKey, { from, flags: featureFlags }) ?? null;
  const current = lit?.key === place.key;

  const band = renderBand({
    urlKey,
    title: pageTitle,
    label,
    owner: isOwner(featureFlags),
    isHome: place.key === 'home',
  });
  const rail = renderRail({
    urlKey,
    workspaces: knownWorkspaces,
    featureFlags,
    openRouterSource,
    lit,
    current,
    q,
    email: viewer?.email ?? null,
    account,
  });
  const main = renderMain({
    back: lit && !current ? renderBackLink({ href: placeHref(lit, urlKey), label: lit.label }) : '',
    title: pageTitle,
    subtitle,
    subtitleHtml,
    filters,
    content,
    mainAttrs,
  });

  return renderPage({
    title: escapeHtml(`${pageTitle} · ${label}`),
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: joinPresent(['frame-body', bodyClass], ' '),
    bodyAttrs: joinPresent([`data-place="${escapeHtml(place.key)}"`, bodyAttrs], ' '),
    headExtra,
    htmlComment,
    embeddedData,
    scripts: signedInScripts(scripts),
    content: `${SKIP_LINK}
<div class="frame" data-testid="frame">
${band}
${rail}
<div class="frame-scrim" data-testid="frame-scrim" hidden></div>
<div class="frame-page">
${main}
${renderFrameFooter(deployInfo)}
</div>
</div>
${renderFeedbackMount(urlKey, featureFlags, dispatchDefaults)}`,
  });
}

// ---------------------------------------------------------------------------
// Public frame
// ---------------------------------------------------------------------------

function renderWho({ email, workspaceName }) {
  const parts = [
    email &&
      `<span class="frame-who__email" data-testid="frame-who-email">${escapeHtml(email)}</span>`,
    workspaceName &&
      `<span class="frame-who__workspace" data-testid="frame-who-workspace">${escapeHtml(workspaceName)}</span>`,
  ];
  const who = joinPresent(parts, ' · ');
  return who ? `<span class="frame-who" data-testid="frame-who">${who}</span>` : '';
}

function renderSignOut() {
  return renderActionControl({
    href: '/logout',
    label: SIGN_OUT_LABEL,
    className: 'frame-public__action frame-public__button',
    attrs: `data-testid="frame-sign-out" title="${escapeHtml(SIGN_OUT_NOTE)}"`,
  });
}

function renderPublicBand({ viewer, back, signIn }) {
  // Someone signed in with no home has nowhere to be sent, so they get the
  // signed-out band.
  const signedIn = viewer?.signedIn === true && Boolean(viewer.homeHref);

  let homeHref;
  let defaultBack;
  let actions;
  if (signedIn) {
    homeHref = viewer.homeHref;
    defaultBack = { href: homeHref, label: viewer.account ? 'Your account' : 'Home' };
    const openLabel = viewer.account ? 'Your account' : 'Open your workspace';
    actions = joinPresent(
      [
        renderWho(viewer),
        `<a class="frame-public__action" href="${escapeHtml(homeHref)}" data-testid="frame-open-workspace">${openLabel}</a>`,
        renderSignOut(),
      ],
      '\n'
    );
  } else {
    homeHref = '/';
    defaultBack = { href: '/', label: SITE_NAME };
    actions =
      signIn ??
      '<a class="frame-public__action" href="/" data-testid="frame-sign-in">Sign in</a>';
  }

  const { href, label } = back ?? defaultBack;
  return `<header class="frame-public" data-testid="frame-public-band">
${renderWordmark({ context: 'rail', href: homeHref })}
${renderBackLink({ href, label, className: 'frame-back frame-public__back' })}
<span class="frame-public__actions">${actions}</span>
</header>`;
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

  return renderPage({
    title: escapeHtml(`${title} · ${SITE_NAME}`),
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: joinPresent(['frame-body frame-body--public', bodyClass], ' '),
    headExtra,
    embeddedData,
    followSystemTheme,
    scripts: uniqueScripts(scripts),
    content: `${SKIP_LINK}
<div class="frame frame--public" data-testid="frame">
${renderPublicBand({ viewer, back, signIn })}
<div class="frame-page">
${renderMain({ title, subtitle, subtitleHtml, content })}
${renderFrameFooter(deployInfo)}
</div>
</div>`,
  });
}
```