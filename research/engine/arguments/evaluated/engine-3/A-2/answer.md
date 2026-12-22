```js
// Command-line argument parser.

const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const OPTION_LIKE = /^--?[^-]/;

const toNumber = (value) =>
  typeof value === 'string' && (DECIMAL.test(value) || HEX.test(value)) ? Number(value) : value;

// A missing value, one name or an array of names, as an array of names.
const toNames = (value) =>
  [value]
    .flat()
    .filter((name) => typeof name === 'string' || typeof name === 'number')
    .map(String)
    .filter((name) => name !== '');

// Own properties only, so names such as `toString` are not special.
const get = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isUnsafe = (key) => key === '__proto__' || key === 'constructor';

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(toNames(options.boolean));
  const strings = new Set(toNames(options.string));

  // Every aliased name maps to the full list of names for the same option.
  const groups = new Map();
  for (const [name, others] of Object.entries(options.alias ?? {})) {
    const group = [
      ...new Set([name, ...toNames(others)].flatMap((n) => groups.get(n) ?? [n])),
    ];
    for (const member of group) groups.set(member, group);
  }

  const namesOf = (name) => groups.get(name) ?? [name];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));

  const words = [];
  const result = { _: words };

  // Containers created here can be changed in place. Anything else came from
  // the caller's defaults and is copied before it is changed.
  const owned = new WeakSet([words]);
  const own = (container) => {
    owned.add(container);
    return container;
  };
  const writable = (container) => {
    if (owned.has(container)) return container;
    return own(Array.isArray(container) ? [...container] : { ...container });
  };

  // The object under `key` that holds nested names, created if necessary.
  function descend(node, key) {
    const current = get(node, key);
    if (current === undefined || typeof current === 'boolean') {
      return (node[key] = own({}));
    }
    if (isPlainObject(current)) return (node[key] = writable(current));

    // Other values are already there: keep them, and nest in an object
    // collected beside them.
    const list = Array.isArray(current) ? writable(current) : own([current]);
    node[key] = list;
    const index = list.findLastIndex(isPlainObject);
    if (index === -1) {
      const child = own({});
      list.push(child);
      return child;
    }
    return (list[index] = writable(list[index]));
  }

  function write(name, value, replace) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;
    const last = path.pop();
    const node = path.reduce(descend, result);
    const current = get(node, last);

    if (
      current === undefined ||
      typeof current === 'boolean' ||
      (replace && current !== words) // `_` always stays an array
    ) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      node[last] = writable(current);
      node[last].push(value);
    } else {
      node[last] = own([current, value]);
    }
  }

  // True if the name has a value, or if a value that is not an object is in
  // the way, in which case a default must not disturb it.
  function isFilled(name) {
    let node = result;
    for (const key of name.split('.')) {
      if (Array.isArray(node)) node = node.findLast(isPlainObject);
      if (!isPlainObject(node)) return true;
      node = get(node, key);
      if (node === undefined) return false;
    }
    return true;
  }

  const isAccepted = (arg) =>
    typeof options.unknown !== 'function' || options.unknown(arg) !== false;

  const isKnown = (name, arg) =>
    booleans.has(name) ||
    strings.has(name) ||
    groups.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  function setOption(name, raw, arg) {
    if (!isKnown(name, arg) && !isAccepted(arg)) return;
    const value = isString(name) ? raw : toNumber(raw);
    const replace = isBoolean(name);
    for (const n of namesOf(name)) write(n, value, replace);
  }

  // Sets an option written without an attached value. Returns how many of the
  // following words it used.
  function setFromNext(name, next, asBoolean, arg) {
    if (asBoolean) {
      if (next === 'true' || next === 'false') {
        setOption(name, next === 'true', arg);
        return 1;
      }
    } else if (next !== undefined && !OPTION_LIKE.test(next)) {
      setOption(name, next, arg);
      return 1;
    }
    setOption(name, isString(name) ? '' : true, arg);
    return 0;
  }

  function readLong(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=');
    if (equals !== -1) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }
    if (body.startsWith('no-') && body.length > 3) {
      setOption(body.slice(3), false, arg);
      return 0;
    }
    return setFromNext(body, next, allBooleans || isBoolean(body), arg);
  }

  function readShort(arg, next) {
    const chars = Array.from(arg.slice(1));
    const last = chars.length - 1;

    for (let i = 0; i < last; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);

      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        (isLetter && /\d\.?$/.test(rest)) ||
        rest === '-' ||
        (i + 1 < last && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, isString(name) ? '' : true, arg);
    }

    // An empty word is never taken by a single-dash option.
    const name = chars[last];
    return setFromNext(name, next === '' ? undefined : next, isBoolean(name), arg);
  }

  // Boolean options have a value before any words are read.
  for (const name of booleans) {
    const group = namesOf(name);
    const source = group.find((n) => booleans.has(n) && get(defaults, n) !== undefined);
    const initial = source === undefined ? false : defaults[source];
    const value = isString(name) ? initial : toNumber(initial);
    for (const n of group) {
      if (n !== '_') write(n, value, true);
    }
  }

  const separator = args.indexOf('--');
  const input = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < input.length; i++) {
    const arg = input[i];
    if (arg.startsWith('--')) {
      i += readLong(arg, input[i + 1]);
    } else if (arg.startsWith('-') && arg !== '-') {
      i += readShort(arg, input[i + 1]);
    } else {
      if (isAccepted(arg)) words.push(isString('_') ? arg : toNumber(arg));
      if (options.stopEarly) {
        for (const word of input.slice(i + 1)) words.push(word);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (value === undefined) continue;
    for (const n of namesOf(name)) {
      if (!isFilled(n)) write(n, value, false);
    }
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) words.push(word);
  }

  return result;
}
```

I haven't run this. It needs Node 18 or later, because it uses `findLast` and `findLastIndex`.

Where the definition left something open, I chose the following:

- **Nested names over plain values:** `--a 1 --a.b 2` gives `{a: [1, {b: 2}]}`, so nothing typed is lost. If `a` is only `true` or `false`, the object replaces it.
- **Defaults never disturb typed values:** with a default for `a.b`, typing `--a 5` leaves `a` as `5`. A default of `undefined` counts as no default.
- **Your `opts` are not modified:** objects and arrays from `default` are copied before anything is added to them.
- **Aliases are joined across entries:** `{a: 'b', b: 'c'}` makes all three names the same option. An option is boolean or string under all its names, except where your rules refer to the listed name only.
- **Number-like defaults of boolean options are converted:** the "without number conversion" rule covers only the other defaults.
- **Blocked names:** `__proto__` and `constructor` set nothing themselves, but a safe alias of such a name is still set.
- **Empty names:** `--=x` sets the option with the empty name to `x`.
- **Letters are ASCII only:** in single-dash groups, only `A-Z` and `a-z` count as letters.