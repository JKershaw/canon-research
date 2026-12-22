```js
// Parse command-line words into an object. See the rules beside each step.

const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const looksNumeric = (word) => HEX.test(word) || DECIMAL.test(word);

// One or two dashes followed by something else; a lone "-" does not match.
const looksLikeOption = (word) => /^--?[^-]/.test(word);

const isBooleanWord = (word) => word === 'true' || word === 'false';

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Accepts a missing value, one name, or an array of names.
function toNames(value) {
  return [].concat(value)
    .filter((n) => (typeof n === 'string' && n !== '') || typeof n === 'number')
    .map(String);
}

// Split a dotted name into its parts, or return null if it must be ignored.
function toPath(name) {
  const path = name.split('.');
  return path.includes('__proto__') || path.includes('constructor') ? null : path;
}

// Map every aliased name to the set of all names for the same option.
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const key of Object.keys(alias)) {
    const merged = new Set([key, ...toNames(alias[key])]);
    // Join groups that share a name, so chained aliases act as one option.
    for (const name of [...merged]) {
      for (const other of groups.get(name) ?? []) merged.add(other);
    }
    for (const name of merged) groups.set(name, merged);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const allBoolean = options.boolean === true;
  const booleans = new Set(toNames(options.boolean));
  const strings = new Set(toNames(options.string));
  const groups = buildAliasGroups(options.alias ?? {});
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const words = [];
  const result = { _: words };

  const namesOf = (name) => groups.get(name) ?? [name];
  const anyNameIn = (name, set) => [...namesOf(name)].some((n) => set.has(n));
  const isText = (name) => anyNameIn(name, strings);
  const isBoolean = (name) => anyNameIn(name, booleans);
  const isKnown = (name) =>
    strings.has(name) || booleans.has(name) || groups.has(name);

  const convert = (value, text) =>
    typeof value === 'string' && !text && looksNumeric(value) ? Number(value) : value;

  const emptyValue = (name) => (isText(name) ? '' : true);

  // Store a value that was given on the command line under one name.
  function store(name, value) {
    const path = toPath(name);
    if (!path) return;

    // "_" always stays the array of ordinary words.
    if (path[0] === '_') {
      if (path.length === 1) words.push(value);
      return;
    }

    const last = path.pop();
    let target = result;
    for (const part of path) {
      // A plain value in the way gives way to the nested object.
      if (!hasOwn(target, part) || !isPlainObject(target[part])) target[part] = {};
      target = target[part];
    }

    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  // Store a default under one name, never disturbing anything already there.
  function storeDefault(name, value) {
    const path = toPath(name);
    if (!path) return;

    // Check the whole path first, so that a blocked default changes nothing.
    let probe = result;
    for (const [i, part] of path.entries()) {
      if (!hasOwn(probe, part)) break;
      if (i === path.length - 1) return;
      probe = probe[part];
      if (!isPlainObject(probe)) return;
    }

    const last = path.pop();
    let target = result;
    for (const part of path) {
      // Copy, because this may be an object that belongs to the caller.
      target[part] = hasOwn(target, part) ? { ...target[part] } : {};
      target = target[part];
    }
    target[last] = value;
  }

  // Set an option under all its names, unless `unknown` rejects it.
  function setOption(name, rawValue, arg, exempt = false) {
    if (unknown && !exempt && !isKnown(name) && unknown(arg) === false) return;
    const value = convert(rawValue, isText(name));
    for (const n of namesOf(name)) store(n, value);
  }

  // Decide what an option does with the following word.
  function takeNext(name, next, onlyBoolean) {
    if (next !== undefined) {
      if (onlyBoolean) {
        if (isBooleanWord(next)) return { value: next === 'true', used: 1 };
      } else if (!looksLikeOption(next)) {
        return { value: next, used: 1 };
      }
    }
    return { value: emptyValue(name), used: 0 };
  }

  // Both parsers return how many following words they used.
  function parseDouble(arg, next) {
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      const name = arg.slice(2, eq);
      const value = arg.slice(eq + 1);
      setOption(name, booleans.has(name) ? value !== 'false' : value, arg);
      return 0;
    }

    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg, allBoolean);
      return 0;
    }

    const name = arg.slice(2);
    const { value, used } = takeNext(name, next, allBoolean || isBoolean(name));
    setOption(name, value, arg, allBoolean);
    return used;
  }

  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const endsInNumber = /\d\.?$/.test(arg);
    let restStart = 1;

    for (let i = 0; i < chars.length - 1; i++) {
      const name = chars[i];
      const following = chars[i + 1];
      restStart += name.length;

      if (/[A-Za-z]/.test(name)) {
        if (following === '=') {
          setOption(name, arg.slice(restStart + 1), arg);
          return 0;
        }
        if (endsInNumber) {
          setOption(name, arg.slice(restStart), arg);
          return 0;
        }
      }

      const followingIsLast = i + 1 === chars.length - 1;
      if (/\W/.test(following) && (!followingIsLast || following === '-')) {
        setOption(name, arg.slice(restStart), arg);
        return 0;
      }

      setOption(name, emptyValue(name), arg);
    }

    const name = chars[chars.length - 1];
    // Unlike a double-dash option, this never takes an empty word.
    const { value, used } = takeNext(name, next === '' ? undefined : next, isBoolean(name));
    setOption(name, value, arg);
    return used;
  }

  const separator = args.indexOf('--');
  const input = separator === -1 ? args : args.slice(0, separator);
  const unparsed = separator === -1 ? [] : args.slice(separator + 1);
  const wordsAreText = isText('_');

  for (let i = 0; i < input.length; i++) {
    const arg = input[i];

    if (arg.startsWith('--')) {
      i += parseDouble(arg, input[i + 1]);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += parseGroup(arg, input[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) words.push(convert(arg, wordsAreText));
      if (options.stopEarly) {
        for (const word of input.slice(i + 1)) words.push(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (defaults[name] === undefined) continue;
    // For a boolean option, only a default under a listed name counts.
    if (isBoolean(name) && !booleans.has(name)) continue;
    for (const n of namesOf(name)) storeDefault(n, defaults[name]);
  }

  for (const name of booleans) {
    for (const n of namesOf(name)) storeDefault(n, false);
  }

  if (options['--']) {
    result['--'] = unparsed;
  } else {
    for (const word of unparsed) words.push(word);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Chained aliases:** `{ a: 'b', b: 'c' }` makes one option with three names.
- **Name conflicts:** for `--a 5 --a.b 6`, the nested object replaces the plain value, giving `{ a: { b: 6 } }`. A default never replaces something that was given.
- **Rejected options:** if `unknown` returns false for an option that has a default, the option counts as not given, so the default still applies.
- **`stopEarly` with `unknown`:** parsing stops at the first ordinary word even if `unknown` rejects that word.
- **`_` as an option name:** `--_ x` adds `x` to the ordinary words, so `_` is always an array.
- **Your inputs:** `args` and the objects in `default` are never modified. Names like `toString` work as normal options.
- **Letters in single-dash groups:** "letter" means ASCII `A–Z` and `a–z`.
- **`undefined` defaults:** a default of `undefined` counts as no default.