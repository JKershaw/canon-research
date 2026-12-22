```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);

const isObject = (x) =>
  (typeof x === 'object' && x !== null) || typeof x === 'function';

const getOwn = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined);

// Plain assignment to `__proto__` would change the prototype instead of
// creating a property.
function put(obj, key, value) {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

// Not `list.push()`: an option such as `--a.push` can shadow that method.
function append(list, value) {
  list[list.length] = value;
}

function toNames(x) {
  return [x]
    .flat()
    .filter((n) => (typeof n === 'string' && n !== '') || typeof n === 'number')
    .map(String);
}

const looksNumeric = (x) =>
  typeof x === 'number' ||
  (typeof x === 'string' && (NUMBER.test(x) || HEX.test(x)));

function toNumberIfNumeric(x) {
  if (looksNumeric(x)) return Number(x);
  if (Array.isArray(x) && x.length === 1 && looksNumeric(x[0])) {
    // [NaN] and [Infinity] do not read as numbers, so they stay arrays.
    return Number.isFinite(Number(x[0])) ? Number(x[0]) : x;
  }
  return x;
}

// Maps each name to the names set along with it. When several entries mention
// a name, the last one wins.
function buildAliases(spec) {
  const aliases = new Map();
  for (const key of Object.keys(spec)) {
    const names = toNames(spec[key]);
    aliases.set(key, names);
    for (const name of names) {
      const others = aliases.get(key).filter((other) => other !== name);
      aliases.set(name, [key, ...others]);
    }
  }
  return aliases;
}

// The listed names plus every name that sets, or is set by, one of them.
function withAliases(listed, aliases) {
  const all = new Set(listed);
  for (const [name, others] of aliases) {
    if (listed.has(name)) others.forEach((other) => all.add(other));
    if (others.some((other) => listed.has(other))) all.add(name);
  }
  return all;
}

function hasPath(obj, name) {
  let node = obj;
  for (const key of name.split('.')) {
    if (!isObject(node) || !Object.hasOwn(node, key)) return false;
    node = node[key];
  }
  return true;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown =
    typeof options.unknown === 'function' ? options.unknown : null;

  const allBooleans = options.boolean === true;
  const aliases = buildAliases(options.alias ?? {});
  const booleans = new Set(toNames(options.boolean));
  const booleanLike = withAliases(booleans, aliases);
  const strings = withAliases(new Set(toNames(options.string)), aliases);

  const argv = { _: [] };

  function setPath(name, value, isDefault = false) {
    if (name === '_') {
      append(argv._, value);
      return;
    }

    const keys = name.split('.');
    let node = argv;

    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (keys.length > 1 && UNSAFE_PARTS.has(key)) return;
      // Writing an array's length would drop items or throw.
      if (key === 'length' && Array.isArray(node)) return;

      const current = getOwn(node, key);

      if (i === keys.length - 1) {
        if (
          current === undefined ||
          typeof current === 'boolean' ||
          booleans.has(key)
        ) {
          put(node, key, value);
        } else if (Array.isArray(current)) {
          append(current, value);
        } else {
          put(node, key, [current, value]);
        }
        return;
      }

      if (isObject(current)) {
        node = current;
      } else {
        // A typed `--a.b` replaces a plain value in `a`, but a default must
        // not wipe out a value that is already there.
        if (isDefault && current !== undefined) return;
        const child = {};
        put(node, key, child);
        node = child;
      }
    }
  }

  function setAll(name, value, isDefault) {
    setPath(name, value, isDefault);
    for (const other of aliases.get(name) ?? []) {
      setPath(other, value, isDefault);
    }
  }

  function setOption(name, raw) {
    setAll(name, strings.has(name) ? raw : toNumberIfNumeric(raw));
  }

  function isKnown(name, arg) {
    return (
      strings.has(name) ||
      booleans.has(name) ||
      aliases.has(name) ||
      (allBooleans && arg.startsWith('--') && !arg.includes('='))
    );
  }

  function handleOption(name, raw, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    setOption(name, raw);
  }

  // Handles an option with no attached value. Returns how many following
  // words it used.
  function handleWithNext(name, next, isBoolean, arg) {
    if (next !== undefined && !isBoolean && !LOOKS_LIKE_OPTION.test(next)) {
      handleOption(name, next, arg);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      handleOption(name, next === 'true', arg);
      return 1;
    }
    handleOption(name, strings.has(name) ? '' : true, arg);
    return 0;
  }

  function handleLong(arg, next) {
    // Searching from index 3 skips the `=` of `--=...`, handled below.
    const eq = arg.startsWith('--=') ? -1 : arg.indexOf('=', 3);
    if (eq !== -1) {
      const name = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      handleOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      handleOption(arg.slice(5), false, arg);
      return 0;
    }
    const name = arg.slice(2);
    return handleWithNext(name, next, allBooleans || booleanLike.has(name), arg);
  }

  function handleGroup(arg, next) {
    const chars = [...arg.slice(1)];

    for (let j = 0; j < chars.length - 1; j++) {
      const char = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(char);

      if (isLetter && rest.startsWith('=')) {
        handleOption(char, rest.slice(1), arg);
        return 0;
      }

      const takesRest =
        rest === '-' ||
        (isLetter && /\d\.?$/.test(rest)) ||
        (chars.length - j > 2 && /^\W/.test(rest));
      if (takesRest) {
        handleOption(char, rest, arg);
        return 0;
      }

      handleOption(char, strings.has(char) ? '' : true, arg);
    }

    const last = chars[chars.length - 1];
    // An empty word is never taken by a single-dash option.
    return handleWithNext(last, next || undefined, booleanLike.has(last), arg);
  }

  for (const name of booleans) {
    // `_` always stays the array of ordinary words.
    if (name !== '_') setOption(name, getOwn(defaults, name) ?? false);
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      i += handleLong(arg, words[i + 1]);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += handleGroup(arg, words[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        append(argv._, strings.has('_') ? arg : toNumberIfNumeric(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) append(argv._, word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!hasPath(argv, name)) setAll(name, defaults[name], true);
  }

  if (options['--']) {
    argv['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) append(argv._, word);
  }

  return argv;
}
```

I haven't run this. It needs Node 16.9 or later for `Object.hasOwn`.

Where the definition left something open, I chose the following:

- **Dotted name over a plain value:** `--a 5 --a.b 3` gives `{a: {b: 3}}`. A default for `a.b` never overwrites a plain value already in `a`, so `--no-a` stays `false`.
- **Undotted `--constructor` and `--__proto__`:** these become ordinary properties of the result and never touch any prototype.
- **`--a.length` when `a` is an array:** this is ignored, because setting it would drop items or throw.
- **Overlapping alias entries:** a name counts as a `string` or `boolean` alias if it sets a listed option or is set by one.
- **`_` listed in `boolean`:** `_` still starts as an empty array, not `false`.
- **Characters outside the basic Unicode range:** an emoji in a single-dash group counts as one character.