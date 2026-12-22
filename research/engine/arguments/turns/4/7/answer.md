The module below implements your definition. I haven't run it, because I have no way to execute code here.

```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{M}\p{N}_]/u;
const ENDS_IN_NUMBER = /\d\.?$/;
// Three or more dashes deliberately do not match: such words can be values.
const LOOKS_LIKE_OPTION = /^--?[^-]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const looksNumeric = (text) => NUMBER.test(text) || HEX.test(text);

const toNames = (value) => [].concat(value ?? []).filter(Boolean).map(String);

const isUnsafe = (key) => key === '__proto__' || key === 'constructor';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Maps each name to the other names set along with it. Aliases do not chain. */
function buildAliases(spec) {
  const entries = Object.entries(spec ?? {}).map(([name, others]) => [
    name,
    [...new Set(toNames(others))].filter((other) => other !== name),
  ]);
  const aliases = new Map(entries);
  const explicit = new Set(aliases.keys());

  for (const [name, others] of entries) {
    for (const other of others) {
      // A name with its own entry keeps exactly what that entry says.
      if (explicit.has(other)) continue;
      const group = new Set(aliases.get(other));
      for (const peer of [name, ...others]) {
        if (peer !== other) group.add(peer);
      }
      aliases.set(other, [...group]);
    }
  }
  return aliases;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts] string, boolean, alias, default, stopEarly, '--', unknown
 * @returns {object} option values, with loose words in `_`
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const aliases = buildAliases(options.alias);
  const aliasesOf = (name) => aliases.get(name) ?? [];

  // `_` always holds the loose words, so it cannot be an on/off option.
  const booleans = new Set(
    allBooleans ? [] : toNames(options.boolean).filter((name) => name !== '_'),
  );
  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));
  const isDeclared = (name) =>
    strings.has(name) || booleans.has(name) || aliases.has(name);
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const result = { _: [] };
  // Containers made here. Anything else came from `default` and belongs to the
  // caller, so it is copied before being changed.
  const owned = new WeakSet([result, result._]);
  const own = (container) => {
    owned.add(container);
    return container;
  };

  /** True if the name has a value, or if a value on its path blocks it. */
  function isTaken(name) {
    let node = result;
    for (const key of name.split('.')) {
      if (!isPlainObject(node)) return true;
      if (!hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  function assign(name, value) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;
    const last = path.pop();

    let node = result;
    for (const key of path) {
      const child = hasOwn(node, key) ? node[key] : undefined;
      if (child === undefined) {
        node[key] = own({});
      } else if (!isPlainObject(child)) {
        throw new TypeError(
          `Cannot set option "${name}": "${key}" already has a plain value`,
        );
      } else if (!owned.has(child)) {
        node[key] = own({ ...child });
      }
      node = node[key];
    }

    const current = hasOwn(node, last) ? node[last] : undefined;
    const replace =
      current === undefined ||
      typeof current === 'boolean' ||
      (name !== '_' && isBoolean(name));

    if (replace) {
      node[last] = value;
    } else if (!Array.isArray(current)) {
      node[last] = own([current, value]);
    } else if (owned.has(current)) {
      current.push(value);
    } else {
      node[last] = own([...current, value]);
    }
  }

  /** Give a value to a name and its aliases wherever none is set yet. */
  function fill(name, value) {
    for (const target of [name, ...aliasesOf(name)]) {
      if (!isTaken(target)) assign(target, value);
    }
  }

  /** Record a typed option, unless `unknown` rejects it. */
  function setOption(name, raw, arg, known = isDeclared(name)) {
    if (!known && unknown && unknown(arg) === false) return;
    const convert =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw);
    const value = convert ? Number(raw) : raw;
    assign(name, value);
    for (const other of aliasesOf(name)) assign(other, value);
  }

  // On/off options start from their default, or false. Real defaults go first
  // so that a listed alias without one cannot hide them.
  for (const name of booleans) {
    if (hasOwn(defaults, name) && defaults[name] !== undefined) {
      fill(name, defaults[name]);
    }
  }
  for (const name of booleans) fill(name, false);

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const rest = separator === -1 ? [] : args.slice(separator + 1);

  /** Handle `--name`, `--name value`, `--name=value` and `--no-name`.
   *  Returns how many following words were used. */
  function readLong(arg, next) {
    const withValue = /^--([^=]+)=(.*)$/s.exec(arg);
    if (withValue) {
      const [, name, text] = withValue;
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    const known = allBooleans && !arg.includes('=') ? true : undefined;

    const negated = /^--no-(.+)$/s.exec(arg);
    if (negated) {
      setOption(negated[1], false, arg, known);
      return 0;
    }

    const name = arg.slice(2);
    const takesWord =
      next !== undefined &&
      !LOOKS_LIKE_OPTION.test(next) &&
      !allBooleans &&
      !isBoolean(name);

    if (takesWord) {
      setOption(name, next, arg, known);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', arg, known);
      return 1;
    }
    setOption(name, emptyValue(name), arg, known);
    return 0;
  }

  /** Handle a single-dash group. Returns how many following words were used. */
  function readShort(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const attached = chars.slice(i + 1).join('');

      if (attached.startsWith('=')) {
        setOption(name, attached.slice(1), arg);
        return 0;
      }

      // A lone punctuation character at the end is its own option, except `-`.
      const punctuated =
        attached === '-' ||
        (i + 1 < lastIndex && STARTS_WITH_PUNCTUATION.test(attached));
      const numbered = LETTER.test(name) && ENDS_IN_NUMBER.test(attached);
      if (punctuated || numbered) {
        setOption(name, attached, arg);
        return 0;
      }

      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // An empty next word is left alone here, unlike after a double dash.
    if (next && !LOOKS_LIKE_OPTION.test(next) && !isBoolean(name)) {
      setOption(name, next, arg);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', arg);
      return 1;
    }
    setOption(name, emptyValue(name), arg);
    return 0;
  }

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (word.startsWith('--')) {
      i += readLong(word, words[i + 1]);
    } else if (word.startsWith('-') && word.length > 1) {
      i += readShort(word, words[i + 1]);
    } else {
      if (!unknown || unknown(word) !== false) {
        const convert = !strings.has('_') && looksNumeric(word);
        result._.push(convert ? Number(word) : word);
      }
      if (options.stopEarly) {
        for (const later of words.slice(i + 1)) result._.push(later);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!isTaken(name)) fill(name, defaults[name]);
  }

  if (options['--']) {
    result['--'] = rest;
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```

Where the definition was open, I chose the following:

- **Aliases:**
  - The order of entries in `alias` doesn't matter, and a name's own entry always wins.
  - If two options share an alias, typing the alias sets both.
- **Repeats of a boolean alias:** these replace the earlier value, as they do for the option itself, so the two names stay in step.
- **Defaults:**
  - They are used as given, so text that looks like a number stays text.
  - Your `default` objects and arrays are never changed by parsing, though an unused default array or object is returned as the same reference.
  - A default that conflicts with something typed is skipped (for example, `a.b` when the user typed `--a 1`).
- **Nesting under a list:** `--a 1 --a 2 --a.b 3` fails like the single-value case. This also stops input such as `--_.length=0` from damaging `_`.
- **Built-in names:** options such as `--toString 5` work as ordinary options.
- **`--no-name=value`:** this is read as an option literally called `no-name`.
- **Digits with `=`:** `-1=x` drops the `=`, as it does for letters.
- **Accented and non-Latin letters:** these count as letters in single-dash groups, not punctuation.