This parser follows the familiar minimist-style conventions, but departs from them where they silently lose or misread what was typed. I haven't run it.

```js
/**
 * Turn command-line words into an object.
 *
 *   parse(process.argv.slice(2), { boolean: 'force', alias: { f: 'force' } })
 *
 * Undeclared options take the next word as their value unless it looks like
 * an option. Numeric-looking values become numbers when that is safe; declare
 * an option in `string` to keep exactly what was typed ('_' does this for
 * positional words).
 */

// Names that would clobber the result's own structure or its prototype.
const RESERVED = new Set(['_', '--', '__proto__']);

const DECIMAL = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX = /^0x[0-9a-f]+$/i;
const NEGATIVE = /^-(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
const OFF = /^(?:false|no|off|0)$/i;

const isNumeric = (word) => DECIMAL.test(word) || HEX.test(word);

/** Convert to a number, unless doing so would damage an identifier. */
function convert(word) {
  if (!isNumeric(word)) return word;
  if (/^-?0\d/.test(word)) return word; // 007, 01234: zeros are significant
  const n = Number(word);
  if (!Number.isFinite(n)) return word;
  const plainInteger = /^-?\d+$/.test(word) || HEX.test(word);
  if (plainInteger && !Number.isSafeInteger(n)) return word; // long IDs
  return n;
}

const toList = (v) =>
  v === undefined || v === null || typeof v === 'boolean' ? [] : [].concat(v).map(String);

const copy = (v) => (Array.isArray(v) ? v.slice() : v);

export default function parse(args, opts) {
  if (args === undefined || args === null) args = [];
  if (!Array.isArray(args)) {
    throw new TypeError('parse: args must be an array of strings');
  }
  opts = opts || {};
  const unknown = opts.unknown;
  if (unknown !== undefined && unknown !== null && typeof unknown !== 'function') {
    throw new TypeError('parse: opts.unknown must be a function');
  }

  const words = Array.from(args, String);
  const allBoolean = opts.boolean === true;

  // --- Declarations -------------------------------------------------------
  // Every name maps to a group; aliased names share the same group.
  const groups = new Map();

  function groupOf(name) {
    let group = groups.get(name);
    if (!group) {
      group = {
        names: [name],
        known: false,
        string: false,
        boolean: false,
        fallback: undefined,
        isSet: false,
        value: undefined,
      };
      groups.set(name, group);
    }
    return group;
  }

  function declare(name) {
    const group = groupOf(name);
    group.known = true;
    return group;
  }

  // Aliases first, so that later declarations reach the whole group.
  for (const [name, others] of Object.entries(opts.alias || {})) {
    const target = declare(name);
    for (const other of toList(others)) {
      const source = declare(other);
      if (source === target) continue;
      for (const n of source.names) {
        target.names.push(n);
        groups.set(n, target);
      }
    }
  }
  for (const name of toList(opts.string)) declare(name).string = true;
  for (const name of toList(opts.boolean)) declare(name).boolean = true;
  for (const [name, value] of Object.entries(opts.default || {})) {
    const group = declare(name);
    if (group.fallback === undefined) group.fallback = value;
  }
  // If an option is declared as both, keeping its text loses the least.
  for (const group of groups.values()) {
    if (group.string) group.boolean = false;
  }

  const rawPositionals = groups.has('_') && groups.get('_').string;
  // "-5" is a negative number unless the program declares digit options.
  const digitOptions = [...groups.keys()].some((name) => /^\d$/.test(name));

  const isNegativeNumber = (word) => !digitOptions && NEGATIVE.test(word);
  const looksLikeOption = (word) =>
    word.length > 1 && word[0] === '-' && !isNegativeNumber(word);

  // --- Storing ------------------------------------------------------------
  const positionals = [];
  let afterDashes = [];

  const accepted = (word) => !unknown || unknown(word) !== false;
  const isKnown = (name) =>
    !RESERVED.has(name) && groups.has(name) && groups.get(name).known;

  /** Text given explicitly, as in --name=text, -n=text or --name text. */
  function interpret(group, text) {
    if (group.string) return text;
    if (group.boolean) return !OFF.test(text);
    return convert(text);
  }

  function store(name, value) {
    if (RESERVED.has(name)) return;
    const group = groupOf(name);
    // Flags: the last one wins. Values: repeats collect into an array.
    if (
      !group.isSet ||
      group.boolean ||
      value === false ||
      typeof group.value === 'boolean'
    ) {
      group.value = value;
    } else if (Array.isArray(group.value)) {
      group.value.push(value);
    } else {
      group.value = [group.value, value];
    }
    group.isSet = true;
  }

  /** Value of an option with nothing attached; may consume the next word. */
  function readNext(name, i, flagByDefault) {
    const group = groups.get(name) || {};
    const next = words[i + 1];
    if (group.boolean || (flagByDefault && !group.string)) {
      if (next === 'true' || next === 'false') {
        return { value: next === 'true', used: 1 };
      }
      return { value: true, used: 0 };
    }
    if (next !== undefined && !looksLikeOption(next)) {
      return { value: interpret(group, next), used: 1 };
    }
    return { value: group.string ? '' : true, used: 0 };
  }

  // --- Option words -------------------------------------------------------
  // Both return how many following words were consumed.

  function parseLong(word, i) {
    const eq = word.indexOf('=', 2);
    if (eq !== -1) {
      const name = word.slice(2, eq);
      if (isKnown(name) || accepted(word)) {
        store(name, interpret(groups.get(name) || {}, word.slice(eq + 1)));
      }
      return 0;
    }

    const name = word.slice(2);
    // An option really declared as "no-something" is not a negation.
    if (name.startsWith('no-') && name.length > 3 && !isKnown(name)) {
      const positive = name.slice(3);
      if (allBoolean || isKnown(positive) || accepted(word)) store(positive, false);
      return 0;
    }

    const ok = allBoolean || isKnown(name) || accepted(word);
    // Consume the value even when rejected, so it doesn't become positional.
    const { value, used } = readNext(name, i, allBoolean);
    if (ok) store(name, value);
    return used;
  }

  function parseShort(word, i) {
    const letters = Array.from(word.slice(1));
    let verdict; // ask `unknown` at most once per word
    const allowed = (name) => {
      if (isKnown(name)) return true;
      if (verdict === undefined) verdict = accepted(word);
      return verdict;
    };

    for (let j = 0; j < letters.length; j++) {
      const name = letters[j];
      const ok = allowed(name);
      const group = groups.get(name) || {};
      const rest = letters.slice(j + 1).join('');

      if (rest === '') {
        const { value, used } = readNext(name, i, false);
        if (ok) store(name, value);
        return used;
      }

      let attached;
      if (rest[0] === '=') {
        attached = rest.slice(1); // -n=5
      } else if (group.string) {
        attached = rest; // -ofile
      } else if (!group.boolean && (isNumeric(rest) || /^[^\p{L}\p{N}_]/u.test(rest))) {
        attached = rest; // -n5, -f/path
      }

      if (attached !== undefined) {
        if (ok) store(name, interpret(group, attached));
        return 0;
      }
      if (ok) store(name, true);
    }
    return 0;
  }

  // --- Main loop ----------------------------------------------------------
  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (word === '--') {
      afterDashes = words.slice(i + 1);
      break;
    }
    if (looksLikeOption(word) && !word.startsWith('--=')) {
      i += word.startsWith('--') ? parseLong(word, i) : parseShort(word, i);
      continue;
    }

    if (accepted(word)) positionals.push(rawPositionals ? word : convert(word));
    if (opts.stopEarly) {
      // The rest belongs to someone else: keep it verbatim, "--" included.
      for (const later of words.slice(i + 1)) positionals.push(later);
      break;
    }
  }

  // --- Result -------------------------------------------------------------
  const result = { _: positionals };
  if (opts['--']) {
    result['--'] = afterDashes;
  } else {
    for (const word of afterDashes) positionals.push(word);
  }

  for (const group of new Set(groups.values())) {
    let value;
    if (group.isSet) value = group.value;
    else if (group.fallback !== undefined) value = group.fallback;
    else if (group.boolean) value = false;
    else continue;

    for (const name of group.names) {
      // Copy arrays so aliases, and the caller's defaults, stay independent.
      if (!RESERVED.has(name)) result[name] = copy(value);
    }
  }
  return result;
}
```

**Misuse it guards against**
- **Prototype tampering:** `--__proto__` is never stored. `--_` can't overwrite the positional array either.
- **Damaged identifiers:** `007`, `+15551234567` and integers too large to be exact stay strings. Values like `1.10` still become `1.1`, so declare version-like options in `string`.
- **Flags that mean the opposite:** for declared booleans, `--force=no`, `=off`, `=0` and `=false` all give `false`.
- **Shared defaults:** array defaults are copied, so changing a result can't affect the next parse. Other objects used as defaults are still shared.
- **Wrong input type:** passing a string instead of an array throws an error, as does a non-function `unknown`.

**Choices where the definition was open**
- **`unknown`:** it receives the word as typed, for undeclared options and for positional words before `--`. Returning `false` drops that word, along with any value an option took. Options named in `alias` or `default` count as declared.
- **`boolean: true`:** this makes bare `--name` options flags and treats them as known. `--name=value`, short options and declared strings still take values.
- **Repeats:** repeated values collect into an array, while for flags the last one wins. `--no-name` resets the option to `false`.
- **Declared strings:** `-ofile` means `o: 'file'`, and a string option with no value gives `''`. To pass a value starting with a dash, use `--name=-value`.
- **Negative numbers:** `-5` is a number, unless you declare a digit as an option.
- **`--`:** when true, the words after `--` go into `result['--']`; otherwise they join `_`. They are never converted to numbers.
- **`stopEarly`:** everything after the first positional word is kept exactly as typed, including any `--`, so it can be passed on to another command.
- **Dotted names:** `--a.b` is stored under the key `'a.b'`, not as a nested object.

The result is a plain object, so use `Object.hasOwn(result, name)` when looking up names you don't control, such as `constructor`.