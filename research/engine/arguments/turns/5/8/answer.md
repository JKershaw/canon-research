The parser is below. I haven't run it.

```js
const LETTER = /^[A-Za-z]$/;
const PUNCTUATION = /^\W/;
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_LIKE = /^--?[^-]/;
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;

const looksNumeric = (v) => typeof v === 'string' && (HEX.test(v) || DECIMAL.test(v));

const toNames = (v) =>
  [].concat(v).filter((n) => (typeof n === 'string' && n !== '') || typeof n === 'number').map(String);

const getOwn = (o, key) =>
  o !== null && o !== undefined && Object.hasOwn(o, key) ? o[key] : undefined;

/** Map of name -> the other names that are set along with it. */
function buildAliases(spec) {
  const aliases = new Map();
  const declared = Object.keys(spec);
  for (const key of declared) {
    aliases.set(key, [...new Set(toNames(spec[key]))].filter((n) => n !== key));
  }
  for (const key of declared) {
    const others = aliases.get(key);
    for (const name of others) {
      // An alias with an entry of its own keeps that entry.
      if (Object.hasOwn(spec, name)) continue;
      aliases.set(name, [key, ...others.filter((n) => n !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const booleans = new Set();
  for (const name of toNames(options.boolean)) {
    booleans.delete(name); // keep the position of the last mention
    booleans.add(name);
  }

  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  // True for a boolean option under any of its names.
  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((n) => booleans.has(n));

  const words = [];
  const argv = { _: words };

  // Containers created here. Anything else came from the caller's defaults
  // and is copied before being changed.
  const owned = new WeakSet([argv, words]);
  const own = (container) => {
    owned.add(container);
    return container;
  };

  const addWord = (word) => {
    // Not words.push(): `--_.push x` can shadow the method.
    Array.prototype.push.call(words, word);
  };

  // Does this path go through __proto__ or a built-in constructor?
  function isUnsafe(path) {
    let o = argv;
    for (const key of path) {
      if (key === '__proto__') return true;
      if (key === 'constructor' && typeof (o ?? {}).constructor === 'function') return true;
      o = getOwn(o, key);
    }
    return false;
  }

  function descend(o, key, name) {
    const current = getOwn(o, key);
    if (current === undefined) {
      o[key] = own({});
    } else if (current === null || typeof current !== 'object') {
      throw new TypeError(`Cannot set nested option "${name}": "${key}" already has a plain value`);
    } else if (!owned.has(current)) {
      o[key] = own(
        Array.isArray(current)
          ? current.slice()
          : Object.setPrototypeOf({ ...current }, Object.getPrototypeOf(current)),
      );
    }
    return o[key];
  }

  function store(name, value, replace) {
    if (name === '_') {
      addWord(value);
      return;
    }
    const path = name.split('.');
    if (isUnsafe(path)) return;

    const last = path.pop();
    let o = argv;
    for (const key of path) o = descend(o, key, name);

    const current = getOwn(o, last);
    if (replace || current === undefined || typeof current === 'boolean') {
      o[last] = value;
    } else if (!Array.isArray(current)) {
      o[last] = own([current, value]);
    } else if (owned.has(current)) {
      Array.prototype.push.call(current, value);
    } else {
      o[last] = own([...current, value]);
    }
  }

  function isSet(name) {
    const path = name.split('.');
    const last = path.pop();
    let o = argv;
    for (const key of path) o = getOwn(o, key);
    return o !== null && o !== undefined && Object.hasOwn(o, last);
  }

  const convert = (name, value) =>
    !strings.has(name) && looksNumeric(value) ? Number(value) : value;

  const isKnown = (name, arg) =>
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  function setOption(name, raw, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const value = convert(name, raw);
    const replace = isBoolean(name);
    store(name, value, replace);
    for (const other of aliasesOf(name)) store(other, value, replace || isBoolean(other));
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Boolean options start out with their default, or false.
  for (const name of booleans) {
    const value = convert(name, getOwn(defaults, name) ?? false);
    for (const n of [name, ...aliasesOf(name)]) {
      if (n !== '_') store(n, value, true);
    }
  }

  const separator = args.indexOf('--');
  const input = separator === -1 ? args : args.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : args.slice(separator + 1);

  // Sets an option that may use the next word; returns how many it used.
  function setWithNext(name, next, arg, onOff) {
    if (next !== undefined && !onOff && !OPTION_LIKE.test(next)) {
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

  function readDouble(arg, next) {
    const eq = arg.indexOf('=', 2);
    if (eq > 2) {
      const name = arg.slice(2, eq);
      const value = arg.slice(eq + 1);
      setOption(name, booleans.has(name) ? value !== 'false' : value, arg);
      return 0;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
      return 0;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, arg, allBooleans || isBoolean(name));
  }

  function readGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let j = 0; j < lastIndex; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = LETTER.test(name);

      if (isLetter && rest[0] === '=') {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        rest === '-' ||
        (isLetter && ENDS_IN_NUMBER.test(rest)) ||
        // A lone punctuation character at the very end is its own option.
        (j + 1 < lastIndex && PUNCTUATION.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // Unlike double-dash options, these do not take an empty word.
    return setWithNext(name, next === '' ? undefined : next, arg, isBoolean(name));
  }

  for (let i = 0; i < input.length; i++) {
    const arg = input[i];

    if (arg.startsWith('--')) {
      i += readDouble(arg, input[i + 1]);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += readGroup(arg, input[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) addWord(convert('_', arg));
      if (options.stopEarly) {
        for (const word of input.slice(i + 1)) addWord(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (isSet(name)) continue;
    for (const n of [name, ...aliasesOf(name)]) {
      if (!isSet(n)) store(n, defaults[name], false);
    }
  }

  if (options['--']) {
    argv['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) addWord(word);
  }

  return argv;
}
```

Where the definition left room, I chose the following:

- **Ignored names leave nothing behind.** `--a.__proto__.b 1` does not even create an empty `a`. Other inherited names such as `toString` work as ordinary options.
- **Your `default` objects are never modified.** If typed arguments or other defaults need to add to an object or array from `default`, it is copied first, so repeated calls with the same `opts` are safe.
- **Repeats of a `boolean` option replace the value under all its names.** With `v` as an alias of the boolean `verbose`, `-v5 -v6` gives 6 for both names.
- **Defaults only fill gaps.** A default is never collected alongside a value that is already there.
- **A nested default under a plain typed value is an error.** For example, `--a 1` with a default for `a.b` throws the same `TypeError` as `--a 1 --a.b 2`.