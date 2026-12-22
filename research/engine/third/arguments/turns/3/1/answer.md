This module uses no dependencies. I haven't run it.

```js
const NUMBER = /^(?:0x[0-9a-f]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/i;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const LETTER = /^[A-Za-z]$/;
const WORD_CHAR = /^\w$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);

function isPlainObject(x) {
  if (!isObject(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === Object.prototype || proto === null;
}

function toNumberIfNumeric(text) {
  // Hex digits and the 0x prefix may be any case, but an exponent must be a lowercase "e".
  if (!NUMBER.test(text)) return text;
  if (!/^0x/i.test(text) && text.includes('E')) return text;
  return Number(text);
}

function nameList(value) {
  return [].concat(value).filter((x) => typeof x === 'string' && x !== '');
}

/** Split a dotted name, or return null if it must never be set. */
function pathOf(name) {
  const parts = name.split('.');
  return parts.includes('__proto__') || parts.includes('constructor') ? null : parts;
}

/** Map every aliased name to the Set of all names for the same option. */
function buildGroups(alias) {
  const groups = new Map();
  const groupOf = (name) => {
    if (!groups.has(name)) groups.set(name, new Set([name]));
    return groups.get(name);
  };
  for (const key of Object.keys(alias)) {
    groupOf(key);
    for (const other of nameList(alias[key])) {
      const target = groupOf(key);
      const source = groupOf(other);
      if (target === source) continue;
      for (const name of source) {
        target.add(name);
        groups.set(name, target);
      }
    }
  }
  return groups;
}

/** Step into obj[key] for a dotted name, keeping any value already there. */
function descend(obj, key) {
  const current = hasOwn(obj, key) ? obj[key] : undefined;
  if (isObject(current)) return current;
  if (Array.isArray(current)) {
    const last = current[current.length - 1];
    if (isObject(last)) return last;
    const added = {};
    current.push(added);
    return added;
  }
  const created = {};
  obj[key] =
    current === undefined || typeof current === 'boolean' ? created : [current, created];
  return created;
}

/** Set a default, never overwriting parsed values or modifying the caller's objects. */
function fillDefault(result, name, value) {
  const path = pathOf(name);
  if (!path) return;
  const last = path.pop();
  let obj = result;
  for (const key of path) {
    if (!hasOwn(obj, key)) obj[key] = {};
    else if (isPlainObject(obj[key])) obj[key] = { ...obj[key] };
    else return;
    obj = obj[key];
  }
  if (!hasOwn(obj, last)) obj[last] = value;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(nameList(options.boolean));
  const strings = new Set(nameList(options.string));
  const groups = buildGroups(options.alias ?? {});
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));

  const result = { _: [] };
  const given = new Set();

  function assign(name, value, replace) {
    const path = pathOf(name);
    if (!path) return;
    const last = path.pop();
    const obj = path.reduce(descend, result);
    const current = hasOwn(obj, last) ? obj[last] : undefined;

    // `_` always has to remain the array of plain words.
    if (name === '_') current.push(value);
    else if (current === undefined || replace || typeof current === 'boolean') obj[last] = value;
    else if (Array.isArray(current)) current.push(value);
    else obj[last] = [current, value];
  }

  function setOption(name, raw, arg) {
    const known =
      strings.has(name) ||
      booleans.has(name) ||
      groups.has(name) ||
      (allBooleans && arg.startsWith('--') && !arg.includes('='));
    if (unknown && !known && unknown(arg) === false) return;

    const value = typeof raw === 'string' && !isString(name) ? toNumberIfNumeric(raw) : raw;
    const replace = isBoolean(name);
    for (const each of namesOf(name)) {
      given.add(each);
      assign(each, value, replace);
    }
  }

  const emptyValue = (name) => (isString(name) ? '' : true);

  /** Set an option that may use the next word. Returns true if it took it. */
  function setWithNext(name, next, asBoolean, arg) {
    if (asBoolean) {
      if (next === 'true' || next === 'false') {
        setOption(name, next === 'true', arg);
        return true;
      }
    } else if (next !== undefined && !LOOKS_LIKE_OPTION.test(next)) {
      setOption(name, next, arg);
      return true;
    }
    setOption(name, emptyValue(name), arg);
    return false;
  }

  /** Parse a single-dash group. Returns true if it took the next word. */
  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (LETTER.test(name) && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return false;
      }
      if (
        rest === '-' ||
        (LETTER.test(name) && /\d\.?$/.test(rest)) ||
        (i + 1 < lastIndex && !WORD_CHAR.test(chars[i + 1]))
      ) {
        setOption(name, rest, arg);
        return false;
      }
      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // An empty word is never taken by a short option.
    return setWithNext(name, next === '' ? undefined : next, isBoolean(name), arg);
  }

  const input = args ?? [];
  const separator = input.indexOf('--');
  const words = separator === -1 ? input : input.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : input.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      if (equals !== -1) {
        const name = arg.slice(2, equals);
        const text = arg.slice(equals + 1);
        setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        setOption(arg.slice(5), false, arg);
      } else {
        const name = arg.slice(2);
        if (setWithNext(name, next, allBooleans || isBoolean(name), arg)) i++;
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, next)) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(isString('_') ? arg : toNumberIfNumeric(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  // Collect the values for options that were not given.
  const fills = [];
  const hasDefault = (name) => hasOwn(defaults, name) && defaults[name] !== undefined;
  for (const name of booleans) {
    // Several names of one option may be listed; any of them can hold the default.
    const source = namesOf(name).find((n) => booleans.has(n) && hasDefault(n));
    fills.push([name, source === undefined ? false : defaults[source]]);
  }
  for (const name of Object.keys(defaults)) {
    if (hasDefault(name) && !isBoolean(name)) fills.push([name, defaults[name]]);
  }

  // Shallow names go first so that a default for `a` can be extended by one for `a.b`.
  const depth = ([name]) => name.split('.').length;
  fills.sort((x, y) => depth(x) - depth(y));
  for (const [name, value] of fills) {
    if (given.has(name)) continue;
    for (const each of namesOf(name)) fillDefault(result, each, value);
  }

  if (options['--']) result['--'] = afterSeparator;
  else for (const word of afterSeparator) result._.push(word);

  return result;
}
```

Where the definition left things open, I chose the following:

- **Chained aliases:** `{a: 'b', b: 'c'}` makes all three names the same option.
- **Dotted name over a plain value:** `--a 5 --a.b 1` gives `a: [5, {b: 1}]`, so nothing is lost. If `a` was only `true` or `false`, the object replaces it.
- **Conflicting defaults:** a default for `a.b` is skipped if `a` was given a plain value. Your `default` objects are never modified.
- **Undefined defaults:** a default of `undefined` counts as no default.
- **Booleans and aliases:** repeated values replace each other under every name of a boolean option, so its aliases always agree.
- **`_` as an option:** `--_=x` adds to the plain words, and `_` always stays an array.
- **Empty name:** `--=value` sets the option with the empty name.
- **Letters:** in single-dash groups, "letter" means ASCII `A–Z` and `a–z`.
- **Hexadecimal:** the `0X` prefix is accepted as well as `0x`.