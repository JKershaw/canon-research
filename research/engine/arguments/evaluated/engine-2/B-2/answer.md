```js
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[\da-f]+$/i;
// One or two dashes followed by something that is not a dash.
const OPTION_LIKE = /^--?[^-]/;

function looksNumeric(value) {
  if (typeof value === 'number') return true;
  if (Array.isArray(value)) return value.length === 1 && looksNumeric(value[0]);
  return typeof value === 'string' && (DECIMAL.test(value) || HEX.test(value));
}

function toNumberIfNumeric(value) {
  if (!looksNumeric(value)) return value;
  return Array.isArray(value) ? toNumberIfNumeric(value[0]) : Number(value);
}

const toList = (value) => [].concat(value ?? []).filter(Boolean).map(String);

// Rejects names such as `toString` and `__proto__`.
function assertUsableName(name) {
  if (name in Object.prototype) {
    throw new Error(`Invalid option name: ${name}`);
  }
}

// Each name maps to the other names in the last alias entry that mentions it.
function buildAliases(definition) {
  const aliases = new Map();
  for (const [key, value] of Object.entries(definition)) {
    const names = [].concat(value).map(String);
    aliases.set(key, names);
    for (const name of names) {
      aliases.set(name, [key, ...names.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));
  const strings = new Set(
    toList(options.string).flatMap((name) => [name, ...aliasesOf(name)]),
  );

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  const result = { _: [] };

  // Stores a value under a single (possibly dotted) name, ignoring aliases.
  function store(name, value) {
    assertUsableName(name);
    const path = name.split('.');
    let node = result;

    for (let i = 0; i < path.length; i++) {
      const part = path[i];
      if (path.length > 1 && (part === '__proto__' || part === 'constructor')) {
        return;
      }
      if (Object(node) !== node) {
        throw new TypeError(`Cannot set "${name}": its parent is not an object`);
      }

      const present = Object.hasOwn(node, part) && node[part] !== undefined;

      if (i < path.length - 1) {
        if (!present) node[part] = {};
        node = node[part];
      } else if (!present || booleans.has(part) || typeof node[part] === 'boolean') {
        node[part] = value;
      } else if (Array.isArray(node[part])) {
        node[part].push(value);
      } else {
        node[part] = [node[part], value];
      }
    }
  }

  function storeWithAliases(name, value) {
    store(name, value);
    for (const other of aliasesOf(name)) store(other, value);
  }

  function has(name) {
    let node = result;
    for (const part of name.split('.')) {
      if (Object(node) !== node || !Object.hasOwn(node, part)) return false;
      node = node[part];
    }
    return true;
  }

  // `arg` is the word as typed. It is omitted for boolean starting values.
  function setOption(name, value, arg) {
    assertUsableName(name);

    if (arg !== undefined && unknown) {
      const known =
        (allBooleans && arg.startsWith('--') && !arg.includes('=')) ||
        strings.has(name) ||
        booleans.has(name) ||
        aliases.has(name);
      if (!known && unknown(arg) === false) return;
    }

    storeWithAliases(name, strings.has(name) ? value : toNumberIfNumeric(value));
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Sets an option that may use the following word. Returns the words consumed.
  function setFromNext(name, next, booleanOnly, arg) {
    const takesNext = booleanOnly
      ? next === 'true' || next === 'false'
      : next !== undefined && !OPTION_LIKE.test(next);

    if (!takesNext) {
      setOption(name, emptyValue(name), arg);
      return 0;
    }
    setOption(name, booleanOnly ? next === 'true' : next, arg);
    return 1;
  }

  // Handles `-abc`. Returns the number of following words consumed.
  function parseShortGroup(arg, next) {
    const chars = Array.from(arg.slice(1));

    for (let i = 0; i < chars.length - 1; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = /^[a-z]$/i.test(name);

      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        rest === '-' ||
        (isLetter && /\d\.?$/.test(rest)) ||
        (chars.length - i > 2 && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }

    const last = chars.at(-1);
    // An empty word is never taken by a single-dash option.
    return setFromNext(last, next || undefined, isBoolean(last), arg);
  }

  function addWord(word) {
    result._.push(word);
  }

  for (const name of booleans) {
    const initial = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
    setOption(name, initial === undefined ? false : initial);
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--') && arg.indexOf('=', 3) !== -1) {
      const equals = arg.indexOf('=', 2);
      if (equals === 2) throw new Error(`Invalid option: ${arg}`);
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
    } else if (arg.startsWith('--')) {
      const name = arg.slice(2);
      i += setFromNext(name, next, allBooleans || isBoolean(name), arg);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += parseShortGroup(arg, next);
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWord(strings.has('_') ? arg : toNumberIfNumeric(arg));
      }
      if (options.stopEarly) {
        words.slice(i + 1).forEach(addWord);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (!has(name)) storeWithAliases(name, value);
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    trailing.forEach(addWord);
  }

  return result;
}
```

I couldn't run anything here, so this code is untested.

Choices I made where the definition was open:

- **Reserved names:** a name such as `toString` throws even if `unknown` would have rejected it, and also when it comes from `alias` or `default`.
- **Built-in names inside dotted names:** something like `a.toString` creates an ordinary own property, so built-in objects are never modified.
- **Overlapping alias entries:** a name counts as boolean if it or one of its aliases is listed in `boolean`. String status passes from each name listed in `string` to that name's aliases.
- **Non-ASCII text:** single-dash groups are split by whole characters, so an emoji isn't cut in half.