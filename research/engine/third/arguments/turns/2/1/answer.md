I couldn't run code in this session, so this module is untested. I checked it only by reading it against your rules.

```js
// Turns command-line words into an object. Words belonging to no option go in `_`.

const NUMBER = /^(?:0x[\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
// One or two dashes then a non-dash: a word that is never taken as a value.
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const toList = (value) =>
  [value].flat().filter((name) => typeof name === 'string' && name !== '');

const toNumber = (text) => (NUMBER.test(text) ? Number(text) : text);

// Maps each aliased name to the set of all its names (aliases are transitive).
function groupAliases(alias) {
  const groups = new Map();
  for (const [key, value] of Object.entries(alias)) {
    const names = [key, ...toList(value)];
    const group = new Set(names);
    for (const name of names) {
      for (const other of groups.get(name) ?? []) group.add(other);
    }
    for (const name of group) groups.set(name, group);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const groups = groupAliases(options.alias ?? {});
  const namesOf = (name) => groups.get(name) ?? [name];
  const expand = (list) => new Set(list.flatMap((name) => [...namesOf(name)]));

  const allBooleans = options.boolean === true;
  const listedBooleans = new Set(toList(options.boolean));
  const booleans = expand([...listedBooleans]);
  const strings = expand(toList(options.string));
  const known = new Set([...groups.keys(), ...booleans, ...strings]);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = new Map(
    Object.entries(options.default ?? {}).filter(([, value]) => value !== undefined),
  );

  const result = { _: [] };
  const nests = new WeakSet(); // objects created here to hold dotted names
  const given = new Set();

  // Finds where a (possibly dotted) name lives, creating objects on the way.
  // With `overwrite`, a plain value standing in the way is replaced.
  function locate(name, overwrite) {
    const parts = name.split('.');
    if (parts.some((part) => FORBIDDEN.has(part))) return null;
    const key = parts.pop();
    let node = result;
    for (const part of parts) {
      const exists = Object.hasOwn(node, part);
      if (!exists || !nests.has(node[part])) {
        if (node === result && part === '_') return null;
        if (exists && !overwrite) return null;
        node[part] = {};
        nests.add(node[part]);
      }
      node = node[part];
    }
    return { node, key };
  }

  // Records a value from the command line under every name of the option.
  function store(name, raw) {
    const value = typeof raw === 'string' && !strings.has(name) ? toNumber(raw) : raw;
    for (const alias of namesOf(name)) {
      given.add(alias);
      const spot = locate(alias, true);
      if (!spot) continue;
      const { node, key } = spot;

      if (node === result && key === '_') {
        result._.push(value);
        continue;
      }

      const current = Object.hasOwn(node, key) ? node[key] : undefined;
      if (
        current === undefined ||
        booleans.has(name) ||
        typeof current === 'boolean' ||
        nests.has(current)
      ) {
        node[key] = value;
      } else if (Array.isArray(current)) {
        current.push(value);
      } else {
        node[key] = [current, value];
      }
    }
  }

  // Sets a fallback under every name of an option that was not given.
  function fill(name, value) {
    const names = [...namesOf(name)];
    if (names.some((alias) => given.has(alias))) return;
    for (const alias of names) {
      const spot = locate(alias, false);
      if (spot && !Object.hasOwn(spot.node, spot.key)) spot.node[spot.key] = value;
    }
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const literal = separator === -1 ? [] : args.slice(separator + 1);
  let i = 0;

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // The value for an option that is allowed to consume the following word.
  function takeValue(name, isFlag, allowEmpty) {
    const next = words[i + 1];
    if (isFlag) {
      if (next === 'true' || next === 'false') {
        i++;
        return next === 'true';
      }
    } else if (next !== undefined && (allowEmpty || next !== '') && !LOOKS_LIKE_OPTION.test(next)) {
      i++;
      return next;
    }
    return emptyValue(name);
  }

  function emit(name, value, arg, implicitlyKnown = false) {
    if (!implicitlyKnown && !known.has(name) && unknown?.(arg) === false) return;
    store(name, value);
  }

  function parseLong(arg) {
    const equals = arg.indexOf('=');
    if (equals !== -1) {
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      emit(name, listedBooleans.has(name) ? text !== 'false' : text, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      emit(arg.slice(5), false, arg, allBooleans);
    } else {
      const name = arg.slice(2);
      const value = takeValue(name, allBooleans || booleans.has(name), true);
      emit(name, value, arg, allBooleans);
    }
  }

  function parseShort(arg) {
    const chars = Array.from(arg.slice(1));
    for (let j = 0; j < chars.length; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = /^[a-zA-Z]$/.test(name);

      if (rest === '') {
        emit(name, takeValue(name, booleans.has(name), false), arg);
      } else if (isLetter && rest.startsWith('=')) {
        emit(name, rest.slice(1), arg);
        return;
      } else if ((isLetter && /\d\.?$/.test(rest)) || rest === '-' || /^\W./su.test(rest)) {
        emit(name, rest, arg);
        return;
      } else {
        emit(name, emptyValue(name), arg);
      }
    }
  }

  for (; i < words.length; i++) {
    const arg = words[i];
    if (arg.startsWith('--')) {
      parseLong(arg);
    } else if (arg.startsWith('-') && arg !== '-') {
      parseShort(arg);
    } else {
      if (unknown?.(arg) !== false) {
        result._.push(strings.has('_') ? arg : toNumber(arg));
      }
      if (options.stopEarly) {
        result._ = result._.concat(words.slice(i + 1));
        break;
      }
    }
  }

  // Defaults for booleans count only under the names listed in `boolean`.
  for (const name of listedBooleans) {
    if (defaults.has(name)) fill(name, defaults.get(name));
  }
  for (const [name, value] of defaults) {
    if (!booleans.has(name)) fill(name, value);
  }
  for (const name of listedBooleans) fill(name, false);

  if (options['--']) result['--'] = literal;
  else result._ = result._.concat(literal);

  return result;
}
```

These are the choices I made where your rules left things open. Check them, since you and your workers will rely on this daily.

- **Aliases are transitive.** `{a: 'c', b: 'c'}` makes `a`, `b` and `c` one option.
- **Plain and dotted names that clash:** the later one wins. `--a 1 --a.b 2` gives `{a: {b: 2}}`, and the reverse order gives `a: 1` for `--a.b 2 --a 1`.
- **An option named `_`** adds its value to the `_` array, so `_` is always an array. Names like `_.x` are ignored.
- **`default` values of `undefined`** count as absent.
- **"Letter" means A–Z and a–z** in single-dash groups.
- **Large or zero-padded numbers are converted**, as your number rule says. So `007` becomes `7`, and very long IDs lose precision. List those options in `string`.