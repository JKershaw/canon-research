```js
// Expandable rows for the keys that can get into a workspace, as HTML strings
// for the Settings pages. Pure: the caller supplies the current time, and
// nothing here reads files, stores, environment variables or the clock.

import { escapeHtml } from '../utils/html.js';
import { formatRelativeTime } from '../render.js';
import { drillRow } from './settings-row.js';
import { askInPlace } from './settings-ask.js';

const SEPARATOR = ' · ';

const CANNOT_UNDO = 'This cannot be undone.';
const DEFAULT_WILL_HAPPEN = `Anything using this key stops working. ${CANNOT_UNDO}`;

const TRIED_AGAIN_TITLE =
  'Someone presented this copy again after it was picked up. The second try was refused.';

// Phrases are plain text. Escape them before placing them in HTML.

const rowLabel = (k) => k.name || k.label || k.kind;

const expiryPhrase = (iso, now) =>
  iso ? `expires ${formatRelativeTime(iso, now)}` : 'no expiry';

const lastUsePhrase = (iso, now) =>
  iso ? `last used ${formatRelativeTime(iso, now)}` : 'never used';

const isMadeByRun = (k) => k.madeBy === 'run';

function copiedPhrase(k, now) {
  const verb = isMadeByRun(k) ? 'made' : 'copied';
  const { copiedAt } = k.copy;
  return copiedAt ? `${verb} ${formatRelativeTime(copiedAt, now)}` : verb;
}

function pickupPhrase({ pickedUp, pickedUpAt }, now) {
  if (!pickedUp) return 'not picked up yet';
  return pickedUpAt ? `picked up ${formatRelativeTime(pickedUpAt, now)}` : 'picked up';
}

/** The end of every row body: the revoke question, or why it is not offered. */
function revokeBlock(revoke, { willHappen, cancelHref, testidPrefix }) {
  if (!revoke.allowed) {
    return `<p class="settings-note" data-testid="${testidPrefix}-owner-only">${escapeHtml(revoke.ownerOnlyNote)}</p>`;
  }
  return askInPlace({
    summary: 'Revoke this key',
    willHappen,
    transport: 'script',
    method: 'DELETE',
    action: revoke.route,
    confirmLabel: 'Revoke key',
    tone: 'red',
    cancelHref,
    testid: `${testidPrefix}-revoke`,
  });
}

const keyFlag = (text) =>
  `<span class="settings-row-flag" data-testid="settings-key-flag">${escapeHtml(text)}</span>`;

/** One ordinary key. */
export function keyRow(k, { now, cancelHref, testid = `settings-key-${k.source}` }) {
  const flags = [];
  if (!k.hasOwner) flags.push('no owner · re-issue');
  if (k.waiting) flags.push('waiting to be used');

  const about = k.label ? `${k.can}${SEPARATOR}${k.label}` : k.can;

  return drillRow({
    label: rowLabel(k),
    value: [k.kind, expiryPhrase(k.expiresAt, now), lastUsePhrase(k.lastUsedAt, now)].join(SEPARATOR),
    flagHtml: flags.map(keyFlag).join(''),
    bodyHtml:
      `<p class="settings-ask-text">${escapeHtml(about)}</p>` +
      revokeBlock(k.revoke, {
        willHappen: DEFAULT_WILL_HAPPEN,
        cancelHref,
        testidPrefix: 'settings-key',
      }),
    testid,
  });
}

/** One detail in a short-lived key's body. `html` must already be escaped. */
const runKeyFact = (name, html) =>
  `<span class="settings-run-key-fact" data-testid="settings-run-key-${name}">${html}</span>`;

/**
 * The pick-up fact, with the address it was picked up from when present.
 * The key list includes the address only for viewers allowed to see it, so
 * there is no viewer check here.
 */
function pickupFact(copy, now) {
  const phrase = escapeHtml(pickupPhrase(copy, now));
  const from =
    copy.pickedUp && copy.pickedUpFrom
      ? ` from <span class="settings-run-key-address" data-testid="settings-run-key-address">${escapeHtml(copy.pickedUpFrom)}</span>`
      : '';
  return runKeyFact('pickup', phrase + from);
}

function runKeyFacts(k, now) {
  const { copy } = k;
  // With a copy, last use covers the whole lineage, not just this key.
  const lastUsedAt = copy ? copy.lastUsedAt : k.lastUsedAt;

  const facts = [
    runKeyFact('used', escapeHtml(lastUsePhrase(lastUsedAt, now))),
    runKeyFact('expiry', escapeHtml(expiryPhrase(k.expiresAt, now))),
  ];
  if (copy) {
    facts.unshift(
      runKeyFact('copied', escapeHtml(copiedPhrase(k, now))),
      pickupFact(copy, now),
    );
  }
  return facts.join(SEPARATOR);
}

function runKeyWillHappen(k) {
  if (!k.copy) return DEFAULT_WILL_HAPPEN;
  const subject = isMadeByRun(k) ? 'This run key' : 'This copy';
  return `${subject} and every key picked up with it stop working. ${CANNOT_UNDO}`;
}

/** One short-lived key lineage: a copied prompt, or a key made for a run. */
export function runKeyRow(k, { now, cancelHref }) {
  const { copy } = k;

  const value = copy
    ? [k.kind, copiedPhrase(k, now), pickupPhrase(copy, now)]
    : [k.kind, lastUsePhrase(k.lastUsedAt, now)];

  const flagHtml = copy?.triedAgain
    ? `<span class="settings-row-flag" data-testid="settings-run-key-tried-again" title="${escapeHtml(TRIED_AGAIN_TITLE)}">tried again</span>`
    : '';

  const ticketHtml = k.ticket
    ? `${SEPARATOR}<span data-testid="settings-run-key-ticket">for ${escapeHtml(k.ticket)}</span>`
    : '';

  return drillRow({
    label: rowLabel(k),
    value: value.join(SEPARATOR),
    flagHtml,
    bodyHtml:
      `<p class="settings-ask-text" data-testid="settings-run-key-can">${escapeHtml(k.can)}${ticketHtml}</p>` +
      `<p class="settings-ask-text settings-run-key-facts">${runKeyFacts(k, now)}</p>` +
      revokeBlock(k.revoke, {
        willHappen: runKeyWillHappen(k),
        cancelHref,
        testidPrefix: 'settings-run-key',
      }),
    testid: 'settings-run-key',
    attrs: ` data-key-id="${escapeHtml(k.id)}"`,
  });
}
```

I haven't run this, because I have no file or command access here.