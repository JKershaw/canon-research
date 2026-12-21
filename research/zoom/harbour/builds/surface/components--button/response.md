```js
/**
 * Shared button primitive: turns an options object into the HTML for a themed
 * button, or a link styled as one. Pure function, no page logic.
 *
 * The classes emitted here are styled in public/style.css.
 */

import { escapeHtml } from '../utils/html.js';

const VARIANTS = ['primary', 'ghost'];
const TONES = ['green', 'blue', 'red'];
const TYPES = ['button', 'submit', 'reset'];
const ELEMENTS = ['button', 'a'];

function assertOneOf(name, value, allowed) {
  if (!allowed.includes(value)) {
    const expected = allowed.map((item) => `'${item}'`).join(', ');
    throw new Error(
      `renderButton: invalid ${name} "${String(value)}" (expected one of ${expected})`,
    );
  }
}

/** Returns the trimmed string, treating null and undefined as empty. */
function readString(name, value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') {
    throw new Error(`renderButton: ${name} must be a string, got ${typeof value}`);
  }
  return value.trim();
}

/**
 * Render a button, or a link styled as one.
 *
 * At least one of `label` or `icon` is required. An icon-only button needs an
 * accessible name, e.g. `attrs: 'aria-label="Close"'`.
 *
 * `icon` and `attrs` are inserted as is, so never pass them unescaped user input.
 *
 * @param {object} [options]
 * @param {string} [options.label] Plain text; escaped here.
 * @param {'primary'|'ghost'} [options.variant] Visual variant; ignored when `quiet` is set.
 * @param {boolean} [options.quiet=false] Use the chromeless look.
 * @param {'green'|'blue'|'red'} [options.tone] Colour tone, usable with either look.
 * @param {string} [options.icon] Trusted raw HTML shown before the label.
 * @param {'button'|'submit'|'reset'} [options.type='button'] Not emitted on anchors.
 * @param {'button'|'a'} [options.as='button'] Element to render.
 * @param {boolean} [options.disabled] Anchors have no native disabled state, so they
 *   get `aria-disabled` and leave the tab order. Omit `href` to make one fully inert.
 * @param {string} [options.className] One or more extra classes, space separated.
 * @param {string} [options.attrs] Extra raw attributes, already escaped by the caller.
 * @returns {string} HTML
 * @throws {Error} On invalid input.
 */
export function renderButton(options = {}) {
  if (options === null || typeof options !== 'object') {
    throw new Error('renderButton: options must be an object');
  }

  const { variant, quiet = false, tone, type = 'button', as = 'button', disabled = false } = options;

  const label = readString('label', options.label);
  const icon = readString('icon', options.icon);
  const className = readString('className', options.className);
  const attrs = readString('attrs', options.attrs);

  if (!label && !icon) {
    throw new Error('renderButton: at least one of label or icon is required');
  }
  if (variant !== undefined && variant !== null) assertOneOf('variant', variant, VARIANTS);
  if (tone !== undefined && tone !== null) assertOneOf('tone', tone, TONES);
  assertOneOf('type', type, TYPES);
  assertOneOf('as', as, ELEMENTS);

  // A double quote would end the class attribute early.
  if (className.includes('"')) {
    throw new Error('renderButton: className must not contain double quotes');
  }

  const classes = ['btn'];
  if (quiet) {
    classes.push('btn--quiet');
  } else if (variant) {
    classes.push(`btn--${variant}`);
  }
  if (tone) classes.push(`btn--${tone}`);
  if (className) classes.push(...className.split(/\s+/));

  // Browsers keep the first of any duplicated attribute, so the attributes
  // managed here come before the caller's.
  const attributes = [`class="${classes.join(' ')}"`];
  if (as === 'button') {
    attributes.push(`type="${escapeHtml(type)}"`);
    if (disabled) attributes.push('disabled');
  } else if (disabled) {
    attributes.push('aria-disabled="true"', 'tabindex="-1"');
  }
  if (attrs) attributes.push(attrs);

  return `<${as} ${attributes.join(' ')}>${icon}${label ? escapeHtml(label) : ''}</${as}>`;
}
```

I haven't run this. These are the choices I made where the definition was open:

- **`quiet` with `variant`:** `quiet` wins and the variant class is left out. With neither set, you get plain `btn`.
- **Disabled links:** these get `aria-disabled="true"` and `tabindex="-1"`, but a link with an `href` can still be clicked. Leave out the `href` to make it fully inert.
- **`type` on links:** it is validated but not output, because `type` means something different on an anchor.
- **`className`:** a double quote throws an error, since it would break out of the attribute.
- **Icon-only buttons:** the module doesn't enforce an accessible name, so pass an `aria-label` through `attrs`.
- **Icon spacing:** no space is added between the icon and label, so the gap needs to come from `public/style.css`.