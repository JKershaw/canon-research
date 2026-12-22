This follows minimist-style parsing. I haven't run it.

```js
// Turns command-line words into an object of options, with ordinary words in `_`.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Names such as `toString`, `constructor` and `__proto__`.
const isBuiltIn = (name) => name in Object.prototype;

const isPrimitive = (x) =>
  x === null || (typeof x !== 'object' && typeof x !== 'function');

const looksNumeric = (x) =>
  typeof x === 'string' &&
  (/^0x[0-9a-f]+$/i.test(x) ||
    /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/.test(x));

// One or two dashes followed by something that is not a dash.
const looksLikeOption = (word) => /^--?[^-]/.test(word);

const toNames = (value) =>
  [].concat(value)
    .filter((x) => x !== undefined && x !== null && x !== '' && typeof x !== 'boolean')
    .map(String);

function buildAliases(spec) {
  const aliases = new Map();
  for (const key of Object.keys(spec || {})) {
    const names = toNames(spec[key]);
    aliases.set(key, names);
    for (const name of names) {
      // Later entries overwrite earlier ones, so groups are never merged.
      aliases.set(name, [key, ...names.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts || {};
  const words = Array.from(args || [], String);
  const defaults = options.default || {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const allBooleans = options.boolean === true;
  const booleans = new Set(toNames(options.boolean));
  const aliases = buildAliases(options.alias);
  const aliasesOf = (name) => aliases.get(name) || [];

  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  const argv = { _: [] };

  // Containers created here. Anything else came from the caller's defaults and
  // is copied before being modified.
  const created = new WeakSet([argv, argv._]);

  function writable(parent, key) {
    const current = parent[key];
    if (created.has(current)) return current;
    let copy;
    if (Array.isArray(current)) {
      copy = current.slice();
    } else {
      const proto = Object.getPrototypeOf(current);
      if (proto !== Object.prototype && proto !== null) return current;
      copy = { ...current };
    }
    created.add(copy);
    parent[key] = copy;
    return copy;
  }

  // Is there already something in the result under this (possibly dotted) name?
  function has(name) {
    if (isBuiltIn(name)) return true;
    let node = argv;
    for (const part of name.split('.')) {
      if (isPrimitive(node) || !hasOwn(node, part)) return false;
      node = node[part];
    }
    return true;
  }

  // Store a value under one name, collecting repeats into an array.
  function store(name, value) {
    if (name === '_') {
      argv._.push(value);
      return;
    }

    const parts = name.split('.');
    if (parts.includes('__proto__') || parts.includes('constructor')) return;
    const last = parts.pop();

    let node = argv;
    for (const part of parts) {
      if (!hasOwn(node, part) || node[part] === undefined) {
        const child = {};
        created.add(child);
        node[part] = child;
      } else if (isPrimitive(node[part])) {
        throw new TypeError(
          `Cannot set "${name}": "${part}" already holds a plain value`
        );
      }
      node = writable(node, part);
    }

    const current = hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      writable(node, last).push(value);
    } else {
      const list = [current, value];
      created.add(list);
      node[last] = list;
    }
  }

  function isKnown(name, arg) {
    return (
      (allBooleans && arg.startsWith('--') && !arg.includes('=')) ||
      strings.has(name) ||
      booleans.has(name) ||
      aliases.has(name)
    );
  }

  // Set an option and its aliases. `arg` is the argument as typed, and is
  // absent when the value comes from `default`.
  function setOption(name, raw, arg) {
    const names = [name, ...aliasesOf(name)];
    const reserved = names.find(isBuiltIn);
    if (reserved !== undefined) {
      throw new Error(`Invalid option name: "${reserved}"`);
    }
    if (arg !== undefined && unknown && !isKnown(name, arg) && unknown(arg) === false) {
      return;
    }
    const value = !strings.has(name) && looksNumeric(raw) ? Number(raw) : raw;
    for (const each of names) store(each, value);
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Set an option that may take the next word. Returns how many words it took.
  function setWithNext(name, next, arg, booleanOnly) {
    if (next !== undefined) {
      if (!booleanOnly && !looksLikeOption(next)) {
        setOption(name, next, arg);
        return 1;
      }
      if (next === 'true' || next === 'false') {
        setOption(name, next === 'true', arg);
        return 1;
      }
    }
    setOption(name, emptyValue(name), arg);
    return 0;
  }

  function parseLong(arg, next) {
    const equals = arg.indexOf('=', 3);
    if (equals !== -1) {
      if (arg[2] === '=') throw new Error(`Missing option name: "${arg}"`);
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
      return 0;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, arg, allBooleans || isBoolean(name));
  }

  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const last = chars.pop();

    for (let i = 0; i < chars.length; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('') + last;
      const isLetter = /^[A-Za-z]$/.test(name);

      if (isLetter && rest[0] === '=') {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        rest === '-' ||
        (isLetter && /\d\.?$/.test(rest)) ||
        (i + 1 < chars.length && /^[^\p{L}\p{Nd}_]/u.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }

    // An empty word is never taken by a single-dash option.
    return setWithNext(last, next === '' ? undefined : next, arg, isBoolean(last));
  }

  // Booleans start from their default, or false.
  const hasDefault = (name) => hasOwn(defaults, name) && defaults[name] !== undefined;
  const listed = [...booleans].filter((name) => name !== '_');
  for (const name of listed) {
    if (hasDefault(name)) setOption(name, defaults[name]);
  }
  for (const name of listed) {
    if (hasDefault(name)) continue;
    for (const each of [name, ...aliasesOf(name)]) {
      if (!has(each)) store(each, false);
    }
  }

  const separator = words.indexOf('--');
  const parsed = separator === -1 ? words : words.slice(0, separator);
  const literal = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < parsed.length; i++) {
    const arg = parsed[i];
    if (arg.startsWith('--')) {
      i += parseLong(arg, parsed[i + 1]);
    } else if (arg.startsWith('-') && arg !== '-') {
      i += parseGroup(arg, parsed[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        argv._.push(!strings.has('_') && looksNumeric(arg) ? Number(arg) : arg);
      }
      if (options.stopEarly) {
        for (const word of parsed.slice(i + 1)) argv._.push(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (has(name)) continue;
    // Work out what is missing first, so that a name listed as its own alias
    // still receives the value twice.
    const missing = [name, ...aliasesOf(name)].filter((each) => !has(each));
    for (const each of missing) store(each, defaults[name]);
  }

  if (options['--']) {
    argv['--'] = literal;
  } else {
    for (const word of literal) argv._.push(word);
  }

  return argv;
}
```

Where the definition left things open, I chose the following:

- **Caller's defaults:** arrays and plain objects in `default` are copied before being modified, so repeated calls don't affect each other.
- **Two aliased booleans:** if both names are listed in `boolean` and only one has a default, both get that default, whatever the listing order.
- **Numeric text as a boolean's default:** a default such as `'5'` for a `boolean` option becomes a number, like any other option value. All other defaults are left exactly as given.
- **Ignored dotted names:** something like `--a.__proto__.b 5` leaves nothing behind, not even an empty `a`, but it still uses up its value.
- **Built-in names as aliases:** using an option that has an alias such as `toString` throws, just as using that name directly does.
- **Non-English letters:** in single-dash groups, accented and other Unicode letters count as letters when deciding whether the rest of the group is a value.