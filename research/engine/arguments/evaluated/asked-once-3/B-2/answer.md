I couldn't run code in this session, so the module is untested.

```js
// A whole word that reads as a number.
const NUMBER = /^(?:[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?|0x[\da-fA-F]+)$/;
// Text whose tail reads as a number.
const ENDS_IN_NUMBER = /(?:\d\.?|0x[\da-fA-F]+)$/;
// A word that is never taken as an option's value.
const LOOKS_LIKE_OPTION = /^--?[^-]/;
const LETTER = /^\p{L}$/u;
const PUNCTUATION = /^[^\p{L}\p{M}\p{N}_]$/u;

const toNames = (value) =>
  [value].flat().filter((name) => typeof name === 'string' && name !== '');

const toNumber = (value) =>
  typeof value === 'string' && NUMBER.test(value) ? Number(value) : value;

// "a.b" is a nested path, but names such as "." or "a." are taken literally.
const toPath = (name) => {
  const parts = name.split('.');
  return parts.includes('') ? [name] : parts;
};

// Names that could pollute prototypes or overwrite the list of ordinary words.
const isIgnored = (name) =>
  toPath(name)[0] === '_' ||
  name.split('.').some((part) => part === '__proto__' || part === 'constructor');

// Maps each aliased name to the set of all names for the same option.
function groupAliases(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const group = new Set(groups.get(name) ?? [name]);
    for (const other of toNames(others)) {
      for (const member of groups.get(other) ?? [other]) group.add(member);
    }
    for (const member of group) groups.set(member, group);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const { unknown, stopEarly } = options;
  const defaults = options.default ?? {};
  const allBooleans = options.boolean === true;
  const stringNames = new Set(toNames(options.string));
  const booleanNames = new Set(toNames(options.boolean));
  const groups = groupAliases(options.alias ?? {});
  const declared = new Set([...stringNames, ...booleanNames, ...groups.keys()]);

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isString = (name) => namesOf(name).some((n) => stringNames.has(n));
  const isBoolean = (name) => namesOf(name).some((n) => booleanNames.has(n));

  const result = { _: [] };
  // Objects created here for dotted names, as opposed to values from the caller.
  const branches = new WeakSet();

  function store(name, value, replace) {
    const path = toPath(name);
    const key = path.pop();
    let node = result;

    for (const part of path) {
      if (!Object.hasOwn(node, part) || !branches.has(node[part])) {
        node[part] = {};
        branches.add(node[part]);
      }
      node = node[part];
    }

    if (replace || !Object.hasOwn(node, key) || typeof node[key] === 'boolean') {
      node[key] = value;
    } else if (Array.isArray(node[key])) {
      node[key].push(value);
    } else {
      node[key] = [node[key], value];
    }
  }

  // Is there already something at this name, or in the way of it?
  function isTaken(name) {
    const path = toPath(name);
    let node = result;

    for (const [depth, part] of path.entries()) {
      if (!Object.hasOwn(node, part)) return false;
      if (depth === path.length - 1) break;
      node = node[part];
      if (!branches.has(node)) break;
    }
    return true;
  }

  function give(name, value, word, skipUnknown = false) {
    if (isIgnored(name)) return;
    if (!skipUnknown && !declared.has(name) && unknown?.(word) === false) return;

    const converted = isString(name) ? value : toNumber(value);
    const replace = isBoolean(name);

    for (const alias of namesOf(name)) {
      if (!isIgnored(alias)) store(alias, converted, replace);
    }
  }

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const rest = end === -1 ? [] : args.slice(end + 1);
  let index = 0;

  // The value for an option that may use the following word.
  function readValue(name, boolean, acceptsEmpty) {
    const next = words[index + 1];

    if (boolean) {
      if (next === 'true' || next === 'false') {
        index++;
        return isString(name) ? next : next === 'true';
      }
    } else if (
      next !== undefined &&
      !LOOKS_LIKE_OPTION.test(next) &&
      (next !== '' || acceptsEmpty)
    ) {
      index++;
      return next;
    }
    return isString(name) ? '' : true;
  }

  function parseLong(word) {
    const equals = word.indexOf('=', 2);

    if (equals !== -1) {
      const name = word.slice(2, equals);
      const value = word.slice(equals + 1);
      give(name, booleanNames.has(name) ? value !== 'false' : value, word);
    } else if (word.startsWith('--no-') && word.length > 5) {
      give(word.slice(5), false, word, allBooleans);
    } else {
      const name = word.slice(2);
      const value = readValue(name, allBooleans || isBoolean(name), true);
      give(name, value, word, allBooleans);
    }
  }

  function parseShort(word) {
    const chars = Array.from(word.slice(1));

    for (const [position, char] of chars.entries()) {
      const next = chars[position + 1];

      if (next === undefined) {
        give(char, readValue(char, isBoolean(char), false), word);
        return;
      }

      const tail = chars.slice(position + 1).join('');
      const letter = LETTER.test(char);

      if (letter && next === '=') {
        give(char, tail.slice(1), word);
        return;
      }

      const punctuated =
        PUNCTUATION.test(next) &&
        (tail !== next || next === '-' || next === '=');

      if ((letter && ENDS_IN_NUMBER.test(tail)) || punctuated) {
        give(char, tail, word);
        return;
      }

      give(char, isString(char) ? '' : true, word);
    }
  }

  const wordsAreText = isString('_');

  for (; index < words.length; index++) {
    const word = words[index];

    if (word.length > 1 && word.startsWith('-')) {
      if (word.startsWith('--')) parseLong(word);
      else parseShort(word);
      continue;
    }

    if (unknown?.(word) !== false) {
      result._.push(wordsAreText ? word : toNumber(word));
    }
    if (stopEarly) {
      for (const later of words.slice(index + 1)) result._.push(later);
      break;
    }
  }

  // Fill in declared booleans and defaults for options that were not given.
  const hasDefault = (name) =>
    Object.hasOwn(defaults, name) && defaults[name] !== undefined;

  for (const name of [...booleanNames, ...Object.keys(defaults)]) {
    if (isIgnored(name)) continue;

    const names = namesOf(name).filter((n) => !isIgnored(n));
    if (names.some(isTaken)) continue;

    let value;
    if (isBoolean(name)) {
      const source = names.find((n) => booleanNames.has(n) && hasDefault(n));
      value = source === undefined ? false : defaults[source];
    } else if (hasDefault(name)) {
      value = defaults[name];
    } else {
      continue;
    }

    for (const alias of names) store(alias, value, true);
  }

  if (options['--']) {
    result['--'] = rest;
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```

Choices I made where the definition left room:

- **Aliases:** they chain, so `a → b` and `b → c` make one option with three names.
- **Punctuation:** `_` and non-English letters don't count as punctuation.
- **Dashes:** a word like `---x` can be taken as a value.
- **Dotted conflicts:** in `--a 1 --a.b 2`, the later nested form replaces the earlier plain value. Defaults never overwrite anything you typed.
- **Reserved name:** an option named `_` is ignored, so it can't disturb the list of ordinary words.

One result of following the rules strictly: under `boolean: true`, `--name foo` doesn't take `foo` even if `name` is declared as a `string`. It gives `name: ''` and puts `foo` in `_`.