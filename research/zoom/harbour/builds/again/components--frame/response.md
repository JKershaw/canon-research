I haven't run this against the project. Two assumptions about imports need checking:

- **`renderActionControl`:** I pass `attrs` as a raw attribute string, matching how `bodyAttrs` and `mainAttrs` work. If it expects an object, change the one call in `renderSignOut`.
- **`renderPageHeader`:** I assume it escapes `title` and `subtitle` itself.

```js
// lib/components/frame.js
//
// The page frame: the chrome every page wears. renderFrame draws signed-in
// pages, renderPublicFrame draws public and signed-out ones. This module also
// answers who is looking and which workspace the page is in, read from the
// request being rendered. It writes nothing.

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
const SETTINGS_GROUP = 'settings';

const BASE_STYLESHEET = '/style.css';
const FRAME_STYLESHEET = '/frame.css';
const COMMON_SCRIPT = '/common.js';
const FRAME_SCRIPT = '/frame.js';

/** The settings areas an owner needs to get work running, in rail order. */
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
  ['Library', '/library'],
  ['Templates', '/templates'],
  ['Privacy', '/privacy'],
  ['Terms', '/terms'],
  ['Source', PUBLIC_REPO_URL],
]);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const esc = (value) => escapeHtml(String(value ?? ''));

const isText = (value) => typeof value === 'string' && value !== '';

const isOwner = (featureFlags) => featureFlags?.owner === true;

const workspaceHome = (urlKey) => `/workspace/${encodeURIComponent(urlKey)}/`;

const searchHref = (urlKey) => `${workspaceHome(urlKey)}search`;

/** Raw attributes as a suffix for an opening tag, with its leading space. */
function attrSuffix(raw) {
  const attrs = String(raw ?? '').trim();
  return attrs ? ` ${attrs}` : '';
}

function joinClasses(...names) {
  return names.filter(Boolean).join(' ');
}

/** The entries that can be linked to: those with a urlKey. */
function addressable(workspaces) {
  return Array.isArray(workspaces) ? workspaces.filter((workspace) => workspace?.urlKey) : [];
}

/** A caller's non-empty list wins; otherwise the request's own. */
function resolveWorkspaces(workspaces) {
  return Array.isArray(workspaces) && workspaces.length > 0
    ? addressable(workspaces)
    : currentFrameWorkspaces();
}

/** The label for a urlKey within exactly this list. */
function labelWithin(list, urlKey) {
  const workspace = findWorkspaceByUrlKey(list, urlKey);
  return workspace ? workspaceLabel(workspace, urlKey) : (urlKey ?? '');
}

function frameStylesheets(stylesheets) {
  const own = (stylesheets ?? []).filter((sheet) => sheet !== FRAME_STYLESHEET);
  return [...new Set([BASE_STYLESHEET, ...own, FRAME_STYLESHEET])];
}

const scriptSrc = (script) => (typeof script === 'string' ? script : script?.module);

function uniqueScripts(scripts) {
  const seen = new Set();
  return (scripts ?? []).filter((script) => {
    const key = `${typeof script === 'string' ? 'classic' : 'module'}:${scriptSrc(script)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function signedInScripts(scripts) {
  const own = uniqueScripts(scripts).filter(
    (script) => ![COMMON_SCRIPT, FRAME_SCRIPT].includes(scriptSrc(script)),
  );
  return [COMMON_SCRIPT, ...own, { module: FRAME_SCRIPT }];
}

/**
 * The body attribute ProxyToggle.isActive reads (public/common.js). The proxy
 * is on unless it has been explicitly turned off.
 */
export function proxyActiveAttr(proxyDefault) {
  return `data-proxy-active="${proxyDefault !== false}"`;
}

// ---------------------------------------------------------------------------
// Who is looking, and where
// ---------------------------------------------------------------------------

const requestContext = new AsyncLocalStorage();

/**
 * Express middleware, mounted once after the session middleware. The request
 * itself is stored, not its session, so a session regenerated or changed
 * partway through the request is still read correctly.
 */
export function frameViewerContext(req, res, next) {
  requestContext.run(req, () => next());
}

const currentSession = () => requestContext.getStore()?.session;

/** Whether the session is signed in and belongs to an account. */
export function frameHasAccount(session) {
  return Boolean(session && isSignedIn(session) && isText(session.accountId));
}

export function currentFrameHasAccount() {
  return frameHasAccount(currentSession());
}

/**
 * Who is looking, from the session alone. `account` is set only when the
 * account page is the viewer's home; whether they have an account at all is
 * frameHasAccount's question.
 */
export function frameViewer(session) {
  if (!session || !isSignedIn(session)) {
    return { signedIn: false, homeHref: null, workspaceName: null };
  }

  const rawEmail = session[ACCOUNT_EMAIL_FIELD];
  const email = isText(rawEmail) ? { email: rawEmail } : {};

  const workspaces = addressable(session.workspaces);
  if (workspaces.length > 0) {
    const workspace =
      workspaces.find(({ id }) => id === session.activeWorkspaceId) ?? workspaces[0];
    return {
      signedIn: true,
      homeHref: workspaceHome(workspace.urlKey),
      workspaceName: workspaceLabel(workspace, workspace.urlKey),
      ...email,
    };
  }

  if (frameHasAccount(session)) {
    return {
      signedIn: true,
      homeHref: ACCOUNT_HREF,
      workspaceName: null,
      account: true,
      ...email,
    };
  }

  return { signedIn: true, homeHref: null, workspaceName: null };
}

export function currentFrameViewer() {
  return frameViewer(currentSession());
}

export function currentFrameWorkspaces() {
  return addressable(currentSession()?.workspaces);
}

/** The label the frame draws for the workspace in the address. */
export function frameWorkspaceLabel({ urlKey, workspaces = [] } = {}) {
  return labelWithin(resolveWorkspaces(workspaces), urlKey);
}

// ---------------------------------------------------------------------------
// Pieces shared by the rail, the band and both frames
// ---------------------------------------------------------------------------

const renderSkipLink = () =>
  '<a class="frame-skip" href="#main" data-testid="frame-skip">Skip to the page</a>';

function renderBackLink({ href, label, className = 'frame-back' }) {
  return `<a class="${className}" href="${esc(href)}" data-testid="frame-back">← ${esc(label)}</a>`;
}

function renderMain({ back = '', title, subtitle, subtitleHtml, filters, content, mainAttrs }) {
  const parts = [
    back,
    renderPageHeader({ title, subtitle, subtitleHtml, headerClass: 'frame-head' }),
    filters,
    content,
  ];
  return `<main id="main" class="frame-main" data-testid="frame-main" tabindex="-1"${attrSuffix(mainAttrs)}>
${parts.filter(Boolean).join('\n')}
</main>`;
}

// Counts are drawn hidden at zero; public/common.js fills and shows each copy.
function renderQuestionsCount(urlKey, testid) {
  return (
    '<a class="frame-count frame-count--needs-you rulings-badge hidden"' +
    ` href="${esc(workspaceHome(urlKey))}#waiting-on-you"` +
    ` data-rulings-badge data-url-key="${esc(urlKey)}" data-testid="${testid}"` +
    ' title="Open the questions waiting for you">' +
    '<span class="rulings-count">0 questions</span></a>'
  );
}

function renderQueueCount(urlKey) {
  return (
    '<span class="frame-count queue-count-badge hidden"' +
    ` data-queue-badge data-url-key="${esc(urlKey)}" data-testid="rail-queued">` +
    '<span class="queue-count">0</span> queued</span>'
  );
}

function renderSearchInput({ testid, label, placeholder, value }) {
  const valueAttr = value === undefined ? '' : ` value="${esc(value)}"`;
  return (
    '<input type="search" name="q" class="frame-search__input"' +
    ` data-testid="${testid}" aria-label="${esc(label)}" placeholder="${esc(placeholder)}"` +
    `${valueAttr} maxlength="${SEARCH_MAX_LENGTH}" autocomplete="off">`
  );
}

// ---------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------

function renderAccountLink({ email, account }) {
  const hasEmail = isText(email);
  if (!hasEmail && account !== true) return '';
  const text = hasEmail
    ? '<span class="frame-workspace__label">Signed in as</span> ' +
      `<span class="frame-workspace__email" data-testid="rail-account-email">${esc(email)}</span>`
    : '<span class="frame-workspace__account">Your account</span>';
  return `<a class="frame-workspace__who" href="${ACCOUNT_HREF}" title="Your account" data-testid="rail-account">${text}</a>`;
}

/**
 * Where switching to another workspace lands. The lit place is kept only if it
 * exists for everyone: flags belong to a workspace, so a gated place here may
 * be missing there, and a drilled-in one names something only this one has.
 */
function switchHref(lit, urlKey) {
  const portable = lit && !isDrilled(lit.key) && lit.who({});
  return portable ? placeHref(lit, urlKey) : workspaceHome(urlKey);
}

function renderSwitchRow(workspace, { active, lit }) {
  const { urlKey } = workspace;
  return (
    `<li><a class="frame-menu__row" href="${esc(switchHref(lit, urlKey))}"` +
    ` data-testid="rail-workspace-${esc(urlKey)}"${active ? ' aria-current="true"' : ''}>` +
    `<span class="frame-menu__mark" aria-hidden="true">${active ? '●' : '○'}</span> ` +
    `${esc(workspaceLabel(workspace, urlKey))}</a></li>`
  );
}

function renderWorkspaceBlock({ urlKey, workspaces, lit, email, account }) {
  const activeKey = findWorkspaceByUrlKey(workspaces, urlKey)?.urlKey;
  const rows = workspaces.map((workspace) =>
    renderSwitchRow(workspace, { active: workspace.urlKey === activeKey, lit }),
  );
  const add = renderAddWorkspaceLink({
    className: 'frame-menu__row frame-menu__add',
    testid: 'rail-workspace-add',
  });

  return `<div class="frame-workspace">
<button type="button" id="frame-workspace-toggle" class="frame-workspace__toggle" data-testid="rail-workspace-toggle" aria-expanded="false" aria-controls="frame-workspace-menu"><span class="frame-workspace__label">Workspace</span> <span class="frame-workspace__name">${esc(labelWithin(workspaces, urlKey))}</span></button>
${renderAccountLink({ email, account })}
<div id="frame-workspace-menu" class="frame-menu" data-testid="rail-workspace-menu" hidden>
<ul class="frame-menu__list" aria-label="Switch workspace">${rows.join('')}</ul>
<ul class="frame-menu__list" aria-label="Add a workspace"><li>${add}</li></ul>
</div>
</div>`;
}

function renderRailSearch(urlKey, q) {
  const input = renderSearchInput({
    testid: 'rail-search-input',
    label: 'Search tasks',
    placeholder: 'Search tasks',
    value: q ?? '',
  });
  return `<form class="frame-search" role="search" method="get" action="${esc(searchHref(urlKey))}" data-testid="rail-search">${input}</form>`;
}

function renderRailItem(place, { urlKey, lit, current, owner }) {
  const isLit = lit?.key === place.key;
  const ariaCurrent = isLit ? ` aria-current="${current ? 'page' : 'true'}"` : '';
  const queue = owner && place.key === 'dispatch' ? ` ${renderQueueCount(urlKey)}` : '';
  // Beside the link, not inside it: the questions count is a link itself.
  const questions =
    owner && place.key === 'home' ? renderQuestionsCount(urlKey, 'rail-questions') : '';
  const key = esc(place.key);

  return (
    '<li class="frame-rail__row">' +
    `<a class="${joinClasses('frame-rail__item', isLit && 'is-lit')}"` +
    ` href="${esc(placeHref(place, urlKey))}"` +
    ` data-testid="rail-place-${key}" data-place="${key}"${ariaCurrent}>` +
    `<span class="frame-rail__label">${esc(place.label)}</span>${queue}</a>${questions}</li>`
  );
}

function renderRailGroup({ key, label, rows, testid }) {
  const titleId = `frame-group-${esc(key)}`;
  const testidAttr = testid ? ` data-testid="${testid}"` : '';
  return `<div class="frame-rail__group" data-group="${esc(key)}"${testidAttr}>
<span class="frame-rail__group-title" id="${titleId}">${esc(label)}</span>
<ul class="frame-rail__list" aria-labelledby="${titleId}">${rows.join('')}</ul>
</div>`;
}

function renderSetupGroup(urlKey) {
  const rows = SETUP_LINKS.map(
    ({ area, hint }) =>
      '<li class="frame-rail__row">' +
      `<a class="frame-rail__setup-item" href="${esc(settingsAreaUrl(urlKey, area))}"` +
      ` data-testid="rail-setup-${area}">` +
      `<span class="frame-rail__label">${esc(getArea(area).label)}</span> ` +
      `<span class="frame-rail__hint">${esc(hint)}</span></a></li>`,
  );
  return renderRailGroup({ key: 'setup', label: 'Set up', rows, testid: 'rail-setup' });
}

/**
 * The rail alone. It draws only from what it is given: `lit` is the place
 * object to light, `current` whether that place is the page itself.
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
  const flags = featureFlags ?? {};
  const owner = isOwner(flags);
  const groups = railFor(flags);
  const renderItems = (places) =>
    places.map((place) => renderRailItem(place, { urlKey, lit, current, owner }));

  const placeGroups = groups
    .filter(({ key, places }) => key !== SETTINGS_GROUP && places.length > 0)
    .map(({ key, label, places }) => renderRailGroup({ key, label, rows: renderItems(places) }));
  const settings = groups.find(({ key }) => key === SETTINGS_GROUP)?.places ?? [];

  const status = [
    renderAiStatus(openRouterSource, urlKey),
    flags.feedbackWidget === true ? renderFeedbackTrigger() : '',
  ];

  const parts = [
    `<div class="frame-rail__top">
${renderWordmark({ context: 'rail', href: workspaceHome(urlKey) })}
${renderWorkspaceBlock({ urlKey, workspaces: addressable(workspaces), lit, email, account })}
${renderRailSearch(urlKey, q)}
</div>`,
    ...placeGroups,
    owner ? renderSetupGroup(urlKey) : '',
    `<div class="frame-rail__foot">
<ul class="frame-rail__list" aria-label="Settings">${renderItems(settings).join('')}</ul>
<div class="frame-rail__status">${status.filter(Boolean).join('\n')}</div>
</div>`,
  ];

  return `<nav id="frame-rail" class="frame-rail" data-testid="frame-rail" aria-label="Places">
${parts.filter(Boolean).join('\n')}
</nav>`;
}

// ---------------------------------------------------------------------------
// Phone band
// ---------------------------------------------------------------------------

function renderBandFind(urlKey) {
  const input = renderSearchInput({
    testid: 'frame-band-search-input',
    label: 'Filter tasks on Home',
    placeholder: 'Filter tasks',
  });
  return `<form class="frame-band__find" role="search" method="get" action="${esc(searchHref(urlKey))}" data-testid="frame-band-find" hidden>${input}</form>`;
}

// Always in the markup; CSS decides when it shows.
function renderBand({ urlKey, placeKey, title, label, owner }) {
  const parts = [
    '<button type="button" class="frame-band__menu" data-testid="frame-band-menu" aria-label="Open the menu" aria-controls="frame-rail" aria-expanded="false">☰</button>',
    `<span class="frame-band__name" data-testid="frame-band-name">${esc(title)}</span>`,
    `<span class="frame-band__where" data-testid="frame-band-workspace">${esc(label)}</span>`,
    owner ? renderQuestionsCount(urlKey, 'band-questions') : '',
    `<a class="frame-band__search" href="${esc(searchHref(urlKey))}" data-testid="frame-band-search">Search</a>`,
    placeKey === 'home' ? renderBandFind(urlKey) : '',
  ];
  return `<header class="frame-band" data-testid="frame-band">
${parts.filter(Boolean).join('\n')}
</header>`;
}

// ---------------------------------------------------------------------------
// Footer
// ---------------------------------------------------------------------------

/** The footer, the same on every page. The stamp needs a version or a commit. */
export function renderFrameFooter(deployInfo = {}) {
  const links = FOOTER_LINKS.map(
    ([name, href]) =>
      `<a class="frame-footer__link" href="${esc(href)}" data-testid="frame-footer-${name.toLowerCase()}">${name}</a>`,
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
// Signed-in frame
// ---------------------------------------------------------------------------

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
      'renderFrame: a signed-in page needs its urlKey (renderPublicFrame draws the public frame)',
    );
  }

  const flags = featureFlags ?? {};
  const pageTitle = title || place.label;
  const list = resolveWorkspaces(workspaces);
  const label = labelWithin(list, urlKey);
  const lit = litPlaceFor(place.key, { from, flags }) ?? null;
  const current = lit?.key === place.key;

  const back =
    lit && !current ? renderBackLink({ href: placeHref(lit, urlKey), label: lit.label }) : '';

  const band = renderBand({
    urlKey,
    placeKey: place.key,
    title: pageTitle,
    label,
    owner: isOwner(flags),
  });
  const rail = renderRail({
    urlKey,
    workspaces: list,
    featureFlags: flags,
    openRouterSource,
    lit,
    current,
    q,
    email: viewer?.email ?? null,
    account,
  });
  const main = renderMain({
    back,
    title: pageTitle,
    subtitle,
    subtitleHtml,
    filters,
    content,
    mainAttrs,
  });

  return renderPage({
    title: `${esc(pageTitle)} · ${esc(label)}`,
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: joinClasses('frame-body', bodyClass),
    bodyAttrs: `data-place="${esc(place.key)}"${attrSuffix(bodyAttrs)}`,
    headExtra,
    htmlComment,
    embeddedData,
    scripts: signedInScripts(scripts),
    content: `${renderSkipLink()}
<div class="frame" data-testid="frame">
${band}
${rail}
<div class="frame-scrim" data-testid="frame-scrim" hidden></div>
<div class="frame-page">
${main}
${renderFrameFooter(deployInfo)}
</div>
</div>
${renderFeedbackMount(urlKey, flags, dispatchDefaults)}`,
  });
}

// ---------------------------------------------------------------------------
// Public frame
// ---------------------------------------------------------------------------

function renderWho({ email, workspaceName }) {
  const parts = [
    isText(email)
      ? `<span class="frame-who__email" data-testid="frame-who-email">${esc(email)}</span>`
      : '',
    isText(workspaceName)
      ? `<span class="frame-who__workspace" data-testid="frame-who-workspace">${esc(workspaceName)}</span>`
      : '',
  ].filter(Boolean);
  return parts.length > 0
    ? `<span class="frame-who" data-testid="frame-who">${parts.join(' · ')}</span>`
    : '';
}

function renderSignOut() {
  return renderActionControl({
    href: '/logout',
    label: SIGN_OUT_LABEL,
    className: 'frame-public__action frame-public__button',
    attrs: `data-testid="frame-sign-out" title="${esc(SIGN_OUT_NOTE)}"`,
  });
}

function defaultPublicBack(viewer, signedIn) {
  if (!signedIn) return { href: '/', label: SITE_NAME };
  return { href: viewer.homeHref, label: viewer.account ? 'Your account' : 'Home' };
}

function renderPublicActions({ viewer, signedIn, signIn }) {
  if (!signedIn) {
    return (
      signIn ??
      '<a class="frame-public__action" href="/" data-testid="frame-sign-in">Sign in</a>'
    );
  }
  const homeLabel = viewer.account ? 'Your account' : 'Open your workspace';
  return [
    renderWho(viewer),
    `<a class="frame-public__action" href="${esc(viewer.homeHref)}" data-testid="frame-open-workspace">${homeLabel}</a>`,
    renderSignOut(),
  ]
    .filter(Boolean)
    .join('\n');
}

function renderPublicBand({ viewer, back, signIn }) {
  // Someone signed in with nowhere to go is offered the signed-out band.
  const signedIn = viewer?.signedIn === true && Boolean(viewer.homeHref);
  const { href, label } = back ?? defaultPublicBack(viewer, signedIn);

  return `<header class="frame-public" data-testid="frame-public-band">
${renderWordmark({ context: 'rail', href: signedIn ? viewer.homeHref : '/' })}
${renderBackLink({ href, label, className: 'frame-back frame-public__back' })}
<span class="frame-public__actions">${renderPublicActions({ viewer, signedIn, signIn })}</span>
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
    title: `${esc(title)} · ${SITE_NAME}`,
    stylesheets: frameStylesheets(stylesheets),
    bodyClass: joinClasses('frame-body frame-body--public', bodyClass),
    headExtra,
    embeddedData,
    followSystemTheme,
    scripts: uniqueScripts(scripts),
    content: `${renderSkipLink()}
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

I made these choices where the definition was open:

- **Signed-in scripts:** these are de-duplicated too, and a page's own `/frame.js` is dropped because the frame always adds it last.
- **Empty `signIn`:** passing `signIn: ''` removes the sign-in link, which suits a sign-in page. Leaving it out, or passing `null`, draws the default link.
- **Workspaces without a `urlKey`:** these are left out of the switch menu, since there is nothing to link to.
- **Empty place groups:** a rail group with no places is not drawn, so no title appears without items.