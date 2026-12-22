```js
/**
 * Command-line argument parser.
 *
 *   parse(['-x', '3', '--name=tyger', 'file'])  ->  { _: ['file'], x: 3, name: 'tyger' }
 *
 * Syntax:
 *   --key=value, --key value     long option with a value
 *   --key                        true ('' if `key` is declared a string)
 *   --no-key                     false
 *   -abc                         a, b and c set to true
 *   -k value, -k=value, -k5      short option with a value
 *   -I/usr/include               a non-word character starts an attached value
 *   --a.b.c 1                    nested: { a: { b: { c: 1 } } }
 *   --                           everything after it is taken verbatim
 *
 * Values that look like numbers become numbers unless the option is declared
 * a string. An option given more than once collects its values in an array.
 * Booleans never consume the following word, except a literal true or false.
 *
 * Options (all optional):
 *   string    name or names whose values are always kept as strings; '_' covers
 *             the positional words
 *   boolean   name or names that are flags (false unless given); `true` makes
 *             every `--key` without `=` a flag
 *   alias     { name: other | [others] }; every name in a group gets the value
 *   default   { name: value } for options that were not given
 *   stopEarly stop at the first positional word; the rest goes to `_` untouched
 *   '--'      put the words after `--` in argv['--'] instead of argv._
 *   unknown   called with each argument that is not declared in the options;
 *             returning false keeps that argument out of the result
 *
 * The names `__proto__` and `constructor` are never written (prototype
 * pollution guard), and `_` cannot be set as an option.
 */

const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
const SHORT_NUMBER = /^-?\d+(?:\.\d*)?(?:e-?\d+)?$/i;
const OPTION_LIKE = /^--?[^-]/;
const BARE_LONG = /^--[^=]+$/;
const LETTER = /^[A-Za-z]$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

function isObject(value) {
  return value !== null && typeof value === 'object';
}

function isPlainObject(value) {
  if (!isObject(value) || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNumber(text) {
  return (HEX.test(text) || DECIMAL.test(text)) && Number.isFinite(Number(text));
}

/** Normalise "a name or an array of names" into an array of strings. */
function toNames(value) {
  const names = [];
  for (const item of Array.isArray(value) ? value : [value]) {
    if (typeof item === 'string' ? item !== '' : typeof item === 'number') {
      names.push(String(item));
    }
  }
  return names;
}

/** Normalise the input into an array of strings. */
function toWords(args) {
  let list;
  if (args === undefined || args === null) {
    list = [];
  } else if (typeof args === 'string') {
    list = args.split(/\s+/).filter(Boolean);
  } else if (typeof args[Symbol.iterator] === 'function') {
    list = args;
  } else {
    throw new TypeError('parse: expected an array of strings');
  }
  const words = [];
  for (const item of list) {
    if (item !== undefined && item !== null) words.push(String(item));
  }
  return words;
}

/** Create an own data property, whatever the prototype chain looks like. */
function define(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/** Split a dotted key; null if it must not be written. */
function toPath(key) {
  const path = key.split('.');
  if (path[0] === '_') return null;
  return path.some((segment) => FORBIDDEN.has(segment)) ? null : path;
}

export default function parse(args, opts) {
  const options = isObject(opts) ? opts : {};
  const defaults = isObject(options.default) ? options.default : {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBools = options.boolean === true;

  // Aliases form groups: every name in a group refers to the same option.
  const groups = new Map();
  const groupOf = (name) => groups.get(name) ?? [name];
  const link = (a, b) => {
    const group = groups.get(a) ?? new Set([a]);
    for (const name of groupOf(b)) group.add(name);
    for (const name of group) groups.set(name, group);
  };
  if (isObject(options.alias)) {
    for (const key of Object.keys(options.alias)) {
      link(key, key);
      for (const name of toNames(options.alias[key])) link(key, name);
    }
  }

  const strings = new Set();
  for (const name of toNames(options.string)) {
    for (const member of groupOf(name)) strings.add(member);
  }

  // An option declared both string and boolean is treated as a string.
  const bools = new Set();
  if (!allBools) {
    for (const name of toNames(options.boolean)) {
      for (const member of groupOf(name)) {
        if (!strings.has(member)) bools.add(member);
      }
    }
  }

  const declared = (key) =>
    strings.has(key) || bools.has(key) || groups.has(key) || Object.hasOwn(defaults, key);

  const positional = [];
  const argv = { _: positional };

  // Containers created here. Anything else (such as an object that came from
  // `default`) is copied before being changed, so the caller's data is safe.
  const owned = new WeakSet([argv]);

  /** Find, creating as needed, the object that holds the last path segment. */
  const parentOf = (path, clobber) => {
    let node = argv;
    for (let i = 0; i < path.length - 1; i += 1) {
      const segment = path[i];
      let child = Object.hasOwn(node, segment) ? node[segment] : undefined;
      if (!owned.has(child) || Array.isArray(child)) {
        if (isPlainObject(child)) child = { ...child };
        else if (child === undefined || clobber) child = {};
        else return null;
        owned.add(child);
        define(node, segment, child);
      }
      node = child;
    }
    return node;
  };

  /** Write a value given on the command line. */
  const store = (key, value, overwrite) => {
    const path = toPath(key);
    if (!path) return;
    const parent = parentOf(path, true);
    const last = path[path.length - 1];
    const current = Object.hasOwn(parent, last) ? parent[last] : undefined;
    if (overwrite || current === undefined || typeof current === 'boolean') {
      define(parent, last, value);
    } else if (Array.isArray(current) && owned.has(current)) {
      current.push(value);
    } else {
      const list = Array.isArray(current) ? [...current, value] : [current, value];
      owned.add(list);
      define(parent, last, list);
    }
  };

  /** Write a default: only where nothing is set, never replacing anything. */
  const fill = (key, value) => {
    const path = toPath(key);
    if (!path) return;
    const parent = parentOf(path, false);
    const last = path[path.length - 1];
    if (parent && !Object.hasOwn(parent, last)) define(parent, last, value);
  };

  // Flags start out false, or at their default, under every one of their names.
  const initialised = new Set();
  for (const name of bools) {
    if (initialised.has(name)) continue;
    const members = [...groupOf(name)];
    const source = [name, ...members].find(
      (member) => Object.hasOwn(defaults, member) && defaults[member] !== undefined,
    );
    const initial = source === undefined ? false : defaults[source];
    for (const member of members) {
      initialised.add(member);
      store(member, initial, true);
    }
  }

  const all = toWords(args);
  const split = all.indexOf('--');
  const words = split === -1 ? all : all.slice(0, split);
  const rest = split === -1 ? [] : all.slice(split + 1);

  let index = 0;

  // `unknown` is asked at most once per argument, even for a group like -abc.
  let askedAt = -1;
  let askedAnswer = true;
  const permitted = (key, arg) => {
    if (!unknown || declared(key) || (allBools && BARE_LONG.test(arg))) return true;
    if (askedAt !== index) {
      askedAt = index;
      askedAnswer = unknown(arg) !== false;
    }
    return askedAnswer;
  };

  const setArg = (key, raw, arg) => {
    if (!permitted(key, arg)) return;
    let value = raw;
    if (typeof value === 'string') {
      if (bools.has(key)) value = value !== 'false';
      else if (!strings.has(key) && isNumber(value)) value = Number(value);
    }
    const overwrite = bools.has(key);
    for (const name of new Set([key, ...groupOf(key)])) store(name, value, overwrite);
  };

  /** Set an option that may take the following word as its value. */
  const takeValue = (key, arg, bool) => {
    const next = words[index + 1];
    if (next !== undefined && !bool && !OPTION_LIKE.test(next)) {
      setArg(key, next, arg);
      index += 1;
    } else if (bool && (next === 'true' || next === 'false')) {
      setArg(key, next === 'true', arg);
      index += 1;
    } else {
      setArg(key, strings.has(key) ? '' : true, arg);
    }
  };

  for (index = 0; index < words.length; index += 1) {
    const arg = words[index];

    if (arg.length > 2 && arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq > 0) {
        setArg(body.slice(0, eq), body.slice(eq + 1), arg);
      } else if (body.length > 3 && body.startsWith('no-') && !declared(body)) {
        setArg(body.slice(3), false, arg);
      } else {
        takeValue(body, arg, bools.has(body) || (allBools && !strings.has(body)));
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      let last = null;
      let at = 1;
      while (at < arg.length) {
        const letter = String.fromCodePoint(arg.codePointAt(at));
        at += letter.length;
        const tail = arg.slice(at);
        if (tail === '') {
          last = letter;
          break;
        }
        if (tail === '-') {
          setArg(letter, tail, arg);
          break;
        }
        const isLetter = LETTER.test(letter);
        if (isLetter && tail[0] === '=') {
          setArg(letter, tail.slice(1), arg);
          break;
        }
        if ((isLetter && SHORT_NUMBER.test(tail)) || /^\W/.test(tail)) {
          setArg(letter, tail, arg);
          break;
        }
        setArg(letter, strings.has(letter) ? '' : true, arg);
      }
      if (last !== null) takeValue(last, arg, bools.has(last));
    } else {
      if (!unknown || unknown(arg) !== false) {
        positional.push(strings.has('_') || !isNumber(arg) ? arg : Number(arg));
      }
      if (options.stopEarly) {
        for (let i = index + 1; i < words.length; i += 1) positional.push(words[i]);
        break;
      }
    }
  }

  for (const key of Object.keys(defaults)) {
    for (const name of new Set([key, ...groupOf(key)])) fill(name, defaults[key]);
  }

  if (options['--']) {
    define(argv, '--', rest);
  } else {
    for (const word of rest) positional.push(word);
  }

  return argv;
}
```

The module is a minimist-style parser; I have not run it, since this session has no way to execute code. Beyond the stated interface, these are the choices I made:

- **Numbers:** values that look like numbers become numbers unless the option is in `string`. Words after `--`, or after the first positional under `stopEarly`, stay as typed.
- **Repeats and dots:** a repeated option collects its values in an array, and `--a.b 1` nests into `{ a: { b: 1 } }`.
- **Booleans:** they never take the next word as a value, except a literal `true` or `false`. An option declared both string and boolean is treated as a string.
- **Aliases:** they form full groups, so `{ a: 'b', b: 'c' }` links all three names. A string or boolean declaration, or a default, on one name applies to the whole group.
- **`unknown`:** it is called at most once per argument, even for a group like `-abc`. An option that only appears in `default` counts as known.
- **Safety:** `__proto__` and `constructor` are never written, and `_` cannot be set as an option. `--constructor` is therefore silently dropped.
- **Input:** a string is split on whitespace, a missing `args` gives an empty result, and null or undefined entries are skipped.