```js
// Hex (unsigned), or a decimal with optional sign, fraction and lower-case exponent.
const NUMBER = /^(?:0[xX][\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const LETTER = /^[a-zA-Z]$/;
const WORD_CHARACTER = /^\w$/; // anything else is "punctuation" in a short group

const toNumber = (text) => (NUMBER.test(text) ? Number(text) : text);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDashed = (word) => word.length > 1 && word.startsWith('-');
const canBeValue = (word) => word !== undefined && (!isDashed(word) || word.startsWith('---'));
const isTruthWord = (word) => word === 'true' || word === 'false';
const toList = (value) => [].concat(value ?? []).filter((name) => typeof name === 'string');

/**
 * Maps each name to the other names set along with it. A name with its own
 * entry uses that entry; otherwise the last entry that lists it wins.
 */
function buildAliases(alias = {}) {
  const entries = Object.entries(alias).map(([name, others]) => [name, toList(others)]);
  const aliases = new Map();

  for (const [name, others] of entries) {
    for (const other of others) aliases.set(other, [name, ...others]);
  }
  for (const [name, others] of entries) aliases.set(name, others);

  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const { unknown, stopEarly } = options;

  const allBooleans = options.boolean === true;
  const booleanNames = allBooleans ? [] : toList(options.boolean);
  const stringNames = toList(options.string);

  const aliases = buildAliases(options.alias);
  const namesOf = (name) => [...new Set([name, ...(aliases.get(name) ?? [])])];

  // Builds a test for "is this name, under any of its aliases, in the list?"
  const matcher = (list) => {
    const listed = new Set(list);
    const expanded = new Set(list.flatMap(namesOf));
    return (name) => expanded.has(name) || namesOf(name).some((each) => listed.has(each));
  };

  const isString = matcher(stringNames);
  const isBoolean = matcher(booleanNames);
  const declaredBooleans = new Set(booleanNames);
  const known = new Set([...stringNames, ...booleanNames, ...aliases.keys()]);

  const result = { _: [] };

  /** Finds where a dotted name lives, creating objects on the way. */
  function locate(name) {
    const path = name.split('.');
    if (path.some((part) => part === '__proto__' || part === 'constructor')) return null;

    const key = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part)) target[part] = {};
      target = target[part];
      if (!isObject(target)) {
        throw new TypeError(`Cannot set option "${name}": "${part}" already has a plain value`);
      }
    }
    return [target, key];
  }

  /** Records a typed value under one name. */
  function add(name, value) {
    const location = locate(name);
    if (!location) return;
    const [target, key] = location;

    if (target === result && key === '_') {
      result._.push(value);
    } else if (!Object.hasOwn(target, key) || isBoolean(name) || typeof target[key] === 'boolean') {
      target[key] = value;
    } else if (Array.isArray(target[key])) {
      target[key].push(value);
    } else {
      target[key] = [target[key], value];
    }
  }

  /** Handles one typed option, unless `unknown` rejects it. */
  function option(name, value, arg, alwaysKnown = false) {
    if (unknown && !alwaysKnown && !known.has(name) && unknown(arg) === false) return;

    const converted = typeof value === 'string' && !isString(name) ? toNumber(value) : value;
    for (const each of namesOf(name)) add(each, converted);
  }

  /** The value of an option that was typed without one. */
  const emptyValue = (name) => (isString(name) ? '' : true);

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const literal = end === -1 ? [] : args.slice(end + 1);

  /** Handles `--name`, `--name=value` and `--no-name`. Returns the words consumed. */
  function longOption(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=', 1);

    if (equals !== -1) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      option(name, declaredBooleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    if (body.startsWith('no-') && body.length > 3) {
      option(body.slice(3), false, arg, allBooleans);
      return 0;
    }

    if (!allBooleans && !isBoolean(body) && canBeValue(next)) {
      option(body, next, arg);
      return 1;
    }

    if (isTruthWord(next)) {
      option(body, next === 'true', arg, allBooleans);
      return 1;
    }

    option(body, emptyValue(body), arg, allBooleans);
    return 0;
  }

  /** Handles `-abc`, `-n5`, `-k=v` and the like. Returns the words consumed. */
  function shortOptions(arg, next) {
    const characters = Array.from(arg.slice(1));
    const last = characters.length - 1;

    for (let i = 0; i < last; i++) {
      const name = characters[i];
      const rest = characters.slice(i + 1).join('');
      const isLetter = LETTER.test(name);

      const takesRest =
        rest === '-' ||
        (isLetter && (rest.startsWith('=') || /\d\.?$/.test(rest))) ||
        (i + 1 < last && !WORD_CHARACTER.test(characters[i + 1]));

      if (takesRest) {
        option(name, isLetter && rest.startsWith('=') ? rest.slice(1) : rest, arg);
        return 0;
      }
      option(name, emptyValue(name), arg);
    }

    const name = characters[last];
    if (!isBoolean(name) && next !== '' && canBeValue(next)) {
      option(name, next, arg);
      return 1;
    }
    if (isBoolean(name) && isTruthWord(next)) {
      option(name, next === 'true', arg);
      return 1;
    }
    option(name, emptyValue(name), arg);
    return 0;
  }

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (isDashed(arg)) {
      const read = arg.startsWith('--') ? longOption : shortOptions;
      i += read(arg, words[i + 1]);
      continue;
    }

    if (!unknown || unknown(arg) !== false) {
      result._.push(isString('_') ? arg : toNumber(arg));
    }
    if (stopEarly) {
      for (const word of words.slice(i + 1)) result._.push(word);
      break;
    }
  }

  /** True if a value is already there, or a plain value blocks the path to it. */
  function isTaken(name) {
    let target = result;
    for (const part of name.split('.')) {
      if (!isObject(target)) return true;
      if (!Object.hasOwn(target, part)) return false;
      target = target[part];
    }
    return true;
  }

  /** Sets a value that was not typed, never overwriting anything. */
  function fill(name, value) {
    if (isTaken(name)) return;
    const location = locate(name);
    if (location) location[0][location[1]] = value;
  }

  // Booleans come first. A later entry in `boolean` overrides an earlier one.
  const booleanValues = new Map();
  for (const name of booleanNames) {
    let value = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
    if (value === undefined) value = false;
    else if (typeof value === 'string' && !isString(name)) value = toNumber(value);

    for (const each of namesOf(name)) booleanValues.set(each, value);
  }
  for (const [name, value] of booleanValues) fill(name, value);

  for (const [name, value] of Object.entries(defaults)) {
    if (isTaken(name)) continue;
    for (const each of namesOf(name)) fill(each, value);
  }

  if (options['--']) {
    result['--'] = literal.slice();
  } else {
    for (const word of literal) result._.push(word);
  }

  return result;
}
```

I couldn't run code here, so this module is untested.

These are the choices I made where the definition leaves things open:

- **Defaults never cause errors.** If you type `--a 1` and there is a default for `a.b`, the default is skipped. The same conflict between two typed options still throws.
- **Nesting under a list or `false` also throws.** For example, `--a 1 --a 2 --a.b 3` and `--no-a --a.b 1` both fail, like other plain values.
- **Unsafe names still reach `unknown`.** Undeclared `__proto__` or `constructor` options are passed to it, but they are never stored.