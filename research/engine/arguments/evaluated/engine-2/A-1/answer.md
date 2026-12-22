```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;

// One or two dashes followed by something that is not a dash.
const OPTION_LIKE = /^--?[^-]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const isContainer = (value) =>
  (typeof value === 'object' && value !== null) || typeof value === 'function';

// Names every object already has, such as `toString` and `__proto__`.
const isBuiltInName = (name) => name in Object.prototype;

const toNames = (value) => [].concat(value).filter(Boolean).map(String);

function looksNumeric(value) {
  if (Array.isArray(value)) return value.length === 1 && looksNumeric(value[0]);
  if (!['string', 'number', 'bigint'].includes(typeof value)) return false;
  const text = String(value);
  return NUMBER.test(text) || HEX.test(text);
}

const toNumberIfNumeric = (value) => (looksNumeric(value) ? Number(value) : value);

// Maps each name to the other names in the last alias entry that mentions it.
function buildAliases(spec) {
  const aliases = new Map();
  for (const [key, value] of Object.entries(spec || {})) {
    const listed = [].concat(value).filter((name) => name !== undefined && name !== null);
    const names = [...new Set(listed.map(String))];
    aliases.set(key, names);
    for (const name of names) {
      // `key` may itself be in `names`; it is then deliberately set twice.
      aliases.set(name, [key, ...names.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts || {};
  const defaults = options.default || {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toNames(options.boolean));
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
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  // Stores a value under one (possibly dotted) name, ignoring aliases.
  function setPath(name, value) {
    const parts = name.split('.');
    const last = parts.pop();
    let node = result;

    const blocked = (part) => part === '__proto__' || part === 'constructor';
    const read = (part) => {
      if (!isContainer(node)) {
        throw new TypeError(`Cannot set "${name}": a parent of "${part}" already holds a plain value`);
      }
      // Own properties only, so nothing inherited is ever read or modified.
      return hasOwn(node, part) ? node[part] : undefined;
    };

    for (const part of parts) {
      if (blocked(part)) return;
      if (read(part) === undefined) node[part] = {};
      node = node[part];
    }

    if (blocked(last)) return;
    const current = read(last);
    if (current === undefined || typeof current === 'boolean' || booleans.has(last)) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[last] = [current, value];
    }
  }

  function setWithAliases(name, value) {
    setPath(name, value);
    for (const other of aliasesOf(name)) setPath(other, value);
  }

  // `arg` is the argument as typed, or undefined for a starting value.
  function setOption(name, rawValue, arg) {
    if (isBuiltInName(name)) {
      throw new Error(`Invalid option name: "${name}"`);
    }
    if (arg !== undefined && unknown && !isKnown(name, arg) && unknown(arg) === false) {
      return;
    }
    setWithAliases(name, strings.has(name) ? rawValue : toNumberIfNumeric(rawValue));
  }

  function hasPath(name) {
    let node = result;
    for (const part of name.split('.')) {
      if (!isContainer(node) || !hasOwn(node, part)) return false;
      node = node[part];
    }
    return true;
  }

  function addWords(words) {
    if (words.length === 0) return;
    if (!Array.isArray(result._)) {
      throw new TypeError('Cannot add a word: "_" does not hold an array');
    }
    for (const word of words) result._.push(word);
  }

  // The value an option takes from the next word, or undefined if it takes none.
  function valueFromNext(name, next, asBoolean) {
    if (next === undefined) return undefined;
    if (asBoolean) {
      if (next === 'true') return true;
      if (next === 'false') return false;
      return undefined;
    }
    return OPTION_LIKE.test(next) ? undefined : next;
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Both option parsers return true if they used up the next word.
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
      throw new Error(`Invalid option: "${arg}"`);
    }
    if (body.startsWith('no-') && body.length > 3) {
      setOption(body.slice(3), false, arg);
      return false;
    }

    const value = valueFromNext(body, next, allBooleans || isBoolean(body));
    setOption(body, value === undefined ? emptyValue(body) : value, arg);
    return value !== undefined;
  }

  // The value a character takes from the rest of its group, or undefined.
  function valueFromRest(char, restChars) {
    const rest = restChars.join('');
    if (rest === '-') return rest;
    if (/^[A-Za-z]$/.test(char)) {
      if (rest.startsWith('=')) return rest.slice(1);
      if (/\d\.?$/.test(rest)) return rest;
    }
    if (restChars.length > 1 && /^\W/.test(rest)) return rest;
    return undefined;
  }

  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const last = chars.length - 1;

    for (let i = 0; i < last; i++) {
      const attached = valueFromRest(chars[i], chars.slice(i + 1));
      if (attached !== undefined) {
        setOption(chars[i], attached, arg);
        return false;
      }
      setOption(chars[i], emptyValue(chars[i]), arg);
    }

    const name = chars[last];
    // An empty next word is never taken here.
    const value = valueFromNext(name, next || undefined, isBoolean(name));
    setOption(name, value === undefined ? emptyValue(name) : value, arg);
    return value !== undefined;
  }

  for (const name of booleans) {
    const hasDefault = hasOwn(defaults, name) && defaults[name] !== undefined;
    setOption(name, hasDefault ? defaults[name] : false);
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const literalWords = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      if (parseLong(arg, words[i + 1])) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, words[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWords([strings.has('_') ? arg : toNumberIfNumeric(arg)]);
      }
      if (options.stopEarly) {
        addWords(words.slice(i + 1));
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!isBuiltInName(name) && !hasPath(name)) {
      setWithAliases(name, defaults[name]);
    }
  }

  if (options['--']) {
    result['--'] = literalWords;
  } else {
    addWords(literalWords);
  }

  return result;
}
```

I haven't run this code. Where the definition left something open, I chose the following:

- **Built-in names in `default`:** a default whose whole name is built into every object, such as `toString`, is ignored. Giving that name as an option, or listing it in `boolean`, throws.
- **Inherited properties:** only an object's own properties count as existing values. `--a.toString 5` therefore gives `{a: {toString: 5}}` and never touches a shared prototype.
- **Repeated alias names:** a name listed twice in one `alias` entry is set only once. A name listed as its own alias still receives every value twice, as you specified.
- **Characters outside the basic range:** single-dash groups are split by whole characters, so an emoji counts as one option.
- **Accented letters:** in the rule about a rest that starts with something other than a letter, digit or underscore, "letter" means A to Z only. `-aéb` therefore gives `a` the value `éb`.