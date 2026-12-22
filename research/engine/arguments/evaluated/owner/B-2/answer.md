This module is written against your rules, but I couldn't run any code here, so it's untested.

```js
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const OPTION_LIKE = /^--?[^-]/;
const UNSAFE = new Set(['__proto__', 'constructor']);

const toList = (value) => [].concat(value ?? []).filter(Boolean);

// Array.prototype.push is used directly because an option such as `--_.push`
// can shadow the method on a particular array.
const append = (list, value) => Array.prototype.push.call(list, value);

const isContainer = (value) =>
  value !== null && (typeof value === 'object' || typeof value === 'function');

const looksNumeric = (value) =>
  typeof value === 'number' ||
  (typeof value === 'string' && (HEX.test(value) || DECIMAL.test(value)));

// Converts a number-like value, or a one-item array holding one.
function toNumber(value) {
  const item = Array.isArray(value) && value.length === 1 ? value[0] : value;
  return looksNumeric(item) ? Number(item) : value;
}

// Maps each aliased name to every name that is written when it is set.
// A later entry replaces an earlier one for any name that both mention.
function buildAliases(alias = {}) {
  const aliases = new Map();
  for (const [key, others] of Object.entries(alias)) {
    const listed = [].concat(others);
    const members = new Set([key, ...listed]);
    const selfAliased = listed.includes(key);
    for (const name of members) {
      const targets = [name, ...[...members].filter((member) => member !== name)];
      if (selfAliased) targets.push(key);
      aliases.set(name, targets);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts || {};
  const defaults = options.default || {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const aliases = buildAliases(options.alias || {});
  const targetsOf = (name) => aliases.get(name) || [name];

  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string).flatMap(targetsOf));

  const result = { _: [] };

  function assign(path, value) {
    if (path.length === 1 && path[0] === '_') {
      append(result._, value);
      return;
    }

    let node = result;
    for (let i = 0; i < path.length; i++) {
      const part = path[i];
      // An array's length can't be written without changing its items.
      if (UNSAFE.has(part) || (part === 'length' && Array.isArray(node))) return;

      const current = Object.hasOwn(node, part) ? node[part] : undefined;

      if (i === path.length - 1) {
        if (current === undefined || booleans.has(part) || typeof current === 'boolean') {
          node[part] = value;
        } else if (Array.isArray(current)) {
          append(current, value);
        } else {
          node[part] = [current, value];
        }
        return;
      }

      if (current === undefined) node[part] = {};
      node = node[part];
      // A plain value can't hold properties, so it is left as it is.
      if (!isContainer(node)) return;
    }
  }

  function setWithAliases(name, value) {
    for (const target of targetsOf(name)) {
      assign(target.split('.'), value);
    }
  }

  function isPresent(path) {
    let node = result;
    for (const part of path) {
      if (!isContainer(node) || !Object.hasOwn(node, part)) return false;
      node = node[part];
    }
    return true;
  }

  const isBoolean = (name) => targetsOf(name).some((target) => booleans.has(target));

  const isKnown = (name, arg) =>
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  // Records an option that was typed on the command line.
  function give(name, value, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const keepText = typeof value !== 'string' || strings.has(name);
    setWithAliases(name, keepText ? value : toNumber(value));
  }

  function giveBare(name, arg) {
    give(name, strings.has(name) ? '' : true, arg);
  }

  // Gives an option the next word if it may have it. Returns true if it did.
  function giveFromNext(name, next, arg, boolean) {
    if (boolean) {
      if (next === 'true' || next === 'false') {
        give(name, next === 'true', arg);
        return true;
      }
    } else if (next !== undefined && !OPTION_LIKE.test(next)) {
      give(name, next, arg);
      return true;
    }
    giveBare(name, arg);
    return false;
  }

  // Reads a single-dash group. Returns true if it also used the next word.
  function readGroup(arg, next) {
    for (let i = 1; i < arg.length - 1; i++) {
      const char = arg[i];
      const rest = arg.slice(i + 1);
      const isLetter = /[A-Za-z]/.test(char);

      if (isLetter && rest.startsWith('=')) {
        give(char, rest.slice(1), arg);
        return false;
      }

      if (
        rest === '-' ||
        (isLetter && /\d\.?$/.test(rest)) ||
        (rest.length > 1 && /^\W/.test(rest))
      ) {
        give(char, rest, arg);
        return false;
      }

      giveBare(char, arg);
    }

    const last = arg[arg.length - 1];
    // An empty word is never taken by a single-dash option.
    return giveFromNext(last, next || undefined, arg, isBoolean(last));
  }

  for (const name of booleans) {
    const start =
      Object.hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    setWithAliases(name, strings.has(name) ? start : toNumber(start));
  }

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const literal = end === -1 ? [] : args.slice(end + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--') && arg.length > 2) {
      const equals = arg.startsWith('--=') ? -1 : arg.indexOf('=');

      if (equals !== -1) {
        const name = arg.slice(2, equals);
        const text = arg.slice(equals + 1);
        give(name, booleans.has(name) ? text !== 'false' : text, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        give(arg.slice(5), false, arg);
      } else {
        const name = arg.slice(2);
        if (giveFromNext(name, words[i + 1], arg, allBooleans || isBoolean(name))) i++;
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      if (readGroup(arg, words[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        append(result._, strings.has('_') ? arg : toNumber(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) append(result._, word);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (!isPresent(name.split('.'))) setWithAliases(name, value);
  }

  if (options['--']) {
    result['--'] = literal;
  } else {
    for (const word of literal) append(result._, word);
  }

  return result;
}
```

Where your rules left things open, I chose this:

- **Dotted name under a plain value:** in `--a 5 --a.b 3`, `a` stays `5` and the `b` value is dropped. It doesn't throw or overwrite the earlier value.
- **`__proto__` and `constructor`:** they are ignored even when used as a whole option name.
- **Inherited names:** options such as `--toString` are stored as ordinary new properties.
- **Array `length`:** a dotted name that would write an array's `length` is ignored, so the items can't be changed or cause an error.