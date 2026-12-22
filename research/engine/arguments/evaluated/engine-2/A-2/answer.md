```js
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const LOOKS_LIKE_OPTION = /^--?[^-]/;

/** Normalise "one name or an array of names" into an array of strings. */
function toNames(value) {
  return [].concat(value)
    .filter((name) => name != null && name !== '' && typeof name !== 'boolean')
    .map(String);
}

/**
 * Convert a value that looks like a number, returning anything else unchanged.
 * Arrays only matter for starting values, where `[5]` counts as 5.
 */
function toNumber(value) {
  if (typeof value === 'number') return value;
  let item = value;
  while (Array.isArray(item) && item.length === 1) item = item[0];
  if (!['string', 'number', 'bigint'].includes(typeof item)) return value;
  const text = String(item);
  return HEX.test(text) || DECIMAL.test(text) ? Number(text) : value;
}

function isContainer(value) {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

function isUnsafePart(part) {
  return part === '__proto__' || part === 'constructor';
}

/** Read own properties only, so inherited members never count as values. */
function getOwn(object, key) {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function hasPath(object, name) {
  const parts = name.split('.');
  const last = parts.pop();
  let target = object;
  for (const part of parts) {
    target = getOwn(target, part);
    if (!isContainer(target)) return false;
  }
  return Object.hasOwn(target, last);
}

function assertAllowedName(name) {
  if (name in Object.prototype) {
    throw new Error(`Invalid option name: ${name}`);
  }
}

/** Map every name to the other names in the last alias entry mentioning it. */
function buildAliases(entries) {
  const aliases = new Map();
  for (const key of Object.keys(entries || {})) {
    const names = toNames(entries[key]);
    aliases.set(key, names);
    for (const name of names) {
      const others = aliases.get(key).filter((other) => other !== name);
      aliases.set(name, [key, ...others]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts || {};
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

  const result = { _: [] };

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  const isKnown = (name, arg) =>
    (allBooleans && arg.startsWith('--') && !arg.includes('='))
    || strings.has(name)
    || booleans.has(name)
    || aliases.has(name);

  /** Store a value under one (possibly dotted) name, ignoring aliases. */
  function assign(name, value) {
    assertAllowedName(name);
    const parts = name.split('.');
    const last = parts.length - 1;
    let target = result;

    for (let i = 0; i <= last; i++) {
      const part = parts[i];
      if (isUnsafePart(part)) return;
      if (!isContainer(target)) {
        const parent = parts.slice(0, i).join('.');
        throw new TypeError(`Cannot set "${name}": "${parent}" already holds a plain value`);
      }

      const current = getOwn(target, part);
      if (i < last) {
        if (current === undefined) target[part] = {};
        target = target[part];
      } else if (
        current === undefined
        || typeof current === 'boolean'
        || booleans.has(part)
      ) {
        target[part] = value;
      } else if (Array.isArray(current)) {
        Array.prototype.push.call(current, value);
      } else {
        target[part] = [current, value];
      }
    }
  }

  /** Store a value under a name and all of its aliases. */
  function assignAll(name, value) {
    assign(name, value);
    for (const other of aliasesOf(name)) assign(other, value);
  }

  function setOption(name, raw, arg) {
    assertAllowedName(name);
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    assignAll(name, strings.has(name) ? raw : toNumber(raw));
  }

  function addWord(word) {
    if (!Array.isArray(result._)) {
      throw new TypeError(`Cannot add "${word}": "_" does not hold an array`);
    }
    // Not `result._.push`, which an option such as --_.push could shadow.
    Array.prototype.push.call(result._, word);
  }

  /**
   * Set an option that has no attached value, using the next word if allowed.
   * Returns true if the next word was used.
   */
  function setFromNext(name, next, booleanLike, arg) {
    if (next !== undefined && !booleanLike && !LOOKS_LIKE_OPTION.test(next)) {
      setOption(name, next, arg);
      return true;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', arg);
      return true;
    }
    setOption(name, strings.has(name) ? '' : true, arg);
    return false;
  }

  /** Handle `--...`. Returns true if the next word was used. */
  function parseLong(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=');

    if (equals > 0) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return false;
    }
    if (equals === 0 && body.includes('=', 1)) {
      throw new Error(`Invalid option: ${arg}`);
    }
    if (body.startsWith('no-') && body.length > 3) {
      setOption(body.slice(3), false, arg);
      return false;
    }
    return setFromNext(body, next, allBooleans || isBoolean(body), arg);
  }

  /** Handle `-abc`. Returns true if the next word was used. */
  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const last = chars.length - 1;

    for (let i = 0; i < last; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);

      if (isLetter && rest[0] === '=') {
        setOption(name, rest.slice(1), arg);
        return false;
      }
      if (
        rest === '-'
        || (isLetter && /\d\.?$/.test(rest))
        || (i + 1 < last && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return false;
      }
      setOption(name, strings.has(name) ? '' : true, arg);
    }

    // An empty word is never taken by a single-dash option.
    const name = chars[last];
    return setFromNext(name, next || undefined, isBoolean(name), arg);
  }

  for (const name of booleans) {
    const start = getOwn(defaults, name);
    const value = start === undefined ? false : start;
    assignAll(name, strings.has(name) ? value : toNumber(value));
  }

  const all = Array.from(args, String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const trailing = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--')) {
      if (parseLong(arg, next)) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, next)) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWord(strings.has('_') ? arg : toNumber(arg));
      }
      if (options.stopEarly) {
        words.slice(i + 1).forEach(addWord);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!hasPath(result, name)) assignAll(name, defaults[name]);
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    trailing.forEach(addWord);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Built-in names:** a whole name such as `toString` or `constructor` throws wherever it would be set, including through an alias, a default or `boolean`, not only when typed. It throws before `unknown` is called.
- **Inherited properties:** only an object's own properties count as existing values. `--toString.x 5` therefore gives `{toString: {x: 5}}` and leaves the shared built-in function alone.
- **Unsafe parts on plain values:** `--x 5 --x.constructor.y 1` is silently ignored, because a name with an unsafe part sets nothing. `--x 5 --x.y 1` throws.
- **Letters in single-dash groups:** only ASCII letters, digits and underscore count as "letter, digit or underscore", so `-aéb` gives `a` the value `éb`. Groups are split by whole characters, so an emoji is not cut in half.