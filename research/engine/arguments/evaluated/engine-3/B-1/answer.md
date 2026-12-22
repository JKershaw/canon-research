This is written against your rules, but I couldn't run any code here, so it is untested.

```js
const NUMBER = /^(?:0x[\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;

// One or two dashes followed by a non-dash: never taken as an option's value.
const OPTION_LIKE = /^--?[^-]/;

const isBooleanText = (word) => word === 'true' || word === 'false';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const listOf = (value) => (typeof value === 'boolean' ? [] : [].concat(value ?? []));

/** Splits a dotted name into its parts, or returns null if it must never be set. */
function pathOf(name) {
  const parts = name.split('.');
  return parts.some((part) => part === '__proto__' || part === 'constructor') ? null : parts;
}

/** Maps each aliased name to the set of all its names. Overlapping groups are merged. */
function aliasGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const merged = new Set();
    for (const member of [name, ...listOf(others)]) {
      for (const each of groups.get(member) ?? [member]) merged.add(each);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

/** The text a character in a single-dash group takes from the rest of the group, if any. */
function attachedValue(char, rest) {
  if (/^[a-zA-Z]$/.test(char)) {
    if (rest.startsWith('=')) return rest.slice(1);
    if (/\d\.?$/.test(rest)) return rest;
  }
  if (rest === '-' || /^[^a-zA-Z0-9_]./su.test(rest)) return rest;
  return undefined;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const { unknown } = options;
  const allBooleans = options.boolean === true;

  const groups = aliasGroups(options.alias ?? {});
  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const withAliases = (names) => new Set(names.flatMap(namesOf));

  const listedBooleans = new Set(listOf(options.boolean));
  const booleans = withAliases([...listedBooleans]);
  const strings = withAliases(listOf(options.string));
  const known = new Set([...booleans, ...strings, ...groups.keys()]);

  const result = { _: [] };

  const convert = (name, text) => (strings.has(name) || !NUMBER.test(text) ? text : Number(text));
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  /** Returns the object under node[key] on the way to a dotted name, making one if needed. */
  function descend(node, key, prefix) {
    const exists = Object.hasOwn(node, key);
    const current = exists ? node[key] : undefined;
    if (isObject(current)) return current;

    const child = {};
    if (!exists || typeof current === 'boolean' || booleans.has(prefix)) {
      node[key] = child;
    } else if (Array.isArray(current)) {
      const last = current.at(-1);
      if (isObject(last)) return last;
      node[key] = [...current, child];
    } else {
      node[key] = [current, child];
    }
    return child;
  }

  function assign(name, value) {
    const path = pathOf(name);
    if (!path) return;
    if (path[0] === '_') {
      if (path.length === 1) result._.push(value);
      return;
    }

    let node = result;
    for (let i = 0; i < path.length - 1; i++) {
      node = descend(node, path[i], path.slice(0, i + 1).join('.'));
    }

    const key = path.at(-1);
    const replace = !Object.hasOwn(node, key) || booleans.has(name) || typeof node[key] === 'boolean';
    node[key] = replace ? value : [].concat(node[key], value);
  }

  const set = (name, value) => namesOf(name).forEach((each) => assign(each, value));

  /** Sets an option that was typed, unless `unknown` rejects it. */
  function accept(arg, name, value, isKnown = false) {
    if (!isKnown && !known.has(name) && unknown?.(arg) === false) return;
    set(name, value);
  }

  // Booleans have their values before any words are read.
  for (const name of listedBooleans) {
    const names = namesOf(name);
    if (names.includes('_')) continue;
    const source = names.find((each) => listedBooleans.has(each) && Object.hasOwn(defaults, each));
    set(name, source === undefined ? false : defaults[source]);
  }

  // Cutting at the first `--` means it can never be taken as a value.
  const cut = args.indexOf('--');
  const words = cut === -1 ? args : args.slice(0, cut);
  const rest = cut === -1 ? [] : args.slice(cut + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    // The value of an option that may use the following word.
    const valueFromNext = (name, isBoolean, allowEmpty) => {
      if (isBoolean) {
        if (!isBooleanText(next)) return emptyValue(name);
        i++;
        return next === 'true';
      }
      if (next === undefined || (next === '' && !allowEmpty) || OPTION_LIKE.test(next)) {
        return emptyValue(name);
      }
      i++;
      return convert(name, next);
    };

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=');
      if (equals !== -1) {
        const name = arg.slice(2, equals);
        const text = arg.slice(equals + 1);
        accept(arg, name, listedBooleans.has(name) ? text !== 'false' : convert(name, text));
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        accept(arg, arg.slice(5), false, allBooleans);
      } else {
        const name = arg.slice(2);
        const value = valueFromNext(name, allBooleans || booleans.has(name), true);
        accept(arg, name, value, allBooleans);
      }
    } else if (arg.length > 1 && arg.startsWith('-')) {
      const chars = Array.from(arg.slice(1));
      for (let j = 0; j < chars.length; j++) {
        const name = chars[j];
        const tail = chars.slice(j + 1).join('');
        const attached = attachedValue(name, tail);

        if (attached !== undefined) {
          accept(arg, name, convert(name, attached));
          break;
        }
        const value = tail ? emptyValue(name) : valueFromNext(name, booleans.has(name), false);
        accept(arg, name, value);
      }
    } else {
      if (unknown?.(arg) !== false) result._.push(convert('_', arg));
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  // Fill in defaults for options that have no value under any of their names.
  const has = (name) => {
    let node = result;
    return (pathOf(name) ?? [null]).every((part) => {
      if (part === null || !isObject(node) || !Object.hasOwn(node, part)) return false;
      node = node[part];
      return true;
    });
  };

  const fill = (name, value) => {
    const path = pathOf(name);
    if (!path || path[0] === '_') return;
    let node = result;
    for (const part of path.slice(0, -1)) {
      if (!Object.hasOwn(node, part)) node[part] = {};
      else if (isObject(node[part])) node[part] = { ...node[part] }; // don't mutate a default
      else return; // a value is in the way, so leave it alone
      node = node[part];
    }
    node[path.at(-1)] = value;
  };

  for (const [name, value] of Object.entries(defaults)) {
    const names = namesOf(name);
    if (!names.some(has)) names.forEach((each) => fill(each, value));
  }

  if (options['--']) result['--'] = [...rest];
  else for (const word of rest) result._.push(word);

  return result;
}
```

Where the definition left things open, I chose these behaviours:

- **Overlapping aliases:** groups that share a name are merged, so `{a: 'b', c: 'b'}` makes all three the same option.
- **Dotted name over a plain value:** in `--a 1 --a.b 2`, both are kept, giving `a: [1, {b: 2}]`. A `true` or `false` value is replaced instead.
- **Dotted default blocked by a value:** the default is skipped, so what was typed stays unchanged.
- **The name `_`:** `--_ x` appends to the `_` array, and dotted names under `_` are ignored.
- **Letters and digits:** in single-dash groups, only ASCII counts.