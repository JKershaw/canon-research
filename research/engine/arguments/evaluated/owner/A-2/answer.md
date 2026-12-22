```js
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;

function looksNumeric(value) {
  if (typeof value === 'number') return true;
  if (typeof value === 'string') return DECIMAL.test(value) || HEX.test(value);
  // Only a boolean option's starting value can be an array here.
  return Array.isArray(value) && value.length === 1 && looksNumeric(value[0]);
}

function toNumber(value) {
  return Array.isArray(value) ? toNumber(value[0]) : Number(value);
}

function toList(value) {
  return [].concat(value ?? []).filter(Boolean).map(String);
}

function isContainer(value) {
  return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

// Only own properties count, so names such as "toString" are safe to use.
function getOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function putOwn(object, key, value) {
  // An array's length cannot hold an arbitrary value without damaging its items.
  if (Array.isArray(object) && key === 'length') return;
  Object.defineProperty(object, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

function hasPath(object, name) {
  const keys = name.split('.');
  const last = keys.pop();
  let current = object;
  for (const key of keys) {
    current = getOwn(current, key);
    if (!isContainer(current)) return false;
  }
  return Object.prototype.hasOwnProperty.call(current, last);
}

function isUnsafe(key) {
  return key === '__proto__' || key === 'constructor';
}

// True for one or two dashes followed by a character that is not a dash.
function looksLikeOption(word) {
  return /^--?[^-]/.test(word);
}

function buildAliases(config) {
  const aliases = new Map();
  for (const key of Object.keys(config ?? {})) {
    const names = [...new Set(toList(config[key]))];
    aliases.set(key, names);
    for (const name of names) {
      // A name listed as its own alias stays in its own list, on purpose.
      aliases.set(name, [key, ...names.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const words = Array.from(args ?? [], String);
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));
  const aliases = buildAliases(options.alias);
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const strings = new Set();
  for (const name of toList(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const result = { _: [] };

  function setPath(name, value) {
    if (name === '_') {
      result._.push(value);
      return;
    }

    const keys = name.split('.');
    const unsafeAt = keys.length > 1 ? keys.findIndex(isUnsafe) : -1;
    const blocked = unsafeAt !== -1;
    const parents = keys.slice(0, blocked ? unsafeAt : -1);

    let target = result;
    for (const key of parents) {
      let child = getOwn(target, key);
      if (!isContainer(child)) {
        const missing = child === undefined || child === null;
        if (blocked && !missing) return;
        // Booleans are replaced. Any other plain value is kept as the first
        // item of an array, which can also carry the nested property.
        child = missing || typeof child === 'boolean' ? {} : [child];
        putOwn(target, key, child);
      }
      target = child;
    }
    if (blocked) return;

    const last = keys[keys.length - 1];
    const current = getOwn(target, last);
    if (current === undefined || typeof current === 'boolean' || booleans.has(last)) {
      putOwn(target, last, value);
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      putOwn(target, last, [current, value]);
    }
  }

  function assign(name, value) {
    for (const target of [name, ...aliasesOf(name)]) {
      const convert = !strings.has(target) && looksNumeric(value);
      setPath(target, convert ? toNumber(value) : value);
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

  function setOption(name, value, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    assign(name, value);
  }

  const actsAsBoolean = (name) => booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Sets an option with no attached value; returns whether it used `next`.
  function setWithNext(name, next, isBoolean, arg) {
    if (next !== undefined) {
      if (!isBoolean && !looksLikeOption(next)) {
        setOption(name, next, arg);
        return true;
      }
      if (isBoolean && (next === 'true' || next === 'false')) {
        setOption(name, next === 'true', arg);
        return true;
      }
    }
    setOption(name, emptyValue(name), arg);
    return false;
  }

  function parseLong(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=');

    // An "=" straight after the dashes is part of the name.
    if (equals > 0) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return false;
    }
    if (body.startsWith('no-') && body.length > 3) {
      setOption(body.slice(3), false, arg);
      return false;
    }
    return setWithNext(body, next, allBooleans || actsAsBoolean(body), arg);
  }

  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (/^[A-Za-z]$/.test(name)) {
        if (rest.startsWith('=')) {
          setOption(name, rest.slice(1), arg);
          return false;
        }
        if (/\d\.?$/.test(rest)) {
          setOption(name, rest, arg);
          return false;
        }
      }
      if (rest === '-' || (i + 1 < lastIndex && /^\W/.test(rest))) {
        setOption(name, rest, arg);
        return false;
      }
      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // An empty word is never taken by a single-dash option.
    return setWithNext(name, next || undefined, actsAsBoolean(name), arg);
  }

  for (const name of booleans) {
    // "_" always holds the ordinary words, so it gets no starting value.
    if (name !== '_') assign(name, getOwn(defaults, name) ?? (getOwn(defaults, name) === null ? null : false));
  }

  const separator = words.indexOf('--');
  const parsed = separator === -1 ? words : words.slice(0, separator);
  const trailing = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < parsed.length; i++) {
    const arg = parsed[i];
    const next = parsed[i + 1];

    if (arg.startsWith('--')) {
      if (parseLong(arg, next)) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, next)) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(!strings.has('_') && looksNumeric(arg) ? Number(arg) : arg);
      }
      if (options.stopEarly) {
        for (const word of parsed.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (hasPath(result, name)) continue;
    for (const target of [name, ...aliasesOf(name)]) setPath(target, defaults[name]);
  }

  if (options['--']) {
    putOwn(result, '--', trailing);
  } else {
    for (const word of trailing) result._.push(word);
  }

  return result;
}
```

I haven't run this. Where the definition was open, I chose the following:

- **Nested name over a plain value:** `--a 3 --a.b 5` keeps both, so `a` becomes the array `[3]` with a property `b` of 5. If `a` was `true` or `false`, it is replaced by `{b: 5}`. Defaults for dotted names follow the same rule.
- **`constructor` or `__proto__` as a whole name:** these are stored as ordinary properties of the result, and no prototype is touched. Names like `toString` also work normally.
- **Overlapping `alias` entries:** number conversion is decided separately for each name being set. A `string` option therefore keeps its text even when it is set through a name that isn't a string option.
- **`--a.length` when `a` is an array:** this is ignored, because setting it would throw or damage the items.
- **`_` listed in `boolean`:** it gets no starting value, so `_` doesn't begin with a stray `false`.
- **Repeated names in one alias list:** `['b', 'b']` counts as one `b`. A name listed as its own alias still receives each value twice, as specified.