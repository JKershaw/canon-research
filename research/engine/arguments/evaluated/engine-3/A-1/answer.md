```js
const NUMERIC = /^(?:0x[0-9a-f]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/;
const NUMERIC_HEX = /^0x[0-9a-f]+$/i;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^[A-Za-z]$/;
const WORD_CHARACTER = /^[A-Za-z0-9_]$/;

const looksNumeric = (text) => NUMERIC.test(text) || NUMERIC_HEX.test(text);

/** Normalise "one name or an array of names" to an array of strings. */
const toNames = (value) =>
  [].concat(value ?? [])
    .filter((name) => typeof name === 'number' || (typeof name === 'string' && name !== ''))
    .map(String);

/** Read an own property, so names such as `toString` are never inherited. */
const getOwn = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/** Map every aliased name to the full list of names for the same option. */
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const key of Object.keys(alias)) {
    const names = [key, ...toNames(alias[key])];
    const merged = [...new Set(names.flatMap((name) => groups.get(name) ?? [name]))];
    for (const name of merged) groups.set(name, merged);
  }
  return groups;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @returns {object}
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildAliasGroups(options.alias ?? {});
  const namesOf = (name) => groups.get(name) ?? [name];

  const strings = new Set(toNames(options.string).flatMap(namesOf));
  const listedBooleans = new Set(toNames(options.boolean));
  const booleans = new Set([...listedBooleans].flatMap(namesOf));

  // Containers created here. Anything else came from the caller's defaults and
  // is copied before being changed.
  const owned = new WeakSet();
  const adopt = (container) => {
    owned.add(container);
    return container;
  };
  const ownChild = (node, key) => {
    const child = node[key];
    if (owned.has(child)) return child;
    node[key] = adopt(Array.isArray(child) ? [...child] : { ...child });
    return node[key];
  };

  const result = { _: adopt([]) };

  const convert = (name, value) =>
    typeof value === 'string' && !strings.has(name) && looksNumeric(value)
      ? Number(value)
      : value;

  /** Put a value at node[key], replacing or collecting any earlier value. */
  function store(node, key, name, value) {
    const current = getOwn(node, key);
    const replace =
      current === undefined ||
      (name !== '_' && (booleans.has(name) || typeof current === 'boolean'));

    if (replace) node[key] = value;
    else if (Array.isArray(current)) ownChild(node, key).push(value);
    else node[key] = adopt([current, value]);
  }

  /**
   * Find or create the nested object at node[key]. When only filling defaults,
   * returns null rather than disturb a value that is not an object.
   */
  function descend(node, key, name, fillOnly) {
    const current = getOwn(node, key);
    if (isPlainObject(current)) return ownChild(node, key);

    if (Array.isArray(current) && !booleans.has(name)) {
      const index = current.findLastIndex(isPlainObject);
      if (index !== -1) return ownChild(ownChild(node, key), index);
    }
    if (fillOnly && current !== undefined) return null;

    const child = adopt({});
    store(node, key, name, child);
    return child;
  }

  /** Set one (possibly dotted) name, without regard to its aliases. */
  function put(name, value, fillOnly = false) {
    const parts = name.split('.');
    if (parts.includes('__proto__') || parts.includes('constructor')) return;

    let node = result;
    for (let i = 0; i < parts.length - 1; i++) {
      node = descend(node, parts[i], parts.slice(0, i + 1).join('.'), fillOnly);
      if (node === null) return;
    }

    const key = parts[parts.length - 1];
    if (fillOnly && getOwn(node, key) !== undefined) return;
    store(node, key, name, value);
  }

  const isKnown = (name, arg) =>
    strings.has(name) ||
    booleans.has(name) ||
    groups.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  /** Set an option typed as `arg` under all its names, unless it is rejected. */
  function setOption(name, value, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const converted = convert(name, value);
    for (const each of namesOf(name)) put(each, converted);
  }

  const valueless = (name) => (strings.has(name) ? '' : true);

  /**
   * Set an option that may take the next word as its value.
   * Returns whether the word was taken.
   */
  function setWithNext(name, next, isBoolean, arg) {
    if (next !== undefined) {
      if (isBoolean) {
        if (next === 'true' || next === 'false') {
          setOption(name, next === 'true', arg);
          return true;
        }
      } else if (!OPTION_LIKE.test(next)) {
        setOption(name, next, arg);
        return true;
      }
    }
    setOption(name, valueless(name), arg);
    return false;
  }

  /** Handle `--name`, `--name=value` and `--no-name`. */
  function parseLong(arg, next) {
    const equals = arg.indexOf('=');
    if (equals !== -1) {
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setOption(name, listedBooleans.has(name) ? text !== 'false' : text, arg);
      return false;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
      return false;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, allBooleans || booleans.has(name), arg);
  }

  /** The value a character takes from the rest of its group, if any. */
  function attachedValue(character, rest) {
    const text = rest.join('');
    if (LETTER.test(character)) {
      if (text.startsWith('=')) return text.slice(1);
      if (/\d\.?$/.test(text)) return text;
    }
    if (text === '-') return text;
    if (rest.length > 1 && !WORD_CHARACTER.test(rest[0])) return text;
    return undefined;
  }

  /** Handle a single-dash group such as `-abc`, `-n5` or `-n=value`. */
  function parseShort(arg, next) {
    const characters = [...arg.slice(1)];
    const last = characters.length - 1;

    for (let i = 0; i < last; i++) {
      const value = attachedValue(characters[i], characters.slice(i + 1));
      if (value !== undefined) {
        setOption(characters[i], value, arg);
        return false;
      }
      setOption(characters[i], valueless(characters[i]), arg);
    }

    const name = characters[last];
    // An empty next word is never taken by the short form.
    return setWithNext(name, next === '' ? undefined : next, booleans.has(name), arg);
  }

  // Boolean options start with a value. If several names of one option are
  // listed, a default under any of the listed names is honoured.
  for (const name of listedBooleans) {
    const source = [name, ...namesOf(name)].find(
      (each) => listedBooleans.has(each) && getOwn(defaults, each) !== undefined,
    );
    const value = source === undefined ? false : convert(source, defaults[source]);
    for (const each of namesOf(name)) {
      if (each !== '_') put(each, value); // `_` always stays an array
    }
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const rest = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      if (parseLong(arg, words[i + 1])) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseShort(arg, words[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) result._.push(convert('_', arg));
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    // Names of one option are set together, so if this one has a value then the
    // option was given (or already filled in) and `put` leaves it alone.
    for (const each of namesOf(name)) put(each, defaults[name], true);
  }

  if (options['--']) {
    result['--'] = rest;
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Dotted name after a plain value:** `--a 1 --a.b 2` gives `a` the array `[1, {b: 2}]`, mirroring the `[{c: false}, 1]` case. If `a` already holds an array containing an object, the dotted value goes into that object. A true or false value is replaced.
- **Dotted defaults:** a default for `a.b` never alters an `a` that was given as a plain value, so `--a 5` stays `5`.
- **Chained aliases:** `{a: 'b', b: 'c'}` makes all three names one option.
- **Aliases of booleans:** repeated values replace each other under every name, so the names always agree.
- **Boolean defaults:** a numeric-looking text default for a boolean option is converted to a number, because only the "other" defaults are exempt from conversion.
- **Odd forms:** `--no-name=value` sets an option called `no-name`, and `--=x` sets the empty name.
- **Letters:** "letter" in single-dash groups means ASCII letters.
- **Caller's data:** objects and arrays passed in `default` are copied before being changed, so your originals are never modified.

It needs Node 18 or later, for `findLastIndex`.