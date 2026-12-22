```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
// One or two dashes and then a non-dash: such a word is never taken as a value.
const OPTION_LIKE = /^--?[^-]/;

function looksNumeric(value) {
  if (typeof value === 'number') return true;
  if (typeof value === 'string') return NUMBER.test(value) || HEX.test(value);
  return Array.isArray(value) && value.length === 1 && looksNumeric(value[0]);
}

const isUnsafePart = (part) => part === '__proto__' || part === 'constructor';

const isContainer = (value) =>
  value !== null && (typeof value === 'object' || typeof value === 'function');

function assertName(name) {
  if (name in Object.prototype) {
    throw new Error(`Invalid option name: ${name}`);
  }
}

function toList(value) {
  return [].concat(value).filter(Boolean);
}

// Each name maps to the other names of the last entry that mentions it.
function buildAliases(spec) {
  const aliases = new Map();

  for (const [key, value] of Object.entries(spec)) {
    const others = [].concat(value);
    aliases.set(key, others);
    for (const name of others) {
      aliases.set(name, [key, ...others.filter((other) => other !== name)]);
    }
  }

  return aliases;
}

export default function parse(args, opts) {
  const options = opts || {};
  const defaults = options.default || {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const aliases = buildAliases(options.alias || {});
  const aliasesOf = (name) => aliases.get(name) || [];

  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));

  const strings = new Set();
  for (const name of toList(options.string)) {
    strings.add(name);
    for (const alias of aliasesOf(name)) strings.add(alias);
  }

  const result = { _: [] };

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((alias) => booleans.has(alias));

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const convert = (name, value) =>
    !strings.has(name) && looksNumeric(value) ? Number(value) : value;

  // Store one value under one (possibly dotted) name, ignoring aliases.
  function store(name, value) {
    const parts = name.split('.');
    if (parts.length === 1) assertName(name);

    let target = result;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (parts.length > 1 && isUnsafePart(part)) return;
      if (!isContainer(target)) {
        throw new TypeError(`Cannot set "${name}": a parent already holds a plain value`);
      }
      if (i === parts.length - 1) break;
      if (!Object.hasOwn(target, part) || target[part] === undefined) {
        target[part] = {};
      }
      target = target[part];
    }

    const last = parts[parts.length - 1];
    const current = Object.hasOwn(target, last) ? target[last] : undefined;

    if (current === undefined || booleans.has(last) || typeof current === 'boolean') {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  function storeWithAliases(name, value) {
    store(name, value);
    for (const alias of aliasesOf(name)) store(alias, value);
  }

  // Handle an option that was typed on the command line.
  function setOption(name, value, arg) {
    assertName(name);

    if (unknown) {
      const known =
        (allBooleans && /^--[^=]+$/.test(arg)) ||
        strings.has(name) ||
        booleans.has(name) ||
        aliases.has(name);
      if (!known && unknown(arg) === false) return;
    }

    storeWithAliases(name, convert(name, value));
  }

  // Set an option that may take the following word. Returns the words used.
  function setFromNext(name, arg, next, asBoolean) {
    if (!asBoolean && next !== undefined && !OPTION_LIKE.test(next)) {
      setOption(name, next, arg);
      return 1;
    }
    if (asBoolean && (next === 'true' || next === 'false')) {
      setOption(name, next === 'true', arg);
      return 1;
    }
    setOption(name, emptyValue(name), arg);
    return 0;
  }

  function addWord(word) {
    if (!Array.isArray(result._)) {
      throw new TypeError(`Cannot add "${word}": "_" is not an array`);
    }
    result._.push(word);
  }

  // Handle a single-dash group such as -abc. Returns the extra words used.
  function parseGroup(arg, next) {
    const group = arg.slice(1);

    for (let i = 0; i < group.length - 1; i += 1) {
      const name = group[i];
      const rest = group.slice(i + 1);
      const isLetter = /[A-Za-z]/.test(name);

      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        (isLetter && /\d\.?$/.test(rest)) ||
        rest === '-' ||
        (rest.length > 1 && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }

    const last = group[group.length - 1];
    // An empty word is never taken by a single-dash option.
    return setFromNext(last, arg, next === '' ? undefined : next, isBoolean(last));
  }

  // Starting values of boolean options.
  for (const name of booleans) {
    const initial =
      Object.hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    storeWithAliases(name, convert(name, initial));
  }

  const terminator = args.indexOf('--');
  const words = terminator === -1 ? args : args.slice(0, terminator);
  const literal = terminator === -1 ? [] : args.slice(terminator + 1);

  for (let i = 0; i < words.length; i += 1) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--') && arg.length > 2) {
      if (arg.startsWith('--=') && arg.includes('=', 3)) {
        throw new Error(`Invalid option: ${arg}`);
      }

      const assignment = /^--([^=]+)=([\s\S]*)$/.exec(arg);
      if (assignment) {
        const [, name, text] = assignment;
        setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        setOption(arg.slice(5), false, arg);
      } else {
        const name = arg.slice(2);
        assertName(name);
        i += setFromNext(name, arg, next, allBooleans || isBoolean(name));
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      i += parseGroup(arg, next);
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWord(convert('_', arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) addWord(word);
        break;
      }
    }
  }

  // Fill in defaults for names that have nothing under them yet.
  function isPresent(name) {
    const parts = name.split('.');
    // `in` leaves built-in names such as toString alone.
    if (parts.length === 1) return name in result;
    if (parts.some(isUnsafePart)) return false;

    let target = result;
    for (const part of parts.slice(0, -1)) {
      if (!Object.hasOwn(target, part) || !isContainer(target[part])) return false;
      target = target[part];
    }
    return Object.hasOwn(target, parts[parts.length - 1]);
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (!isPresent(name)) storeWithAliases(name, value);
  }

  if (options['--']) {
    result['--'] = literal;
  } else {
    for (const word of literal) addWord(word);
  }

  return result;
}
```

I haven't run this code, since I had no way to execute anything here.

Where the definition left things open, I chose as follows:

- **Built-in names inside dotted names:** `--a.toString 5` creates an ordinary own property. It never reads or changes anything inherited, so it can't alter shared built-ins.
- **Built-in names elsewhere:** an alias that would set a name like `toString` throws, just as typing it would. A `default` listed directly under such a name is ignored.
- **Letters and digits:** "letter, digit or underscore" means ASCII only, matching the A–Z rule for attached values.