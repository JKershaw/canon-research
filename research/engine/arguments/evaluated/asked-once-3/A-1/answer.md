This has not been run. My choices for the cases the definition leaves open are listed after the code.

```js
const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const ENDS_IN_NUMBER = /(?:\d\.?|0x[0-9a-f]+)$/i;
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const LETTER = /^\p{L}$/u;
const PUNCTUATION = /^[^\p{L}\p{M}\p{N}_]$/u;

const toList = (value) =>
  [].concat(value ?? []).filter((v) => v !== '' && v != null && typeof v !== 'boolean').map(String);

const convert = (text) => (DECIMAL.test(text) || HEX.test(text) ? Number(text) : text);

const isPlainObject = (value) => {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isUnsafe = (path) => path.includes('__proto__') || path.includes('constructor');

/** Map every aliased name to the full set of names that mean the same option. */
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const member of [name, ...toList(others)]) {
      merged.add(member);
      for (const existing of groups.get(member) ?? []) merged.add(existing);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

/** Store a value given on the command line, collecting repeats into an array. */
function store(result, name, value, keepLast) {
  const path = name.split('.');
  if (isUnsafe(path)) return;
  if (path[0] === '_') {
    // `_` is always the array of ordinary words, so it can only be added to.
    if (path.length === 1) result._.push(value);
    return;
  }

  const last = path.pop();
  let target = result;
  for (const key of path) {
    if (!Object.hasOwn(target, key) || !isPlainObject(target[key])) target[key] = {};
    target = target[key];
  }

  const previous = Object.hasOwn(target, last) ? target[last] : undefined;
  if (previous === undefined || keepLast || typeof previous === 'boolean') {
    target[last] = value;
  } else if (Array.isArray(previous)) {
    previous.push(value);
  } else {
    target[last] = [previous, value];
  }
}

/** Store a default, never overwriting an existing value or changing the caller's objects. */
function storeDefault(result, name, value) {
  const path = name.split('.');
  if (isUnsafe(path) || path[0] === '_') return;

  // Check the whole path first, so that nothing is created if it is blocked.
  let probe = result;
  for (const [index, key] of path.entries()) {
    if (!Object.hasOwn(probe, key)) break;
    if (index === path.length - 1 || !isPlainObject(probe[key])) return;
    probe = probe[key];
  }

  const last = path.pop();
  let target = result;
  for (const key of path) {
    // Copy on the way down: this object may belong to the caller's defaults.
    target[key] = Object.hasOwn(target, key) ? { ...target[key] } : {};
    target = target[key];
  }
  target[last] = value;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildAliasGroups(options.alias);
  const namesOf = (name) => groups.get(name) ?? [name];

  const strings = new Set(toList(options.string).flatMap((name) => [...namesOf(name)]));
  const declaredBooleans = new Set(toList(options.boolean));
  // Declared booleans together with all of their aliases.
  const booleans = new Set([...declaredBooleans].flatMap((name) => [...namesOf(name)]));

  const result = { _: [] };
  const given = new Set();

  const isDeclared = (name) => groups.has(name) || strings.has(name) || booleans.has(name);
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const setOption = (name, value, word, impliedBoolean = false) => {
    if (unknown && !impliedBoolean && !isDeclared(name) && unknown(word) === false) return;
    if (isUnsafe(name.split('.'))) return;

    const finalValue = typeof value === 'string' && !strings.has(name) ? convert(value) : value;
    for (const target of namesOf(name)) {
      given.add(target);
      store(result, target, finalValue, booleans.has(target));
    }
  };

  // Decide what an option without an attached value gets from the next word.
  const readNext = (name, next, isBoolean) => {
    if (next !== undefined) {
      if (isBoolean) {
        if (next === 'true' || next === 'false') return { value: next === 'true', used: 1 };
      } else if (!LOOKS_LIKE_OPTION.test(next)) {
        return { value: next, used: 1 };
      }
    }
    return { value: emptyValue(name), used: 0 };
  };

  // Both of these return how many following words were used as a value.
  const readLong = (word, next) => {
    const equals = word.indexOf('=', 3); // a name has at least one character
    if (equals !== -1) {
      const name = word.slice(2, equals);
      const text = word.slice(equals + 1);
      setOption(name, declaredBooleans.has(name) ? text !== 'false' : text, word);
      return 0;
    }

    if (word.startsWith('--no-') && word.length > 5) {
      setOption(word.slice(5), false, word, allBooleans);
      return 0;
    }

    const name = word.slice(2);
    const { value, used } = readNext(name, next, allBooleans || booleans.has(name));
    setOption(name, value, word, allBooleans);
    return used;
  };

  const readShort = (word, next) => {
    const chars = Array.from(word.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const following = chars[i + 1];
      const rest = chars.slice(i + 1).join('');
      const isLetter = LETTER.test(name);

      if (isLetter && following === '=') {
        setOption(name, rest.slice(1), word);
        return 0;
      }

      const isFinalMark = i + 1 === lastIndex && following !== '-' && following !== '=';
      if (
        (isLetter && ENDS_IN_NUMBER.test(rest)) ||
        (PUNCTUATION.test(following) && !isFinalMark)
      ) {
        setOption(name, rest, word);
        return 0;
      }

      setOption(name, emptyValue(name), word);
    }

    const name = chars[lastIndex];
    // Unlike a double-dash option, this one does not accept an empty word.
    const { value, used } = readNext(name, next === '' ? undefined : next, booleans.has(name));
    setOption(name, value, word);
    return used;
  };

  const allWords = Array.from(args ?? [], String);
  const separator = allWords.indexOf('--');
  const words = separator === -1 ? allWords : allWords.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : allWords.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word.startsWith('--')) {
      i += readLong(word, words[i + 1]);
    } else if (word.startsWith('-') && word.length > 1) {
      i += readShort(word, words[i + 1]);
    } else {
      if (!unknown || unknown(word) !== false) {
        result._.push(strings.has('_') ? word : convert(word));
      }
      if (options.stopEarly) {
        for (const remaining of words.slice(i + 1)) result._.push(remaining);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (value === undefined || given.has(name) || isUnsafe(name.split('.'))) continue;
    // A declared boolean only accepts a default under its declared name.
    if (booleans.has(name) && !declaredBooleans.has(name)) continue;
    for (const target of namesOf(name)) storeDefault(result, target, value);
  }

  for (const name of booleans) {
    if (!given.has(name)) storeDefault(result, name, false);
  }

  if (options['--']) {
    result['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) result._.push(word);
  }

  return result;
}
```

Where the definition was open, I chose:

- **Alias chains:** they join up, so `{a: 'b', b: 'c'}` makes all three names the same option.
- **`--no-name=value`:** this is an ordinary option called `no-name`, because the `=` form is checked first.
- **Conflicting nesting:** `--a 1 --a.b 2` gives `{a: {b: 2}}`. Defaults never overwrite something given on the command line, and your default objects are never modified.
- **An option named `_`:** `--_ x` adds to the ordinary words, so `_` is always an array. Dotted names under it, such as `--_.a`, are ignored.
- **Attached hex:** `-n0x1f` gives `n` 31, since hex counts as a number elsewhere in the rules.
- **Built-in names:** options such as `--toString` behave like any other option.
- **Non-English letters:** they count as letters, not punctuation, in single-dash words.
- **`undefined` defaults:** a default of `undefined` counts as no default.