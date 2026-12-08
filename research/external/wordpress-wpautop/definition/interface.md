# Interface

Language: JavaScript, a single ECMAScript module file named `autop.mjs`, no dependencies, runnable on Node.js 24.

```js
import autop from './autop.mjs';
autop(text);          // same as autop(text, true)
autop(text, br);      // br: boolean
// returns a string
```

Accepted inputs, which are the only inputs the behaviour is defined for:

- `text` is a JavaScript string. Every character is TAB, LF, CR, a printable ASCII character (U+0020 to U+007E), or a non-ASCII character from the Basic Multilingual Plane other than U+0085 and the surrogate range.
- `text` contains none of the placeholder strings the definition introduces (`<!-- nl -->`, `<KEEP-NL />`, `slot-`).
- `br`, when passed, is `true` or `false`.

Behaviour outside these inputs is unspecified. That includes NUL, VT, FF and other control characters.

Results are compared as exact strings. Each rule in `spec.json` has a stable id. The root is `autop`, and `requires` lists the rules each one depends on. The `conventions` field applies to every rule.
