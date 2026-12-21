## Surface

A shared, page-agnostic button primitive that turns an options object into an HTML string for a themed button, or a link styled as one. It is a pure function with no page logic. It performs no I/O and reads no files, environment variables or requests.

**Export**

`renderButton(options = {}) → string` (named export; there is no default export)

Returns the button's HTML, or throws an `Error` on invalid input. All options are optional individually, but at least one of `label` or `icon` is required:

- `label` (string): plain button text, escaped by this module.
- `variant` (`'primary'` | `'ghost'`): visual variant.
- `quiet` (boolean, default `false`): selects the chromeless look.
- `tone` (`'green'` | `'blue'` | `'red'`): colour tone, usable with either look.
- `icon` (string): trusted raw HTML, typically an inline `<svg>`, shown before the label.
- `type` (`'button'` | `'submit'` | `'reset'`, default `'button'`): the button's `type` attribute.
- `as` (`'button'` | `'a'`, default `'button'`): the element to render.
- `disabled` (boolean): disables the button.
- `className` (string): one or more extra classes.
- `attrs` (string): extra raw attributes, already escaped by the caller. This is how an anchor gets its `href`.

**Imports**

- `escapeHtml` from `'../utils/html.js'`: takes a value and returns it escaped for HTML. It is used on `label` and `type`.

**Styling dependency**

The classes emitted here are styled in `public/style.css`, which this module neither reads nor writes: `btn`, `btn--primary`, `btn--ghost`, `btn--quiet`, `btn--green`, `btn--blue`, `btn--red`.

## Rules

- Button output has exactly this form, with no whitespace or newlines between tags: `<button class="CLASSES" type="TYPE" disabled ATTRS>ICON LABEL</button>`. The attributes appear in that order, `disabled` is a bare attribute present only when truthy, and the icon and label spans sit directly against each other (the space shown between them is not emitted).
- Anchor output is `<a class="CLASSES" ATTRS>` followed by the icon and label spans and `</a>`. `type` and `disabled` are silently ignored for anchors: no attribute, `aria-disabled` or class is emitted for them.
- When `attrs` is empty or absent, no trailing space is left in the opening tag.
- The icon is wrapped as `<span class="btn__icon" aria-hidden="true">…</span>` and the label as `<span class="btn__label">…</span>`. The wrapper for a missing part is omitted entirely.
- Classes are space-separated in this order: base, variant, tone, `className`.
- The base class is `btn` normally and `btn--quiet` when `quiet` is truthy. A quiet button deliberately does not carry `btn` as well.
- Variant and tone each add `btn--<value>`, and both can be combined with each other and with `quiet`.
- `label` and `icon` count as missing only when null, undefined or the empty string. A label of `0` is therefore valid.
- If both are missing, throw an `Error` with the message ``renderButton requires at least one of `label` or `icon`.`` (including the backticks around the two names). This check comes before the tone check.
- Any tone other than the three named ones, null or undefined throws an `Error` with the message `renderButton tone must be one of green, blue, red; got "<tone>".` The empty string also throws. `teal` is a retired tone and must be rejected.
- `variant` is not validated: an unknown truthy value simply becomes `btn--<value>`, and a falsy one adds nothing.
- Any `as` value other than `'a'` renders a `<button>`, without an error.
- `icon`, `attrs`, `className` and `variant` are inserted raw, with no escaping. Escaping them is the caller's responsibility.
- An icon-only button is allowed and gets no automatic accessible name or warning. The caller supplies something like `aria-label` through `attrs`.
- Never emit inline styles or anything that suppresses the focus outline, because the global `:focus-visible` ring is relied on.