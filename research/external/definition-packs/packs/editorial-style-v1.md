# Editorial style v1

`editorial-style.character` Give the reader a quiet editorial page with warm, uncluttered surfaces, legible type, strong contrast and a clear content hierarchy. The project may choose its own typographic layout and supporting colours.

`editorial-style.hooks` Load `./theme.css` in the document head after any other stylesheet or inline style block. Apply the `data-primary-action` attribute to the project's main action. The theme owns that action's text and background colours and the focus outline of keyboard-operable links and controls. Project styles must allow the theme to supply these properties.

`editorial-style.theme` The selected palette supplies `accent`, `accentText` and `focus` as six-digit hexadecimal colours. A deterministic renderer turns exactly those fields into `theme.css`, using the accent and accent text for `[data-primary-action]` and a three-pixel solid focus outline, offset by three pixels, for `:focus-visible`. The rendered stylesheet requires no other inputs, uses no imports and emits identical bytes for the same palette.
