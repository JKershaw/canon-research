```js
// lib/components/settings-key-row.js
//
// Expandable rows for the keys that can get into a workspace, as HTML strings
// for the Settings pages. `keyRow` draws ordinary keys; `runKeyRow` draws
// short-lived ones (copied prompts and keys made for runs).
//
// Pure: the caller supplies the clock as `now`, and nothing here does any I/O.
//
// Escaping: `drillRow` label/value and every `askInPlace` value are plain text
// and are escaped by those components. Everything built into `bodyHtml`,
// `flagHtml` or `attrs` is escaped here.

import { escapeHtml } from '../utils/html.js';
import { formatRelativeTime } from '../render.js';
import { drillRow } from './settings-row.js';
import { askInPlace } from './settings-ask.js';

const SEPARATOR = ' · ';

const DEFAULT_WILL_HAPPEN = 'Anything using this key stops working. This cannot be undone.';

const TRIED_AGAIN_TITLE =
  'Someone presented this copy again after it was picked up. The second try was refused.';

// Plain-text phrases, shared by row values and bodies.

function rowLabel(k) {
  return k.name || k.label || k.kind;
}

function expiryPhrase(expiresAt, now) {
  return expiresAt ? `expires ${formatRelativeTime(expiresAt, now)}` : 'no expiry';
}

function lastUsePhrase(lastUsedAt, now) {
  return lastUsedAt ? `last used ${formatRelativeTime(lastUsedAt, now)}` : 'never used';
}

function copiedPhrase(k, now) {
  const verb = k.madeBy === 'run' ? 'made' : 'copied';
  return k.copy.copiedAt ? `${verb} ${formatRelativeTime(k.copy.copiedAt, now)}` : verb;
}

function pickupPhrase(copy, now) {
  if (!copy.pickedUp) return 'not picked up yet';
  return copy.pickedUpAt ? `picked up ${formatRelativeTime(copy.pickedUpAt, now)}` : 'picked up';
}

// How the body ends: a revoke question, or a note on why it isn't offered.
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

function keyFlag(text) {
  return `<span class="settings-row-flag" data-testid="settings-key-flag">${escapeHtml(text)}</span>`;
}

/**
 * One ordinary key. `testid` renames only the row itself; the test ids inside
 * it stay fixed.
 */
export function keyRow(k, { now, cancelHref, testid = `settings-key-${k.source}` }) {
  const value = [
    k.kind,
    expiryPhrase(k.expiresAt, now),
    lastUsePhrase(k.lastUsedAt, now),
  ].join(SEPARATOR);

  const flagHtml = [
    k.hasOwner ? '' : keyFlag('no owner · re-issue'),
    k.waiting ? keyFlag('waiting to be used') : '',
  ].join('');

  const labelHtml = k.label ? `${SEPARATOR}${escapeHtml(k.label)}` : '';
  const bodyHtml =
    `<p class="settings-ask-text">${escapeHtml(k.can)}${labelHtml}</p>` +
    revokeBlock(k.revoke, {
      willHappen: DEFAULT_WILL_HAPPEN,
      cancelHref,
      testidPrefix: 'settings-key',
    });

  return drillRow({ label: rowLabel(k), value, flagHtml, bodyHtml, testid });
}

// `html` must already be escaped.
function factSpan(name, html) {
  return `<span class="settings-run-key-fact" data-testid="settings-run-key-${name}">${html}</span>`;
}

// The key list includes `pickedUpFrom` only for viewers allowed to see it, so
// its presence is the permission and there is no viewer check here.
function pickupFactHtml(copy, now) {
  const phrase = escapeHtml(pickupPhrase(copy, now));
  if (!copy.pickedUp || !copy.pickedUpFrom) return phrase;
  return `${phrase} from <span class="settings-run-key-address" data-testid="settings-run-key-address">${escapeHtml(copy.pickedUpFrom)}</span>`;
}

function runKeyWillHappen(k) {
  if (!k.copy) return DEFAULT_WILL_HAPPEN;
  const subject = k.madeBy === 'run' ? 'This run key' : 'This copy';
  return `${subject} and every key picked up with it stop working. This cannot be undone.`;
}

/**
 * One short-lived key lineage. Older keys have no `copy` behind them and show
 * only their own last use and expiry.
 */
export function runKeyRow(k, { now, cancelHref }) {
  const { copy } = k;

  // With a copy, last use covers the whole lineage, not just this key.
  const lastUse = lastUsePhrase(copy ? copy.lastUsedAt : k.lastUsedAt, now);

  const value = (
    copy ? [k.kind, copiedPhrase(k, now), pickupPhrase(copy, now)] : [k.kind, lastUse]
  ).join(SEPARATOR);

  const flagHtml = copy?.triedAgain
    ? `<span class="settings-row-flag" data-testid="settings-run-key-tried-again" title="${escapeHtml(TRIED_AGAIN_TITLE)}">tried again</span>`
    : '';

  const ticketHtml = k.ticket
    ? `${SEPARATOR}<span data-testid="settings-run-key-ticket">for ${escapeHtml(k.ticket)}</span>`
    : '';

  const facts = [
    ...(copy
      ? [
          factSpan('copied', escapeHtml(copiedPhrase(k, now))),
          factSpan('pickup', pickupFactHtml(copy, now)),
        ]
      : []),
    factSpan('used', escapeHtml(lastUse)),
    factSpan('expiry', escapeHtml(expiryPhrase(k.expiresAt, now))),
  ];

  const bodyHtml =
    `<p class="settings-ask-text" data-testid="settings-run-key-can">${escapeHtml(k.can)}${ticketHtml}</p>` +
    `<p class="settings-ask-text settings-run-key-facts">${facts.join(SEPARATOR)}</p>` +
    revokeBlock(k.revoke, {
      willHappen: runKeyWillHappen(k),
      cancelHref,
      testidPrefix: 'settings-run-key',
    });

  return drillRow({
    label: rowLabel(k),
    value,
    flagHtml,
    bodyHtml,
    testid: 'settings-run-key',
    attrs: ` data-key-id="${escapeHtml(k.id)}"`,
  });
}
```

I haven't run this or checked it against the project's own `drillRow`, `askInPlace` and `escapeHtml`, since I had no file access here. Where the definition left something open, I made these choices:

- **Empty strings:** an empty `name`, `label`, `ticket` or `pickedUpFrom` is treated the same as a missing one.
- **Relative times:** these are escaped wherever they go into the body HTML, even though `formatRelativeTime` probably never returns markup.
- **`revoke`:** it is treated as always present, so a key without it throws an error instead of showing a row with no way to revoke it.