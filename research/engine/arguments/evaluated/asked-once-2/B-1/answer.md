```js
const NUMBER = /^(?:0x[\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const toNumber = (text) => (NUMBER.test(text) ? Number(text) : text);

const toNames = (value) =>
  [value].flat().filter((name) => typeof name === 'string' && name !== '');

const isContainer = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// The path of a (possibly dotted) name, or null if it must not be written.
// `_` is reserved for ordinary words.
function toPath(name) {
  const path = name.split('.');
  return path[0] === '_' || path.some((part) => FORBIDDEN.has(part)) ? null : path;
}

// Every name mapped to the set of all names that mean the same option.
function groupAliases(alias) {
  const groups = new Map();
  for (const [key, value] of Object.entries(alias)) {
    const merged = new Set();
    for (const name of [key, ...toNames(value)]) {
      for (const member of groups.get(name) ?? [name]) merged.add(member);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const { unknown, stopEarly } = options;

  const allBooleans = options.boolean === true;
  const booleans = new Set(toNames(options.boolean));
  const strings = new Set(toNames(options.string));
  const groups = groupAliases(options.alias ?? {});
  const known = new Set([...booleans, ...strings, ...groups.keys()]);

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));

  const result = { _: [] };

  const read = (path) => {
    let node = result;
    for (const key of path) {
      if (!isContainer(node) || !Object.hasOwn(node, key)) return undefined;
      node = node[key];
    }
    return node;
  };

  // True if the path has a value, or something that is not an object is in the way.
  const isTaken = (path) => {
    let node = result;
    for (const key of path) {
      if (!isContainer(node)) return true;
      if (!Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  };

  const write = (path, value, copy = false) => {
    let node = result;
    for (const key of path.slice(0, -1)) {
      if (!Object.hasOwn(node, key) || !isContainer(node[key])) node[key] = {};
      else if (copy) node[key] = { ...node[key] }; // don't mutate a caller's default
      node = node[key];
    }
    node[path.at(-1)] = value;
  };

  const setOption = (name, raw, arg) => {
    const exempt = allBooleans && arg.startsWith('--') && !arg.includes('=');
    if (!known.has(name) && !exempt && unknown?.(arg) === false) return;

    const value = typeof raw === 'string' && !isString(name) ? toNumber(raw) : raw;
    if (name === '_') {
      result._.push(value);
      return;
    }

    const path = toPath(name);
    if (!path) return;

    const current = read(path);
    let stored = value;
    if (current !== undefined && typeof current !== 'boolean' && !isBoolean(name)) {
      stored = Array.isArray(current) ? [...current, value] : [current, value];
    }
    for (const alias of namesOf(name)) {
      const aliasPath = toPath(alias);
      if (aliasPath) write(aliasPath, stored);
    }
  };

  // For an option that may take the following word. Returns the number of words taken.
  const setFromNext = (name, next, booleanLike, arg) => {
    if (booleanLike && (next === 'true' || next === 'false')) {
      setOption(name, next === 'true', arg);
      return 1;
    }
    if (!booleanLike && next !== undefined && !LOOKS_LIKE_OPTION.test(next)) {
      setOption(name, next, arg);
      return 1;
    }
    setOption(name, isString(name) ? '' : true, arg);
    return 0;
  };

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const rest = end === -1 ? [] : args.slice(end + 1);
  let unparsed = [];

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];
    let match;

    if ((match = /^--([^=]+)=(.*)$/s.exec(arg))) {
      const [, name, value] = match;
      setOption(name, booleans.has(name) ? value !== 'false' : value, arg);
    } else if ((match = /^--no-(.+)$/s.exec(arg))) {
      setOption(match[1], false, arg);
    } else if (arg.startsWith('--')) {
      const name = arg.slice(2);
      i += setFromNext(name, next, allBooleans || isBoolean(name), arg);
    } else if (arg.startsWith('-') && arg !== '-') {
      const chars = Array.from(arg.slice(1));
      for (let j = 0; j < chars.length; j++) {
        const name = chars[j];
        const tail = chars.slice(j + 1).join('');

        if (tail === '') {
          // An empty word is never taken by a single-dash option.
          i += setFromNext(name, next || undefined, isBoolean(name), arg);
          break;
        }

        const isLetter = /^[A-Za-z]$/.test(name);
        if (isLetter && tail.startsWith('=')) {
          setOption(name, tail.slice(1), arg);
          break;
        }
        if ((isLetter && /\d\.?$/.test(tail)) || /^(?:-|\W.)/su.test(tail)) {
          setOption(name, tail, arg);
          break;
        }
        setOption(name, isString(name) ? '' : true, arg);
      }
    } else {
      if (unknown?.(arg) !== false) {
        result._.push(isString('_') ? arg : toNumber(arg));
      }
      if (stopEarly) {
        unparsed = words.slice(i + 1);
        break;
      }
    }
  }

  const fill = (name, value) => {
    if (!toPath(name)) return;
    const paths = namesOf(name).map(toPath).filter(Boolean);
    if (paths.some(isTaken)) return;
    for (const path of paths) write(path, value, true);
  };

  const defaults = new Map(
    Object.entries(options.default ?? {}).filter(([, value]) => value !== undefined),
  );
  // Booleans go first, so that a default under only an alias of one has no effect.
  for (const name of booleans) {
    if (defaults.has(name)) fill(name, defaults.get(name));
  }
  for (const name of booleans) fill(name, false);
  for (const [name, value] of defaults) fill(name, value);

  result._ = result._.concat(unparsed);
  if (options['--']) result['--'] = rest;
  else result._ = result._.concat(rest);

  return result;
}
```

I haven't run this code. Where the definition left things open, I made these choices:

- **Aliases:** they are transitive, so `a → b` and `b → c` make all three one option.
- **Conflicting dotted names:** in `--a 1 --a.b 2`, the later option replaces the plain value with an object. A default never overwrites a value you typed.
- **The `_` name:** `--_ x` adds to the ordinary words, and it can't overwrite the array.
- **Letters:** "letter" means ASCII `A–Z` and `a–z` in single-dash groups.