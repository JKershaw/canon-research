```js
/**
 * Expandable Settings rows for the keys that can get into a workspace.
 *
 * Pure: everything shown comes from the arguments, including the current time.
 *
 * Escaping: `drillRow` takes its label and value as plain text, and `askInPlace`
 * takes all its values as plain text, so those are passed unescaped. Everything
 * placed into markup here goes through `escapeHtml`.
 */

import { escapeHtml } from '../utils/html.js';
import { formatRelativeTime } from '../render.js';
import { drillRow } from './settings-row.js';
import { askInPlace } from './settings-ask.js';

/**
 * Renders one ordinary key.
 *
 * @param {object} k
 * @param {{ now: Date|number|string, cancelHref: string, testid?: string }} options
 * @returns {string} HTML
 */
export function keyRow(k, { now, cancelHref, testid = `settings-key-${k.source}` }) {
  const title = k.name || k.label || k.kind || 'Unnamed key';
  const expired = isPast(k.expiresAt, now);

  const flagHtml = [
    expired && flag('Expired', 'warn'),
    k.waiting && flag('Waiting'),
    !k.hasOwner && flag('No owner', 'warn'),
  ].filter(Boolean).join('');

  const bodyHtml = details([
    // The label is only worth repeating when the name has taken the title.
    ['Label', k.label !== title && k.label],
    ['Kind', k.kind !== title && k.kind],
    ['Can', k.can],
    ['Last used', relative(k.lastUsedAt, now) || 'Never'],
    [expired ? 'Expired' : 'Expires', relative(k.expiresAt, now) || 'No expiry date'],
    ['Owner', !k.hasOwner && 'No one is recorded as the owner of this key'],
  ]) + revokeSection(k, { title, cancelHref, testid });

  return drillRow({
    label: title,
    value: lastUsedPhrase(k.lastUsedAt, now),
    flagHtml,
    bodyHtml,
    testid,
  });
}

/**
 * Renders one short-lived key lineage: a copied prompt, or a key made for a run.
 *
 * @param {object} k
 * @param {{ now: Date|number|string, cancelHref: string }} options
 * @returns {string} HTML
 */
export function runKeyRow(k, { now, cancelHref }) {
  const madeForRun = k.madeBy === 'run';
  const title = k.name || k.label || (madeForRun ? 'Key for a run' : 'Copied prompt');
  const testid = `settings-run-key-${k.id}`;
  const expired = isPast(k.expiresAt, now);
  const lastUsedAt = latest(k.lastUsedAt, k.copy?.lastUsedAt);
  const expiry = relative(k.expiresAt, now);

  const flagHtml = [
    expired && flag('Expired'),
    k.copy?.triedAgain && flag('Tried again', 'warn'),
  ].filter(Boolean).join('');

  const bodyHtml = details([
    ['Label', k.label !== title && k.label],
    ['Kind', k.kind !== title && k.kind],
    ['Made by', madeForRun ? 'Harbour, for a run' : 'A person who copied it'],
    ['Task', k.ticket && `Only works for ${k.ticket}`],
    ['Can', k.can],
    ...copyDetails(k.copy, now),
    ['Last used', relative(lastUsedAt, now) || 'Never'],
    [expired ? 'Expired' : 'Expires', expiry || 'No expiry date'],
  ]) + revokeSection(k, { title, cancelHref, testid });

  return drillRow({
    label: title,
    value: expiry
      ? `${expired ? 'expired' : 'expires'} ${expiry}`
      : lastUsedPhrase(lastUsedAt, now),
    flagHtml,
    bodyHtml,
    testid,
    attrs: ` data-key-id="${escapeHtml(String(k.id))}"`,
  });
}

/** What happened to the copy behind a key. Older keys have none. */
function copyDetails(copy, now) {
  if (!copy) return [];

  let pickedUp = 'Not yet';
  if (copy.pickedUp) {
    const when = relative(copy.pickedUpAt, now);
    const from = copy.pickedUpFrom && `from ${copy.pickedUpFrom}`;
    pickedUp = [when, from].filter(Boolean).join(' ') || 'Yes';
  }

  return [
    ['Copied', relative(copy.copiedAt, now)],
    ['Picked up', pickedUp],
    ['Tried again', copy.triedAgain && 'There was another attempt to pick this up. If you don’t recognise it, revoke the key.'],
  ];
}

/** The revoke question, or the reason this viewer isn't offered it. */
function revokeSection(k, { title, cancelHref, testid }) {
  const { allowed, route, ownerOnlyNote } = k.revoke ?? {};

  // Without a route the form would post to the current page, so don't offer it.
  if (!allowed || !route) {
    const note = (!allowed && ownerOnlyNote) || 'You can’t revoke this key from here.';
    return `<p class="settings-key-note">${escapeHtml(note)}</p>`;
  }

  return askInPlace({
    summary: 'Revoke this key',
    willHappen: `“${title}” will stop working, and anything still using it will lose access to this workspace.`,
    transport: 'form',
    method: 'DELETE',
    action: route,
    confirmLabel: 'Revoke key',
    tone: 'danger',
    cancelHref,
    testid: `${testid}-revoke`,
  });
}

/** A definition list of [term, plain text] pairs, skipping those with no text. */
function details(pairs) {
  const items = pairs
    .filter(([, text]) => text)
    .map(([term, text]) => `<div><dt>${escapeHtml(term)}</dt><dd>${escapeHtml(String(text))}</dd></div>`)
    .join('');
  return `<dl class="settings-key-details">${items}</dl>`;
}

function flag(text, tone) {
  const toneClass = tone ? ` settings-key-flag--${tone}` : '';
  return `<span class="settings-key-flag${toneClass}">${escapeHtml(text)}</span>`;
}

function relative(iso, now) {
  return iso ? formatRelativeTime(iso, now) : '';
}

function lastUsedPhrase(iso, now) {
  return iso ? `last used ${formatRelativeTime(iso, now)}` : 'never used';
}

function isPast(iso, now) {
  return Boolean(iso) && Date.parse(iso) <= new Date(now).getTime();
}

/** The most recent of several ISO times, ignoring empty ones. */
function latest(...times) {
  return times
    .filter(Boolean)
    .reduce((a, b) => (a && Date.parse(a) >= Date.parse(b) ? a : b), '');
}
```

I haven't run this, and I couldn't see the existing file or its imports. Check these before merging:

- **Class names:** the definition says "the class names below must match exactly", but none were listed. I made up `settings-key-details`, `settings-key-note`, `settings-key-flag` and `settings-key-flag--warn`. Swap in the real ones from `public/settings.css`, or send me the list.
- **`askInPlace` values:** the accepted options weren't given, so `transport: 'form'` and `tone: 'danger'` are guesses. `method: 'DELETE'` assumes the helper handles HTML forms not supporting DELETE natively.
- **Test ids and attributes:** `settings-run-key-<id>`, the `-revoke` suffix and `data-key-id` are my choices. Existing tests or client scripts may expect something else.
- **Field meanings:** `waiting` wasn't explained, so it only shows a neutral "Waiting" flag. I read `triedAgain` as another attempt to pick up the copied prompt, and it shows a warning.

For short-lived keys, "Last used" shows the later of `k.lastUsedAt` and `k.copy.lastUsedAt`. If revoking is allowed but `route` is missing, the row shows a note instead of a broken form.