```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const LETTER = /^[A-Za-z]$/;

const looksNumeric = (text) => NUMBER.test(text) || HEX.test(text);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const isUnsafe = (path) => path.includes('__proto__') || path.includes('constructor');

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Normalise "one name or an array of names" to an array of strings. */
function toNames(value) {
  return [value]
    .flat()
    .filter((name) => name != null && name !== '' && typeof name !== 'boolean')
    .map(String);
}

/** Map every aliased name to the full set of names it shares a value with. */
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const key of Object.keys(alias)) {
    const merged = new Set();
    for (const name of [key, ...toNames(alias[key])]) {
      for (const member of groups.get(name) ?? [name]) merged.add(member);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const allBooleans = options.boolean === true;
  const booleans = new Set(toNames(options.boolean));
  const groups = buildAliasGroups(options.alias ?? {});
  const namesOf = (key) => groups.get(key) ?? [key];
  const strings = new Set(toNames(options.string).flatMap((key) => [...namesOf(key)]));

  const isBoolean = (key) => [...namesOf(key)].some((name) => booleans.has(name));
  const isKnown = (key) => strings.has(key) || booleans.has(key) || groups.has(key);

  const words = [];
  const result = { _: words };

  // Store a value given on the command line under a single name.
  function put(name, value) {
    const path = name.split('.');
    if (isUnsafe(path)) return;

    // `_` always stays an array of words.
    if (path[0] === '_') {
      if (path.length === 1) words.push(value);
      return;
    }

    const last = path.pop();
    let node = result;
    for (const part of path) {
      // A plain value in the way gives way to the nested object.
      if (!hasOwn(node, part) || !isPlainObject(node[part])) node[part] = {};
      node = node[part];
    }

    const current = hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[last] = [current, value];
    }
  }

  // Store a fallback under a single name, never overwriting what is there.
  function fill(name, value) {
    const path = name.split('.');
    if (isUnsafe(path)) return;

    const last = path.pop();
    let node = result;
    for (const part of path) {
      if (!hasOwn(node, part)) {
        node[part] = {};
      } else if (isPlainObject(node[part])) {
        // Copy, since this may be an object the caller passed as a default.
        node[part] = { ...node[part] };
      } else {
        return;
      }
      node = node[part];
    }
    if (!hasOwn(node, last)) node[last] = value;
  }

  // Set an option and all its aliases, unless `unknown` rejects it.
  function setOption(key, raw, arg, known = isKnown(key)) {
    if (unknown && !known && unknown(arg) === false) return;
    const convert = typeof raw === 'string' && !strings.has(key) && looksNumeric(raw);
    const value = convert ? Number(raw) : raw;
    for (const name of namesOf(key)) put(name, value);
  }

  const emptyValue = (key) => (strings.has(key) ? '' : true);

  // Work out an option's value from the following word, if it may take it.
  function readNext(key, next, asBoolean) {
    if (next !== undefined) {
      if (asBoolean) {
        if (next === 'true' || next === 'false') {
          return { value: next === 'true', used: 1 };
        }
      } else if (!LOOKS_LIKE_OPTION.test(next)) {
        return { value: next, used: 1 };
      }
    }
    return { value: emptyValue(key), used: 0 };
  }

  // Both parsers return how many following words they consumed.
  function parseLong(arg, next) {
    const equals = arg.indexOf('=');
    if (equals > 2) {
      const key = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setOption(key, booleans.has(key) ? text !== 'false' : text, arg);
      return 0;
    }

    const covered = allBooleans && equals === -1;

    if (arg.startsWith('--no-') && arg.length > 5) {
      const key = arg.slice(5);
      setOption(key, false, arg, covered || isKnown(key));
      return 0;
    }

    const key = arg.slice(2);
    const { value, used } = readNext(key, next, covered || isBoolean(key));
    setOption(key, value, arg, covered || isKnown(key));
    return used;
  }

  function parseShort(arg, next) {
    const chars = Array.from(arg.slice(1));

    for (let i = 0; i < chars.length - 1; i++) {
      const key = chars[i];
      const following = chars[i + 1];
      const rest = chars.slice(i + 1).join('');
      const isLetter = LETTER.test(key);

      if (isLetter && following === '=') {
        setOption(key, rest.slice(1), arg);
        return 0;
      }

      const endsInDigit = isLetter && /\d\.?$/.test(rest);
      const startsWithSymbol = /\W/.test(following) && i + 2 < chars.length;
      if (rest === '-' || endsInDigit || startsWithSymbol) {
        setOption(key, rest, arg);
        return 0;
      }

      setOption(key, emptyValue(key), arg);
    }

    const key = chars[chars.length - 1];
    // Unlike long options, a short option never takes an empty word.
    const { value, used } = readNext(key, next === '' ? undefined : next, isBoolean(key));
    setOption(key, value, arg);
    return used;
  }

  const separator = args.indexOf('--');
  const active = separator === -1 ? args : args.slice(0, separator);
  const unparsed = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < active.length; i++) {
    const arg = active[i];

    if (arg.startsWith('--')) {
      i += parseLong(arg, active[i + 1]);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += parseShort(arg, active[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        words.push(!strings.has('_') && looksNumeric(arg) ? Number(arg) : arg);
      }
      if (options.stopEarly) {
        for (const word of active.slice(i + 1)) words.push(word);
        break;
      }
    }
  }

  for (const key of Object.keys(defaults)) {
    if (defaults[key] === undefined) continue;
    // For a listed boolean, only a default under the listed name counts.
    if (isBoolean(key) && !booleans.has(key)) continue;
    for (const name of namesOf(key)) fill(name, defaults[key]);
  }
  for (const key of booleans) {
    for (const name of namesOf(key)) fill(name, false);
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

- **Chained aliases:** they merge into one group, so `{ a: 'b', b: 'c' }` makes all three names equivalent.
- **Conflicting nesting:** in `--a 1 --a.b 2`, the later nested object replaces the plain value instead of throwing. In the reverse order, `--a.b 2 --a 1` collects both into an array.
- **Defaults:** they are applied after parsing, so they never get collected into an array with given values. Default objects you pass in are never modified. A default of `undefined` counts as no default.
- **Options named `_`:** `--_ x` adds to the word list, and `--_.x` is ignored, so `_` is always an array.
- **Unsafe names:** `__proto__` and `constructor` are matched as whole dot-separated parts, so `--my-constructor` still works. If such a name has a safe alias, the safe alias is still set.
- **Missing name:** `--=value` has no name before the `=`, so it is treated as an option literally called `=value`.