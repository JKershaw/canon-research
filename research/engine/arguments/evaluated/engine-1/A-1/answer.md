```js
const isLetter = (char) => /^[A-Za-z]$/.test(char);
const isContainer = (value) => typeof value === 'object' && value !== null;

const looksNumeric = (text) =>
  /^0x[0-9a-f]+$/i.test(text) ||
  /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/.test(text);

// "-x" and "--x" are options; "-" and "---x" may be used as values.
const looksLikeOption = (word) => /^--?[^-]/.test(word);

const isTrueOrFalse = (word) => word === 'true' || word === 'false';

const toList = (value) => [].concat(value ?? []).filter(Boolean).map(String);

// Inherited properties never count as values that are already set.
const getOwn = (object, key) =>
  Object.hasOwn(object, key) ? object[key] : undefined;

const isForbidden = (target, key) =>
  key === '__proto__' ||
  (key === 'constructor' && typeof target?.[key] === 'function');

// Always use the real push: typed names such as "a.push" can shadow it.
const append = (array, ...items) => {
  for (const item of items) Array.prototype.push.call(array, item);
};

function buildAliases(spec) {
  const aliases = new Map();
  for (const key of Object.keys(spec ?? {})) {
    const names = new Set([].concat(spec[key] ?? []).map(String));
    names.delete(key);
    aliases.set(key, [...names]);
    for (const name of names) {
      aliases.set(name, [key, ...[...names].filter((other) => other !== name)]);
    }
  }
  return aliases;
}

function hasPath(root, path) {
  let target = root;
  for (const key of path) {
    if (!isContainer(target) || !Object.hasOwn(target, key)) return false;
    target = target[key];
  }
  return true;
}

/**
 * Turn command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @returns {object}
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toList(options.boolean));
  const aliases = buildAliases(options.alias);
  const defaults = options.default ?? {};
  const unknown =
    typeof options.unknown === 'function' ? options.unknown : null;

  const strings = new Set();
  for (const name of toList(options.string)) {
    strings.add(name);
    for (const other of aliases.get(name) ?? []) strings.add(other);
  }

  const loose = [];
  const result = { _: loose };

  // Containers created here can be changed in place. Anything else came from
  // the caller's defaults and is copied before it is changed.
  const created = new WeakSet([result, loose]);

  function create(container) {
    created.add(container);
    return container;
  }

  function makeWritable(parent, key) {
    const value = parent[key];
    if (!isContainer(value) || created.has(value)) return;
    const base = Array.isArray(value)
      ? value.slice()
      : Object.create(Object.getPrototypeOf(value));
    parent[key] = create(Object.assign(base, value));
  }

  function assertContainer(target, path, depth) {
    if (isContainer(target)) return;
    const parent = path.slice(0, depth).join('.');
    throw new TypeError(
      `Cannot set "${path.join('.')}": "${parent}" already has a plain value`,
    );
  }

  function setPath(path, value) {
    const lastIndex = path.length - 1;
    let target = result;

    for (let i = 0; i < lastIndex; i++) {
      const key = path[i];
      if (isForbidden(target, key)) return;
      assertContainer(target, path, i);
      if (getOwn(target, key) === undefined) target[key] = create({});
      else makeWritable(target, key);
      target = target[key];
    }

    const key = path[lastIndex];
    if (isForbidden(target, key)) return;
    assertContainer(target, path, lastIndex);

    // The list of loose words is only ever added to, never replaced.
    if (target === result && key === '_') {
      append(loose, value);
      return;
    }

    const current = getOwn(target, key);
    if (
      current === undefined ||
      typeof current === 'boolean' ||
      booleans.has(key)
    ) {
      target[key] = value;
    } else if (Array.isArray(current)) {
      makeWritable(target, key);
      append(target[key], value);
    } else {
      target[key] = create([current, value]);
    }
  }

  function setAllNames(name, value) {
    setPath(name.split('.'), value);
    for (const other of aliases.get(name) ?? []) {
      setPath(other.split('.'), value);
    }
  }

  function setOption(name, raw) {
    if (name in Object.prototype) {
      throw new TypeError(`Invalid option name "${name}"`);
    }
    const numeric =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw);
    setAllNames(name, numeric ? Number(raw) : raw);
  }

  function isKnown(name, arg) {
    return (
      (allBooleans && arg.startsWith('--') && !arg.includes('=')) ||
      strings.has(name) ||
      booleans.has(name) ||
      aliases.has(name) ||
      name in Object.prototype // reported as an error by setOption
    );
  }

  function setTyped(name, raw, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    setOption(name, raw);
  }

  const isSwitch = (name) =>
    booleans.has(name) ||
    (aliases.get(name) ?? []).some((other) => booleans.has(other));

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Sets an option that may use the next word. Returns whether it did.
  function setWithNext(name, next, arg, leaveNext) {
    if (next !== undefined && !looksLikeOption(next) && !leaveNext) {
      setTyped(name, next, arg);
      return true;
    }
    if (isTrueOrFalse(next)) {
      setTyped(name, next === 'true', arg);
      return true;
    }
    setTyped(name, emptyValue(name), arg);
    return false;
  }

  function readDouble(arg, next) {
    // Start at 3 so that an "=" right after the dashes is part of the name.
    const equals = arg.indexOf('=', 3);
    if (equals !== -1) {
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      setTyped(name, booleans.has(name) ? text !== 'false' : text, arg);
      return false;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setTyped(arg.slice(5), false, arg);
      return false;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, arg, allBooleans || isSwitch(name));
  }

  function readGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const last = chars.length - 1;

    for (let i = 0; i < last; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (rest === '-') {
        setTyped(name, rest, arg);
        return false;
      }
      if (isLetter(name) && rest.startsWith('=')) {
        setTyped(name, rest.slice(1), arg);
        return false;
      }
      const endsInNumber = isLetter(name) && /\d\.?$/.test(rest);
      const startsWithPunctuation = i + 1 < last && /^\W/.test(rest);
      if (endsInNumber || startsWithPunctuation) {
        setTyped(name, rest, arg);
        return false;
      }
      setTyped(name, emptyValue(name), arg);
    }

    // Unlike double-dash options, these do not take an empty word.
    const name = chars[last];
    return setWithNext(name, next === '' ? undefined : next, arg, isSwitch(name));
  }

  for (const name of booleans) {
    if (name !== '_') setOption(name, getOwn(defaults, name) ?? false);
  }

  const allWords = Array.from(args ?? [], String);
  const separator = allWords.indexOf('--');
  const words = separator === -1 ? allWords : allWords.slice(0, separator);
  const afterSeparator =
    separator === -1 ? [] : allWords.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('-') && arg.length > 1) {
      const read = arg.startsWith('--') ? readDouble : readGroup;
      if (read(arg, words[i + 1])) i++;
      continue;
    }

    if (!unknown || unknown(arg) !== false) {
      append(
        loose,
        !strings.has('_') && looksNumeric(arg) ? Number(arg) : arg,
      );
    }
    if (options.stopEarly) {
      append(loose, ...words.slice(i + 1));
      break;
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!hasPath(result, name.split('.'))) setAllNames(name, defaults[name]);
  }

  if (options['--']) result['--'] = afterSeparator;
  else append(loose, ...afterSeparator);

  return result;
}
```

I haven't run this code or tested it against your rules.

Where the definition left something open, I chose the following:

- **Defaults are never modified.** If a typed argument would add to an array or object that came from `default`, the parser copies it first, so the caller's object stays unchanged.
- **Built-in names inside a dotted name are treated as ordinary keys.** `--toString.x 1` creates a `toString` object on the result and doesn't touch the shared built-in function.
- **`_` is always an array.** This holds even if `_` is listed in `boolean`.
- **Repeated names in `alias` count once.** An option aliased to itself, or listing the same alias twice, doesn't collect its value twice.
- **Emoji and similar characters count as one character in a single-dash group.** They aren't split in half.
- **`--no-name=value` is an ordinary option called `no-name`.** Only the form without an equals sign negates.