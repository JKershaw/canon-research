This module implements every rule in your definition. I couldn't run code here, so it's untested.

```js
const NUMBER = /^(?:0[xX][0-9a-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
// A word like this is never taken as the value of the option before it.
const OPTION_LIKE = /^--?[^-]/;
const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);
const PRIMITIVES = new Set(['boolean', 'number', 'string']);

const toNames = (value) =>
  [value ?? []].flat().filter((name) => typeof name === 'string' && name !== '');

const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

// A dotted name that could reach a prototype. Such names are silently ignored.
function isUnsafe(name) {
  const parts = name.split('.');
  return parts.length > 1 && parts.some((part) => UNSAFE_PARTS.has(part));
}

// A whole name that every object already has, such as `toString`.
function assertAllowed(name) {
  if (name in Object.prototype) {
    throw new Error(`Option name is not allowed: ${name}`);
  }
}

// Returns the object holding the last part of a dotted name, only if it exists.
function lookup(target, name) {
  const parts = name.split('.');
  const key = parts.pop();
  let node = target;
  for (const part of parts) {
    node = own(node, part);
    if (node === null || typeof node !== 'object') return undefined;
  }
  return Object.hasOwn(node, key) ? { node, key } : undefined;
}

function read(target, name) {
  const found = lookup(target, name);
  return found && found.node[found.key];
}

function write(target, name, value) {
  assertAllowed(name);
  const parts = name.split('.');
  const key = parts.pop();
  let node = target;
  for (const part of parts) {
    let child = own(node, part);
    if (PRIMITIVES.has(typeof child)) {
      throw new Error(`Cannot set option "${name}": "${part}" already holds a value`);
    }
    if (child === undefined || child === null) {
      child = {};
      node[part] = child;
    }
    node = child;
  }
  node[key] = value;
}

// Maps each name used in `alias` to the set of all names equal to it.
function groupAliases(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const group = groups.get(name) ?? new Set([name]);
    groups.set(name, group);
    for (const other of toNames(others)) {
      for (const member of groups.get(other) ?? [other]) {
        group.add(member);
        groups.set(member, group);
      }
    }
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const { unknown, stopEarly } = options;
  const defaults = options.default ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : toNames(options.boolean));
  const strings = new Set(toNames(options.string));
  const groups = groupAliases(options.alias ?? {});

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));
  const isKnown = (name) => strings.has(name) || booleans.has(name) || groups.has(name);
  const keep = (arg) => typeof unknown !== 'function' || unknown(arg) !== false;
  const convert = (name, value) =>
    typeof value === 'string' && !isString(name) && NUMBER.test(value) ? Number(value) : value;
  const emptyValue = (name) => (isString(name) ? '' : true);
  // The names that can be stored as keys. `_` is handled separately.
  const keysFor = (name) => namesOf(name).filter((n) => n !== '_' && !isUnsafe(n));

  const result = { _: [] };

  // Booleans start as false, or as the default under a listed name.
  const initialised = new Set();
  for (const name of booleans) {
    if (initialised.has(name)) continue;
    const listed = namesOf(name).find((n) => booleans.has(n) && own(defaults, n) !== undefined);
    const value = listed === undefined ? false : defaults[listed];
    for (const n of namesOf(name)) initialised.add(n);
    for (const key of keysFor(name)) write(result, key, value);
  }

  function store(name, value) {
    if (isUnsafe(name)) return;
    if (namesOf(name).includes('_')) result._.push(value);

    const keys = keysFor(name);
    if (keys.length === 0) return;

    const current = read(result, name === '_' ? keys[0] : name);
    let updated = value;
    if (current !== undefined && typeof current !== 'boolean' && !isBoolean(name)) {
      if (Array.isArray(current)) {
        current.push(value);
        updated = current;
      } else {
        updated = [current, value];
      }
    }
    for (const key of keys) write(result, key, updated);
  }

  function setOption(name, value, arg) {
    assertAllowed(name);
    const declared =
      isKnown(name) || (allBooleans && arg.startsWith('--') && !arg.includes('='));
    if (!declared && !keep(arg)) return;
    store(name, convert(name, value));
  }

  // Sets an option that may use the following word. Returns the number of words used.
  function setWithNext(name, arg, next, asBoolean) {
    if (asBoolean || isBoolean(name)) {
      if (next === 'true' || next === 'false') {
        setOption(name, next === 'true', arg);
        return 1;
      }
    } else if (next !== undefined && !OPTION_LIKE.test(next)) {
      setOption(name, next, arg);
      return 1;
    }
    setOption(name, emptyValue(name), arg);
    return 0;
  }

  // Handles `-abc`. Returns the number of following words used.
  function setShort(arg, next) {
    const chars = Array.from(arg.slice(1));
    for (let i = 0; i < chars.length - 1; i++) {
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
        (chars.length - i > 2 && /^\W/.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }
    // An empty word is never taken by a single-dash option.
    return setWithNext(chars.at(-1), arg, next === '' ? undefined : next, false);
  }

  const end = args.indexOf('--');
  const head = end === -1 ? args : args.slice(0, end);
  const tail = end === -1 ? [] : args.slice(end + 1);

  for (let i = 0; i < head.length; i++) {
    const arg = head[i];
    const assignment = /^--([^=]+)=([\s\S]*)$/.exec(arg);

    if (/^--=[\s\S]*=/.test(arg)) {
      throw new Error(`Invalid argument: ${arg}`);
    } else if (assignment) {
      const [, name, text] = assignment;
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
    } else if (/^--no-[\s\S]/.test(arg)) {
      setOption(arg.slice(5), false, arg);
    } else if (arg.startsWith('--')) {
      i += setWithNext(arg.slice(2), arg, head[i + 1], allBooleans);
    } else if (arg.length > 1 && arg.startsWith('-')) {
      i += setShort(arg, head[i + 1]);
    } else {
      if (keep(arg)) result._.push(convert('_', arg));
      if (stopEarly) {
        for (i++; i < head.length; i++) result._.push(head[i]);
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (value === undefined || isUnsafe(name) || lookup(result, name)) continue;
    for (const key of keysFor(name)) {
      if (!lookup(result, key)) write(result, key, value);
    }
  }

  if (options['--']) {
    result['--'] = tail;
  } else {
    for (const word of tail) result._.push(word);
  }

  return result;
}
```

**Choices I made where the definition was open**
- Aliases chain: `a → b` and `b → c` make all three equal.
- If any name in an alias group is boolean or string, the whole group behaves that way. The exception is `--name=value`, where you specified the exact listed name.
- A reserved name such as `--toString` throws before `unknown` is consulted.
- A default of `undefined` counts as no default.

**Things that could catch you or your workers out**
- `-v=false` gives the **string** `"false"`, which is truthy. So does `--verbose=false` if only its alias `v` is listed in `boolean`. Use `--no-verbose`, or list every spelling in `boolean`.
- Long numeric IDs lose precision and leading zeros disappear (`007` becomes `7`). List those options in `string`, and add `_` if they appear as ordinary words.
- Some input throws, so wrap the call in `try`/`catch` if the arguments come from something you don't control.