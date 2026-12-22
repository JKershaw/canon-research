```js
// Command-line argument parser: turns an array of words into an object.

const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;

/** Listed names from an option that may be missing, one name or an array. */
function toList(value) {
  return [].concat(value ?? []).filter(Boolean).map(String);
}

/**
 * Converts a value that looks like a number, looking through single-item
 * arrays (`[5]` becomes 5). Anything else is returned untouched.
 */
function toNumber(value) {
  let inner = value;
  while (Array.isArray(inner) && inner.length === 1) inner = inner[0];
  if (typeof inner !== 'string' && typeof inner !== 'number') return value;
  const text = String(inner);
  return DECIMAL.test(text) || HEX.test(text) ? Number(inner) : value;
}

/** True for words such as `-x`, `--x` and `-5`, but not `-` or `---x`. */
function looksLikeOption(word) {
  return /^--?[^-]/.test(word);
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Rejects names every object already has, such as `toString`. */
function assertUsableName(name) {
  if (name in Object.prototype) {
    throw new Error(`Invalid option name: ${name}`);
  }
}

/**
 * Maps each name to the other names it sets. When entries share a name, the
 * last entry that mentions it wins; entries are never merged.
 */
function buildAliases(entries) {
  const aliases = new Map();
  for (const key of Object.keys(entries)) {
    const others = toList(entries[key]);
    aliases.set(key, others);
    for (const other of others) {
      const rest = aliases.get(key).filter((name) => name !== other);
      aliases.set(other, [key, ...rest]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));
  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const strings = new Set();
  for (const name of toList(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const result = { _: [] };

  // Containers created here. Any other array or object came from
  // `opts.default` and is copied before being changed, so the caller's
  // options are never modified.
  const ours = new WeakSet([result, result._]);

  function writable(parent, key) {
    const value = parent[key];
    if (ours.has(value)) return value;
    let copy;
    if (Array.isArray(value)) copy = Array.from(value);
    else if (isPlainObject(value)) copy = { ...value };
    else return value;
    ours.add(copy);
    parent[key] = copy;
    return copy;
  }

  /** The object at `parent[key]`, created if missing, ready to be changed. */
  function descend(parent, key, name) {
    const current = Object.hasOwn(parent, key) ? parent[key] : undefined;
    if (current === undefined) {
      const created = {};
      ours.add(created);
      parent[key] = created;
      return created;
    }
    if (
      current === null ||
      (typeof current !== 'object' && typeof current !== 'function')
    ) {
      throw new TypeError(
        `Cannot set "${name}": "${key}" already holds ${JSON.stringify(current)}`
      );
    }
    return writable(parent, key);
  }

  /** Stores a value under one name, collecting repeats into an array. */
  function place(name, value) {
    assertUsableName(name);
    const path = name.split('.');
    if (path.includes('__proto__') || path.includes('constructor')) return;

    const last = path.pop();
    let node = result;
    for (const key of path) node = descend(node, key, name);

    const current = Object.hasOwn(node, last) ? node[last] : undefined;
    if (
      current === undefined ||
      typeof current === 'boolean' ||
      booleans.has(name)
    ) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      const list = writable(node, last);
      list[list.length] = value;
    } else {
      const list = [current, value];
      ours.add(list);
      node[last] = list;
    }
  }

  /** Whether the result already has something under a (dotted) name. */
  function isSet(name) {
    const path = name.split('.');
    if (path.length === 1) return name in result;
    let node = result;
    for (const key of path) {
      if (node === null || typeof node !== 'object') return false;
      if (!Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  function isKnown(name, arg) {
    return (
      strings.has(name) ||
      booleans.has(name) ||
      aliases.has(name) ||
      (allBooleans && arg.startsWith('--') && !arg.includes('='))
    );
  }

  /** Sets a name and its aliases. `arg` is absent for starting values. */
  function setOption(name, value, arg) {
    assertUsableName(name);
    if (arg !== undefined && unknown && !isKnown(name, arg)) {
      if (unknown(arg) === false) return;
    }
    const keepText = strings.has(name);
    for (const target of [name, ...aliasesOf(name)]) {
      const raw = keepText || strings.has(target);
      place(target, raw ? value : toNumber(value));
    }
  }

  function addWord(word) {
    if (!Array.isArray(result._)) {
      throw new TypeError(
        `Cannot add the word ${JSON.stringify(word)}: "_" is not an array`
      );
    }
    const list = writable(result, '_');
    list[list.length] = word;
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  /**
   * Sets an option that may take the following word as its value.
   * Returns true if that word was used.
   */
  function setWithNext(name, next, asBoolean, arg) {
    if (asBoolean) {
      if (next === 'true' || next === 'false') {
        setOption(name, next === 'true', arg);
        return true;
      }
    } else if (next !== undefined && !looksLikeOption(next)) {
      setOption(name, next, arg);
      return true;
    }
    setOption(name, emptyValue(name), arg);
    return false;
  }

  /** Handles `--name`, `--name=value` and `--no-name`. */
  function readLong(arg, next) {
    const equals = arg.indexOf('=', 2);
    if (equals === 2 && arg.includes('=', 3)) {
      throw new Error(`Invalid argument, option name is missing: ${arg}`);
    }
    if (equals > 2) {
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return false;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
      return false;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, allBooleans || isBoolean(name), arg);
  }

  /** Handles a single-dash group such as `-abc`, `-n5` or `-n=5`. */
  function readGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);

      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return false;
      }
      if (
        rest === '-' ||
        (isLetter && /\d\.?$/.test(rest)) ||
        (i + 1 < lastIndex && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return false;
      }
      setOption(name, emptyValue(name), arg);
    }

    // An empty word is never taken as the value of a single-dash option.
    const name = chars[lastIndex];
    return setWithNext(name, next || undefined, isBoolean(name), arg);
  }

  // Starting values of boolean options.
  for (const name of booleans) {
    const start = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
    setOption(name, start === undefined ? false : start);
  }

  // Everything after the first `--` is left alone.
  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const untouched = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      if (readLong(arg, words[i + 1])) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (readGroup(arg, words[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWord(strings.has('_') ? arg : toNumber(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) addWord(word);
        break;
      }
    }
  }

  // Remaining defaults, stored exactly as given.
  for (const name of Object.keys(defaults)) {
    if (booleans.has(name) || isSet(name)) continue;
    for (const target of [name, ...aliasesOf(name)]) {
      place(target, defaults[name]);
    }
  }

  if (options['--']) {
    result['--'] = untouched;
  } else {
    for (const word of untouched) addWord(word);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Your options are never modified.** Arrays and objects from `default` are copied before anything is added to them.
- **Built-in names:** setting a name like `toString` through an alias also throws. A `default` for such a name is skipped, unless the name is also in `boolean`, which throws.
- **Ignored dotted names:** `--a.__proto__.b 5` leaves no trace, not even an empty `a`. It still uses up its value and is still reported to `unknown`.
- **String options:** a `string` option keeps its text even when the value arrives through a non-string alias.
- **Single-dash groups:** groups are split by whole characters, so an emoji isn't cut in half. "Letter" in the `-a/b` rule means A to Z only.

It needs Node 16.9 or later, because it uses `Object.hasOwn`.