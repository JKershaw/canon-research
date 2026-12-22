This module implements every rule in the definition. I haven't run it, so it's worth trying your own cases first.

```js
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{N}\p{M}]/u;
const ENDS_IN_NUMBER = /\d\.?$/;

const list = (value) => [].concat(value ?? []).filter(Boolean).map(String);
const looksNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
const isOption = (word) => word.length > 1 && word[0] === '-';
const isTrueOrFalse = (word) => word === 'true' || word === 'false';
const isContainer = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isUnsafe = (path) =>
  path.some((part) => part === '__proto__' || part === 'constructor');

/** Map every aliased name to the full set of names (itself included) it shares. */
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const member of [name, ...list(others)]) {
      for (const existing of groups.get(member) ?? [member]) merged.add(existing);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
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
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildAliasGroups(options.alias);
  const namesOf = (name) => groups.get(name) ?? [name];

  // Names listed in `boolean` themselves, and those names plus their aliases.
  const declaredBooleans = new Set(allBooleans ? [] : list(options.boolean));
  const booleans = new Set([...declaredBooleans].flatMap((name) => [...namesOf(name)]));
  const strings = new Set(list(options.string).flatMap((name) => [...namesOf(name)]));

  const result = {};
  const loose = [];
  // Nested objects made here, as opposed to ones that came from `default`.
  const created = new WeakSet();

  const isKnown = (name) =>
    strings.has(name) || declaredBooleans.has(name) || groups.has(name);

  const bareValue = (name) => (strings.has(name) ? '' : true);

  /** Store a typed value under one name, collecting repeats. */
  function store(name, value) {
    if (name === '_') {
      loose.push(value);
      return;
    }
    const path = name.split('.');
    // `_` always stays a plain list of words, so nothing may be nested in it.
    if (path[0] === '_' || isUnsafe(path)) return;

    const last = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part) || !isContainer(target[part])) {
        target[part] = {};
        created.add(target[part]);
      }
      target = target[part];
    }

    const current = Object.hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  /** Store a fallback under one name, never disturbing what is already there. */
  function fill(name, value) {
    const path = name.split('.');
    if (path[0] === '_' || isUnsafe(path)) return;

    const last = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part)) {
        target[part] = {};
        created.add(target[part]);
      } else if (!isContainer(target[part])) {
        return;
      } else if (!created.has(target[part])) {
        // Copy, so that the caller's default objects are not modified.
        target[part] = { ...target[part] };
        created.add(target[part]);
      }
      target = target[part];
    }
    if (!Object.hasOwn(target, last)) target[last] = value;
  }

  /** Handle one typed option: ask `unknown`, convert, store under all names. */
  function setOption(name, raw, word, known = isKnown(name)) {
    if (!known && unknown && unknown(word) === false) return;
    const value =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw)
        ? Number(raw)
        : raw;
    for (const each of namesOf(name)) store(each, value);
  }

  /** Handle a `--word`. Returns true if it used up the next word. */
  function readLong(word, next) {
    const assigned = /^--([^=]+)=([\s\S]*)$/.exec(word);
    if (assigned) {
      const [, name, text] = assigned;
      setOption(name, declaredBooleans.has(name) ? text !== 'false' : text, word);
      return false;
    }

    const coveredByAll = allBooleans && !word.includes('=');

    if (word.startsWith('--no-') && word.length > 5) {
      const name = word.slice(5);
      setOption(name, false, word, coveredByAll || isKnown(name));
      return false;
    }

    const name = word.slice(2);
    const known = coveredByAll || isKnown(name);
    if (next !== undefined && !isOption(next)) {
      if (!booleans.has(name) && !allBooleans) {
        setOption(name, next, word, known);
        return true;
      }
      // Under `boolean: true` a string option never takes the next word.
      if (isTrueOrFalse(next) && (booleans.has(name) || !strings.has(name))) {
        setOption(name, next === 'true', word, known);
        return true;
      }
    }
    setOption(name, bareValue(name), word, known);
    return false;
  }

  /** Handle a `-group`. Returns true if it used up the next word. */
  function readShort(word, next) {
    const letters = [...word.slice(1)];
    const last = letters.pop();

    for (let i = 0; i < letters.length; i++) {
      const letter = letters[i];
      const rest = letters.slice(i + 1).join('') + last;
      if (
        STARTS_WITH_PUNCTUATION.test(rest) ||
        (LETTER.test(letter) && ENDS_IN_NUMBER.test(rest))
      ) {
        setOption(letter, rest[0] === '=' ? rest.slice(1) : rest, word);
        return false;
      }
      setOption(letter, bareValue(letter), word);
    }

    // An empty next word is deliberately not taken here.
    if (next && !isOption(next)) {
      if (!booleans.has(last)) {
        setOption(last, next, word);
        return true;
      }
      if (isTrueOrFalse(next)) {
        setOption(last, next === 'true', word);
        return true;
      }
    }
    setOption(last, bareValue(last), word);
    return false;
  }

  const all = Array.from(args ?? [], String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (isOption(word)) {
      const read = word[1] === '-' ? readLong : readShort;
      if (read(word, words[i + 1])) i++;
      continue;
    }

    if (!unknown || unknown(word) !== false) {
      loose.push(!strings.has('_') && looksNumeric(word) ? Number(word) : word);
    }
    if (options.stopEarly) {
      for (const remaining of words.slice(i + 1)) loose.push(remaining);
      break;
    }
  }

  // Fallbacks go in last, so typed values never collect alongside them.
  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (value === undefined) continue;
    for (const each of namesOf(name)) fill(each, value);
  }
  for (const name of booleans) fill(name, false);

  if (options['--']) {
    result['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) loose.push(word);
  }
  result._ = loose;

  return result;
}
```

Where the definition left something open, I chose the following:

- **Aliases:** they work in both directions and chain, so `{a: 'b', b: 'c'}` makes all three names one option. A default given to any of those names applies to all of them.
- **Conflicting shapes:** with `--a 1 --a.b 2`, the later nested form wins and gives `{a: {b: 2}}`. Defaults never overwrite typed values this way.
- **The name `_`:** `--_ x` adds `x` to the loose words, while dotted names under `_` are ignored so it always stays an array.
- **Your `opts`:** default objects are copied before anything is nested into them, so `opts` is never modified.
- **`--no-name=value`:** this is read as an ordinary option called `no-name`, because only the form without an equals sign negates.