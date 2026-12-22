```js
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LETTER = /^[A-Za-z]$/;
const ENDS_IN_NUMBER = /\d\.?$/;
const LOOKS_LIKE_OPTION = /^--?[^-]/;

const looksNumeric = (text) => NUMBER.test(text) || HEX.test(text);

const isObject = (value) => typeof value === 'object' && value !== null;

const isPlainObject = (value) => {
  if (!isObject(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const getOwn = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined);

// Accepts one name, an array of names, or nothing at all.
const toNames = (value) =>
  [value]
    .flat()
    .filter((name) => typeof name === 'string' || typeof name === 'number')
    .map(String)
    .filter((name) => name !== '');

// Keys that could lead from a plain object to a shared prototype.
const isUnsafeKey = (key) => key === '__proto__' || key === 'constructor';

// Maps every aliased name to the Set of all its names, itself included.
// Entries that share a name are merged into one group.
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const [key, value] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const name of [key, ...toNames(value)]) {
      for (const member of groups.get(name) ?? [name]) merged.add(member);
    }
    for (const name of merged) groups.set(name, merged);
  }
  return groups;
}

export default function parse(args, opts) {
  const words = args ?? [];
  const options = opts ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildAliasGroups(options.alias);
  const namesOf = (name) => groups.get(name) ?? [name];

  const booleans = new Set(toNames(options.boolean));
  const strings = new Set(toNames(options.string).flatMap((name) => [...namesOf(name)]));

  // A default of undefined counts as no default.
  const defaults = new Map(
    Object.entries(options.default ?? {}).filter(([, value]) => value !== undefined),
  );

  const result = { _: [] };

  // Nested objects created here, as opposed to objects supplied as defaults,
  // which belong to the caller and must not be modified.
  const ownedObjects = new WeakSet();

  const isBoolean = (name) => [...namesOf(name)].some((n) => booleans.has(n));

  const isKnown = (name, arg) =>
    strings.has(name) ||
    booleans.has(name) ||
    groups.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  // Finds, creating as needed, the object that holds the last key of a path.
  // Returns null if an existing value is in the way.
  function resolveParent(keys, isDefault) {
    let node = result;
    for (const key of keys.slice(0, -1)) {
      let child = getOwn(node, key);
      if (!ownedObjects.has(child)) {
        const replaceable =
          child === undefined ||
          isPlainObject(child) ||
          (typeof child === 'boolean' && !isDefault);
        if (!replaceable) return null;
        child = isPlainObject(child) ? { ...child } : {};
        ownedObjects.add(child);
        node[key] = child;
      }
      node = child;
    }
    return node;
  }

  function store(name, value) {
    if (name === '_') {
      result._.push(value);
      return;
    }
    const keys = name.split('.');
    if (keys.some(isUnsafeKey)) return;
    const parent = resolveParent(keys, false);
    if (parent === null) return;

    const last = keys.at(-1);
    const current = getOwn(parent, last);
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      parent[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      parent[last] = [current, value];
    }
  }

  function isSet(name) {
    let node = result;
    for (const key of name.split('.')) {
      if (!isObject(node) || !Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  function applyDefault(name, value) {
    if (isSet(name)) return;
    for (const target of namesOf(name)) {
      const keys = target.split('.');
      if (isSet(target) || keys.some(isUnsafeKey)) continue;
      const parent = resolveParent(keys, true);
      if (parent !== null) parent[keys.at(-1)] = value;
    }
  }

  function setOption(name, raw, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const value =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw) ? Number(raw) : raw;
    for (const target of namesOf(name)) store(target, value);
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Sets an option that may take the next word; returns whether it did.
  function setFromNext(name, next, asBoolean, arg) {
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

  // Both parsers return whether the next word was used up.
  function parseLong(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=');

    if (equals > 0) {
      const name = body.slice(0, equals);
      const value = body.slice(equals + 1);
      setOption(name, booleans.has(name) ? value !== 'false' : value, arg);
      return false;
    }
    if (body.startsWith('no-') && body.length > 3) {
      setOption(body.slice(3), false, arg);
      return false;
    }
    return setFromNext(body, next, allBooleans || isBoolean(body), arg);
  }

  function parseGroup(arg, next) {
    const chars = Array.from(arg.slice(1));

    for (let i = 0; i < chars.length; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = LETTER.test(name);

      if (rest === '') {
        // An empty string is never taken by a single-dash option.
        return setFromNext(name, next === '' ? undefined : next, isBoolean(name), arg);
      }
      if (rest === '-') {
        setOption(name, '-', arg);
        return false;
      }
      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return false;
      }
      const nextIsLast = i + 2 === chars.length;
      if ((isLetter && ENDS_IN_NUMBER.test(rest)) || (/^\W/.test(rest) && !nextIsLast)) {
        setOption(name, rest, arg);
        return false;
      }
      setOption(name, emptyValue(name), arg);
    }
    return false;
  }

  const separator = words.indexOf('--');
  const main = separator === -1 ? words : words.slice(0, separator);
  const trailing = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < main.length; i++) {
    const arg = main[i];

    if (arg.startsWith('--')) {
      if (parseLong(arg, main[i + 1])) i++;
    } else if (arg.startsWith('-') && arg.length > 1) {
      if (parseGroup(arg, main[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(!strings.has('_') && looksNumeric(arg) ? Number(arg) : arg);
      }
      if (options.stopEarly) {
        for (const word of main.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  // Listed booleans go first, so that a default given only under an unlisted
  // alias of one finds the option already set and has no effect.
  for (const name of booleans) {
    const source = [name, ...namesOf(name)].find((n) => booleans.has(n) && defaults.has(n));
    applyDefault(name, source === undefined ? false : defaults.get(source));
  }
  for (const [name, value] of defaults) applyDefault(name, value);

  if (options['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) result._.push(word);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Overlapping aliases:** alias entries that share a name are merged, so `{a: 'b', b: 'c'}` makes all three names aliases of each other.
- **Prototype names:** any option name with `__proto__` or `constructor` as one of its dotted parts is ignored entirely. Other inherited names, such as `toString`, work as normal options.
- **Conflicting nesting:** in `--a 5 --a.b 3`, the earlier value stays and the nested one is ignored. If `a` was only `true` or `false`, the nested object replaces it.
- **The `_` array:** `--_ x` adds to `_`, and no option or default can replace the array.
- **Defaults:** a default of `undefined` counts as no default, and objects you pass as defaults are never modified.
- **Single-dash booleans:** `-b=false` stores the string `'false'`, because the conversion rule only covers `--name=value`.