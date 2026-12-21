// SPDX-License-Identifier: AGPL-3.0-or-later
// Shared, page-agnostic button primitive.
//
// Pure function: options in, HTML string out. The classes emitted here are
// styled in public/style.css. Keyboard focus relies on the global
// :focus-visible ring, so never emit inline styles or suppress the outline.

import { escapeHtml } from '../utils/html.js';

const TONES = ['green', 'blue', 'red'];

// Only null, undefined and '' count as missing, so a label of 0 is valid.
const isMissing = (value) => value === null || value === undefined || value === '';

/**
 * Render a themed button, or a link styled as one.
 *
 * `label` and `type` are escaped here. `icon`, `attrs`, `className` and
 * `variant` are inserted raw, so the caller must only pass trusted or
 * already-escaped values for them.
 *
 * An icon-only button gets no automatic accessible name: supply one through
 * `attrs`, e.g. `attrs: 'aria-label="Close"'`.
 *
 * @param {object} [options]
 * @param {string} [options.label] Plain text label. Required if no `icon`.
 * @param {'primary'|'ghost'} [options.variant] Visual variant (not validated).
 * @param {boolean} [options.quiet=false] Use the chromeless look.
 * @param {'green'|'blue'|'red'} [options.tone] Colour tone, usable with either look.
 * @param {string} [options.icon] Trusted raw HTML shown before the label. Required if no `label`.
 * @param {'button'|'submit'|'reset'} [options.type='button'] Ignored for anchors.
 * @param {'button'|'a'} [options.as='button'] Element to render.
 * @param {boolean} [options.disabled] Ignored for anchors.
 * @param {string} [options.className] One or more extra classes.
 * @param {string} [options.attrs] Extra raw attributes, e.g. an anchor's `href`.
 * @returns {string} HTML string.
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
    throw new Error(
      `renderButton tone must be one of ${TONES.join(', ')}; got "${String(tone)}".`,
    );
  }

  const classes = [
    // Quiet replaces the base class rather than modifying it.
    quiet ? 'btn--quiet' : 'btn',
    variant && `btn--${variant}`,
    hasTone && `btn--${tone}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const iconHtml = hasIcon
    ? `<span class="btn__icon" aria-hidden="true">${icon}</span>`
    : '';
  const labelHtml = hasLabel
    ? `<span class="btn__label">${escapeHtml(label)}</span>`
    : '';
  const content = `${iconHtml}${labelHtml}`;

  const extraAttrs = attrs ? ` ${attrs}` : '';

  if (as === 'a') {
    return `<a class="${classes}"${extraAttrs}>${content}</a>`;
  }

  const disabledAttr = disabled ? ' disabled' : '';
  return `<button class="${classes}" type="${escapeHtml(type)}"${disabledAttr}${extraAttrs}>${content}</button>`;
}
