This hasn't been run or tested.

```js
const LETTER = /^\p{L}$/u;
const WORD_CHARACTER = /^[\p{L}\p{Nd}_]$/u;
const ENDS_IN_NUMBER = /\d\.?$/;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;

const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

/** Normalise "one name or an array of names" (or nothing) to an array. */
function toList(value) {
  return [value]
    .flat()
    .filter((v) => v !== undefined && v !== null && v !== '' && typeof v !== 'boolean')
    .map(String);
}

function toNumberIfNumeric(text) {
  return HEX.test(text) || DECIMAL.test(text) ? Number(text) : text;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Split a dotted name into keys, or return null if it must be ignored. */
function toPath(name) {
  const path = name.split('.');
  if (path.some((key) => UNSAFE_KEYS.has(key))) return null;
  // `_` is always the array of ordinary words, so nothing can nest inside it.
  if (path[0] === '_' && path.length > 1) return null;
  return path;
}

/** Map every aliased name to the shared set of all its names, itself included. */
function buildAliases(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const group = new Set();
    for (const member of [name, ...toList(others)]) {
      // Entries that share a name are merged into one group.
      for (const n of groups.get(member) ?? [member]) group.add(n);
    }
    for (const member of group) groups.set(member, group);
  }
  return groups;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args words, e.g. process.argv.slice(2)
 * @param {object} [opts] string, boolean, alias, default, stopEarly, '--', unknown
 * @returns {object} options by name, with ordinary words in `_`
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const aliases = buildAliases(options.alias);
  const namesOf = (name) => [...(aliases.get(name) ?? [name])];
  const booleans = new Set(toList(options.boolean));
  const strings = new Set(toList(options.string).flatMap(namesOf));
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));

  const result = { _: [] };
  // Nested objects created here, as opposed to objects supplied as defaults.
  const owned = new Set();

  /**
   * Find or create the object that holds the last key of `path`. A value in
   * the way is replaced if `overwrite` is set; otherwise null is returned.
   */
  function parentOf(path, overwrite) {
    let node = result;
    for (const key of path.slice(0, -1)) {
      const current = Object.hasOwn(node, key) ? node[key] : undefined;
      if (!owned.has(current)) {
        let child;
        if (current === undefined || overwrite) child = {};
        else if (isPlainObject(current)) child = { ...current };
        else return null;
        owned.add(child);
        node[key] = child;
      }
      node = node[key];
    }
    return node;
  }

  /** Record a given value under one name, collecting repeats in an array. */
  function store(name, value) {
    const path = toPath(name);
    if (!path) return;
    const node = parentOf(path, true);
    const key = path.at(-1);
    const current = Object.hasOwn(node, key) ? node[key] : undefined;

    if (Array.isArray(current) && (name === '_' || !booleans.has(name))) {
      current.push(value);
    } else if (
      current === undefined ||
      typeof current === 'boolean' ||
      booleans.has(name)
    ) {
      node[key] = value;
    } else {
      node[key] = [current, value];
    }
  }

  /** Set a value under every name of an option, wherever none is present. */
  function fill(name, value) {
    for (const n of namesOf(name)) {
      const path = toPath(n);
      const node = path && parentOf(path, false);
      if (node && !Object.hasOwn(node, path.at(-1))) node[path.at(-1)] = value;
    }
  }

  function isKnown(name, arg) {
    return (
      strings.has(name) ||
      booleans.has(name) ||
      aliases.has(name) ||
      (allBooleans && arg.startsWith('--') && !arg.includes('='))
    );
  }

  /** Set an option from the command line, under all of its names. */
  function set(name, value, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const converted =
      typeof value === 'string' && !strings.has(name) ? toNumberIfNumeric(value) : value;
    for (const n of namesOf(name)) store(n, converted);
  }

  /** Set an option that may take the next word. Returns true if it did. */
  function setFromNext(name, arg, next) {
    const asBoolean = isBoolean(name) || (allBooleans && arg.startsWith('--'));
    if (next !== undefined) {
      if (asBoolean) {
        if (next === 'true' || next === 'false') {
          set(name, next === 'true', arg);
          return true;
        }
      } else if (!LOOKS_LIKE_OPTION.test(next)) {
        set(name, next, arg);
        return true;
      }
    }
    set(name, strings.has(name) ? '' : true, arg);
    return false;
  }

  /** Parse a `--name` word. Returns true if the next word was used. */
  function parseLong(arg, next) {
    const equals = arg.indexOf('=', 2);
    if (equals > 2) {
      const name = arg.slice(2, equals);
      const value = arg.slice(equals + 1);
      set(name, booleans.has(name) ? value !== 'false' : value, arg);
      return false;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      set(arg.slice(5), false, arg);
      return false;
    }
    return setFromNext(arg.slice(2), arg, next);
  }

  /** Parse a `-abc` word. Returns true if the next word was used. */
  function parseGroup(arg, next) {
    const chars = [...arg.slice(1)];
    const last = chars.length - 1;

    for (let i = 0; i < last; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = LETTER.test(name);

      if (rest === '-') {
        set(name, rest, arg);
        return false;
      }
      if (isLetter && rest.startsWith('=')) {
        set(name, rest.slice(1), arg);
        return false;
      }
      if (
        (isLetter && ENDS_IN_NUMBER.test(rest)) ||
        (i + 1 < last && !WORD_CHARACTER.test(chars[i + 1]))
      ) {
        set(name, rest, arg);
        return false;
      }
      set(name, strings.has(name) ? '' : true, arg);
    }

    // Unlike `--name`, a group never takes an empty string.
    return setFromNext(chars[last], arg, next === '' ? undefined : next);
  }

  const all = args.map(String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const rest = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    if (arg.startsWith('--')) {
      if (parseLong(arg, words[i + 1])) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, words[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(strings.has('_') ? arg : toNumberIfNumeric(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  // Listed booleans go first, so that a default given only under an unlisted
  // alias of one finds the option already filled in and has no effect.
  const defaultFor = (name) => (Object.hasOwn(defaults, name) ? defaults[name] : undefined);
  for (const name of booleans) {
    const source = namesOf(name).find(
      (n) => booleans.has(n) && defaultFor(n) !== undefined,
    );
    fill(name, source === undefined ? false : defaultFor(source));
  }
  for (const [name, value] of Object.entries(defaults)) {
    if (value !== undefined) fill(name, value);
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

- **Overlapping alias entries:** entries that share a name are merged, so with `{a: 'b', b: 'c'}` setting any of the three sets all of them.
- **Conflicting nesting:** in `--a 5 --a.b 6`, the later nested form replaces the plain value, giving `{a: {b: 6}}`. Defaults never overwrite something that was given, and your default objects are not mutated.
- **Ignored names:** any dotted name containing `__proto__` or `constructor` is ignored, as is anything nested under `_`. Other inherited names such as `toString` work as normal options.
- **Rejected options:** an option rejected by `unknown` counts as not given, so its default still applies.
- **`-b=false` on a boolean:** this gives the string `'false'`, because the conversion rule only covers the `--name=value` form.
- **Letters:** "letter" and "digit" include non-English ones, so `-é=5` works.