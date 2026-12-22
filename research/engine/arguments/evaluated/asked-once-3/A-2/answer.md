```js
const NUMBER = /^(?:0x[0-9a-f]+|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/;
const HEX = /^0x[0-9a-f]+$/i;
const ENDS_IN_NUMBER = /(?:\d\.?|0x[0-9a-f]+)$/i;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^\p{L}$/u;
const PUNCTUATION = /^[^\p{L}\p{M}\p{N}_]$/u;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const isNumeric = (text) => NUMBER.test(text) || HEX.test(text);

const isUnsafe = (key) => key === '__proto__' || key === 'constructor';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Normalise "one name, an array of names, or nothing" to an array of strings. */
function toNames(value) {
  return [].concat(value ?? [])
    .filter((name) => name === 0 || (name && name !== true))
    .map(String);
}

/** Map every aliased name to the set of all names that mean the same option. */
function buildGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const member of [name, ...toNames(others)]) {
      for (const known of groups.get(member) ?? [member]) merged.add(known);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

/**
 * Turn command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts] string, boolean, alias, default, stopEarly, '--', unknown
 * @returns {object}
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const allBoolean = options.boolean === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const groups = buildGroups(options.alias);
  const strings = new Set(toNames(options.string));
  const booleans = new Set(toNames(options.boolean));

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isString = (name) => namesOf(name).some((n) => strings.has(n));
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isDeclared = (name) => groups.has(name) || strings.has(name) || booleans.has(name);

  const result = { _: [] };

  /** Store a given value under one name, collecting repeats. */
  function store(name, value, keepLast) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;

    // `_` must always remain an array of words, so an option called `_` adds to it.
    if (path[0] === '_') {
      if (path.length === 1) result._.push(value);
      return;
    }

    const last = path.pop();
    let node = result;
    for (const key of path) {
      // A plain value that is in the way of a nested one is replaced.
      if (!hasOwn(node, key) || !isPlainObject(node[key])) node[key] = {};
      node = node[key];
    }

    if (!hasOwn(node, last) || keepLast || typeof node[last] === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(node[last])) {
      node[last].push(value);
    } else {
      node[last] = [node[last], value];
    }
  }

  /** Store a fallback under one name, never disturbing anything already there. */
  function fill(name, value) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;

    const last = path.pop();
    let node = result;
    for (const key of path) {
      if (!hasOwn(node, key)) {
        node[key] = {};
      } else if (isPlainObject(node[key])) {
        // Copy, because this may be an object the caller passed as a default.
        node[key] = { ...node[key] };
      } else {
        return;
      }
      node = node[key];
    }
    if (!hasOwn(node, last)) node[last] = value;
  }

  /** Record an option that was given in `word`, unless `unknown` rejects it. */
  function setOption(name, value, word) {
    if (unknown && !isDeclared(name)) {
      const madeBoolean = allBoolean && word.startsWith('--') && word.indexOf('=', 3) === -1;
      if (!madeBoolean && unknown(word) === false) return;
    }
    const converted =
      typeof value === 'string' && !isString(name) && isNumeric(value) ? Number(value) : value;
    const keepLast = isBoolean(name);
    for (const each of namesOf(name)) store(each, converted, keepLast);
  }

  const setBare = (name, word) => setOption(name, isString(name) ? '' : true, word);

  /** Set an option that may use the next word. Returns how many words it used. */
  function setFromNext(name, next, boolean, word) {
    const usable =
      next !== undefined &&
      (boolean ? next === 'true' || next === 'false' : !OPTION_LIKE.test(next));
    if (!usable) {
      setBare(name, word);
      return 0;
    }
    setOption(name, boolean ? next === 'true' : next, word);
    return 1;
  }

  function parseDouble(word, next) {
    // Searching from 3 means a name always has at least one character.
    const equals = word.indexOf('=', 3);
    if (equals !== -1) {
      const name = word.slice(2, equals);
      const value = word.slice(equals + 1);
      setOption(name, booleans.has(name) ? value !== 'false' : value, word);
      return 0;
    }
    if (word.startsWith('--no-') && word.length > 5) {
      setOption(word.slice(5), false, word);
      return 0;
    }
    const name = word.slice(2);
    return setFromNext(name, next, allBoolean || isBoolean(name), word);
  }

  function parseSingle(word, next) {
    const chars = Array.from(word.slice(1));
    const end = chars.length - 1;

    for (let i = 0; i < end; i++) {
      const name = chars[i];
      const following = chars[i + 1];
      const rest = chars.slice(i + 1).join('');

      if (LETTER.test(name)) {
        if (following === '=') {
          setOption(name, rest.slice(1), word);
          return 0;
        }
        if (ENDS_IN_NUMBER.test(rest)) {
          setOption(name, rest, word);
          return 0;
        }
      }

      const isOwnOption = i + 1 === end && following !== '-' && following !== '=';
      if (PUNCTUATION.test(following) && !isOwnOption) {
        setOption(name, rest, word);
        return 0;
      }

      setBare(name, word);
    }

    // An empty next word is not a value for a single-dash option.
    const name = chars[end];
    return setFromNext(name, next === '' ? undefined : next, isBoolean(name), word);
  }

  const divider = args.indexOf('--');
  const words = divider === -1 ? args : args.slice(0, divider);
  const afterDivider = divider === -1 ? [] : args.slice(divider + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (word.startsWith('--')) {
      i += parseDouble(word, words[i + 1]);
    } else if (word.startsWith('-') && word.length > 1) {
      i += parseSingle(word, words[i + 1]);
    } else {
      if (!unknown || unknown(word) !== false) {
        result._.push(!strings.has('_') && isNumeric(word) ? Number(word) : word);
      }
      if (options.stopEarly) {
        for (const remaining of words.slice(i + 1)) result._.push(remaining);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (value === undefined) continue;
    // A declared boolean only accepts a default under its declared name.
    if (isBoolean(name) && !booleans.has(name)) continue;
    for (const each of namesOf(name)) fill(each, value);
  }
  for (const name of booleans) {
    for (const each of namesOf(name)) fill(each, false);
  }

  if (options['--']) {
    result['--'] = afterDivider;
  } else {
    for (const word of afterDivider) result._.push(word);
  }

  return result;
}
```

I haven't run this. Where the definition left something open, I chose the following:

- **Chained aliases:** aliases that share a name are merged, so `{a: 'b', b: 'c'}` makes all three the same option.
- **Colliding names:** with `--a 1 --a.b 2`, the later nested value replaces the plain one instead of throwing an error. Defaults never overwrite anything that was given, and default objects you pass in are never modified.
- **An option named `_`:** its value is added to the `_` array, so `_` is always an array.
- **Attached hex:** `-n0xff` gives `n` the value 255, because hex counts as a number elsewhere in the rules.
- **Non-English letters:** these count as letters in single-dash words, not as punctuation.
- **`undefined` defaults:** these are treated as if no default was set.