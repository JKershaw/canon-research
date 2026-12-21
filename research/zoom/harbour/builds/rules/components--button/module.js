// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Shared, page-agnostic button primitive.
 *
 * Turns an options object into an HTML string for a themed button, or a link
 * styled as one. Pure: no I/O and no page logic. The classes emitted here are
 * styled in `public/style.css`.
 */

import { escapeHtml } from '../utils/html.js';

const TONES = ['green', 'blue', 'red'];

/** Only null, undefined and '' count as missing, so a label of 0 is valid. */
const isMissing = (value) => value === null || value === undefined || value === '';

/**
 * Render a button (or a link styled as a button) as an HTML string.
 *
 * At least one of `label` or `icon` is required. `icon`, `attrs`, `className`
 * and `variant` are inserted raw, so callers must escape any untrusted data in
 * them. Icon-only buttons get no automatic accessible name: pass an
 * `aria-label` through `attrs`.
 *
 * @param {object} [options]
 * @param {string} [options.label] Plain text; escaped here.
 * @param {'primary'|'ghost'} [options.variant] Visual variant; not validated.
 * @param {boolean} [options.quiet=false] Use the chromeless look.
 * @param {'green'|'blue'|'red'} [options.tone] Colour tone, for either look.
 * @param {string} [options.icon] Trusted raw HTML shown before the label.
 * @param {'button'|'submit'|'reset'} [options.type='button'] Ignored for anchors.
 * @param {'button'|'a'} [options.as='button'] Element to render.
 * @param {boolean} [options.disabled] Ignored for anchors.
 * @param {string} [options.className] One or more extra classes.
 * @param {string} [options.attrs] Extra raw attributes, e.g. an anchor's `href`.
 * @returns {string}
 * @throws {Error} If both `label` and `icon` are missing, or `tone` is unknown.
 */
export function renderButton(options = {}) {
  const {
    label,
    variant,
    quiet = false,
    tone,
    icon,
    type = 'button',
    as = 'button',
    disabled,
    className,
    attrs,
  } = options;

  const hasLabel = !isMissing(label);
  const hasIcon = !isMissing(icon);

  if (!hasLabel && !hasIcon) {
    throw new Error('renderButton requires at least one of `label` or `icon`.');
  }

  const hasTone = tone !== null && tone !== undefined;
  if (hasTone && !TONES.includes(tone)) {
    throw new Error(`renderButton tone must be one of ${TONES.join(', ')}; got "${tone}".`);
  }

  const classes = [
    // A quiet button deliberately does not carry `btn` as well.
    quiet ? 'btn--quiet' : 'btn',
    variant && `btn--${variant}`,
    hasTone && `btn--${tone}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const content = [
    hasIcon && `<span class="btn__icon" aria-hidden="true">${icon}</span>`,
    hasLabel && `<span class="btn__label">${escapeHtml(label)}</span>`,
  ]
    .filter(Boolean)
    .join('');

  if (as === 'a') {
    const openingTag = [`a class="${classes}"`, attrs].filter(Boolean).join(' ');
    return `<${openingTag}>${content}</a>`;
  }

  const openingTag = [
    `button class="${classes}"`,
    `type="${escapeHtml(type)}"`,
    disabled && 'disabled',
    attrs,
  ]
    .filter(Boolean)
    .join(' ');
  return `<${openingTag}>${content}</button>`;
}
