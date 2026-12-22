```js
const NUMBER = /^(?:0x[\dA-Fa-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const ENDS_IN_NUMBER = /(?:\d\.?|0x[\dA-Fa-f]+)$/;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^\p{L}$/u;
const WORD_CHARACTER = /^[\p{L}\p{Nd}_]$/u;

const toList = (value) =>
  [].concat(value ?? []).filter((name) => typeof name === 'string' && name !== '');

const toValue = (text) => (NUMBER.test(text) ? Number(text) : text);

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

// Copies arrays and plain objects, so the result never shares them with `opts.default`.
function copy(value) {
  if (Array.isArray(value)) return value.map(copy);
  if (!isObject(value)) return value;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)]));
}

// The keys an option name leads to, or null if the name must be ignored.
function toPath(name) {
  let keys = name.split('.');
  // A name such as "." or "a..b" is taken literally rather than nested.
  if (keys.includes('')) keys = [name];

  const unsafe = keys.some(
    (key, i) => key === '__proto__' || (key === 'constructor' && keys[i + 1] === 'prototype'),
  );
  // `_` is always the array of ordinary words, so nothing can be nested in it.
  return unsafe || (keys.length > 1 && keys[0] === '_') ? null : keys;
}

// Maps each aliased name to the set of all names for the same option.
function groupAliases(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const group = new Set();
    for (const member of toList([name].concat(others))) {
      for (const linked of groups.get(member) ?? [member]) group.add(linked);
    }
    for (const member of group) groups.set(member, group);
  }
  return groups;
}

export default function parse(args, opts = {}) {
  const groups = groupAliases(opts.alias ?? {});
  const namesOf = (name) => [...(groups.get(name) ?? [name])];

  const allBooleans = opts.boolean === true;
  const listedBooleans = new Set(toList(opts.boolean));
  const listedStrings = toList(opts.string);
  const booleans = new Set([...listedBooleans].flatMap(namesOf));
  const strings = new Set(listedStrings.flatMap(namesOf));
  const known = new Set([...listedBooleans, ...listedStrings, ...groups.keys()]);

  const result = { _: [] };

  // The object that holds the last key of a path. With `replace`, a value that
  // is in the way is overwritten; without it, the path counts as taken.
  function parentOf(keys, replace) {
    let node = result;
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(node, key) || (replace && !isObject(node[key]))) node[key] = {};
      if (!isObject(node[key])) return null;
      node = node[key];
    }
    return node;
  }

  // Records an option found on the command line, under all of its names.
  function setOption(name, raw, arg, report = true) {
    if (report && opts.unknown && !known.has(name) && opts.unknown(arg) === false) return;

    const value = typeof raw === 'string' && !strings.has(name) ? toValue(raw) : raw;

    for (const alias of namesOf(name)) {
      const keys = toPath(alias);
      if (!keys) continue;

      const parent = parentOf(keys, true);
      const key = keys.at(-1);

      if (parent === result && key === '_') {
        result._.push(value);
      } else if (
        !Object.hasOwn(parent, key) ||
        booleans.has(alias) ||
        typeof parent[key] === 'boolean'
      ) {
        parent[key] = value;
      } else {
        parent[key] = [].concat(parent[key], value);
      }
    }
  }

  // Sets a default under every name of an option that has no value yet.
  function setDefault(name, value) {
    for (const alias of namesOf(name)) {
      const keys = toPath(alias);
      if (!keys) continue;

      const parent = parentOf(keys, false);
      const key = keys.at(-1);
      if (parent && !Object.hasOwn(parent, key)) parent[key] = copy(value);
    }
  }

  const blank = (name) => (strings.has(name) ? '' : true);

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const rest = separator === -1 ? [] : args.slice(separator + 1);
  let i = 0;

  // The value of an option that may use the following word.
  function takeValue(name, isBoolean, allowEmpty) {
    const next = words[i + 1];
    const usable =
      next !== undefined &&
      (isBoolean
        ? next === 'true' || next === 'false'
        : !OPTION_LIKE.test(next) && (allowEmpty || next !== ''));

    if (!usable) return blank(name);
    i += 1;
    return isBoolean ? next === 'true' : next;
  }

  // A single-dash group such as `-abc`, `-n5` or `-a=b`.
  function readGroup(arg) {
    const chars = Array.from(arg.slice(1));

    for (let j = 0; j < chars.length; j += 1) {
      const name = chars[j];
      const tail = chars.slice(j + 1).join('');

      if (tail === '') {
        setOption(name, takeValue(name, booleans.has(name), false), arg);
        return;
      }
      if (tail === '-') {
        setOption(name, tail, arg);
        return;
      }

      let attached;
      if (LETTER.test(name) && tail.startsWith('=')) {
        attached = tail.slice(1);
      } else if (
        (LETTER.test(name) && ENDS_IN_NUMBER.test(tail)) ||
        (j + 2 < chars.length && !WORD_CHARACTER.test(chars[j + 1]))
      ) {
        attached = tail;
      }

      if (attached !== undefined) {
        const isFlag = listedBooleans.has(name) && (attached === 'true' || attached === 'false');
        setOption(name, isFlag ? attached === 'true' : attached, arg);
        return;
      }

      setOption(name, blank(name), arg);
    }
  }

  for (; i < words.length; i += 1) {
    const arg = words[i];
    let match;

    if ((match = /^--([^=]+)=(.*)$/s.exec(arg))) {
      const [, name, text] = match;
      setOption(name, listedBooleans.has(name) ? text !== 'false' : text, arg);
    } else if ((match = /^--no-([^=]+)$/s.exec(arg))) {
      setOption(match[1], false, arg, !allBooleans);
    } else if ((match = /^--([^=]+)$/s.exec(arg))) {
      const name = match[1];
      const value = takeValue(name, allBooleans || booleans.has(name), true);
      setOption(name, value, arg, !allBooleans);
    } else if (/^-[^-]/.test(arg)) {
      readGroup(arg);
    } else {
      if (!opts.unknown || opts.unknown(arg) !== false) {
        result._.push(strings.has('_') ? arg : toValue(arg));
      }
      if (opts.stopEarly) {
        result._ = result._.concat(words.slice(i + 1));
        break;
      }
    }
  }

  const defaults = opts.default ?? {};
  const hasDefault = (name) => Object.hasOwn(defaults, name) && defaults[name] !== undefined;

  // Booleans go first, so a default under an unlisted alias cannot override them.
  for (const name of listedBooleans) {
    const source = namesOf(name).find((alias) => listedBooleans.has(alias) && hasDefault(alias));
    setDefault(name, source === undefined ? false : defaults[source]);
  }
  for (const name of Object.keys(defaults)) {
    if (hasDefault(name)) setDefault(name, defaults[name]);
  }

  if (opts['--']) result['--'] = rest;
  else result._ = result._.concat(rest);

  return result;
}
```

I haven't run or tested this, as I have no tools for executing code here.

Where the definition left things open, I chose this:

- **Alias chains:** `{a: 'b', b: 'c'}` makes all three names one option.
- **Attached booleans:** for an option listed in `boolean`, `-a=false` and `-a=true` become real booleans.
- **Dot conflicts:** in `--a 1 --a.b 2`, the later nested value replaces the earlier one. Defaults never replace a value you typed.
- **Odd names:** names with empty segments, such as `a..b` or `.`, are kept literally instead of nested.
- **Letters:** "letter" and "digit" include non-ASCII ones.
- **Malformed input:** `--=x` is treated as an ordinary word.