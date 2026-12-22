This module follows your rules. I haven't run it, because I have no way to execute code here.

```js
const NUMBER = /^(?:0x[\da-fA-F]+|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)$/;
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{N}]/u;
const BLOCKED = new Set(['__proto__', 'constructor']);

const nameList = (value) => [value ?? []].flat().filter((name) => typeof name === 'string' && name);

/** Where a name lives in the result, or null if it must never be written. */
function pathOf(name) {
  const parts = name.split('.');
  if (parts.some((part) => BLOCKED.has(part))) return null;
  // A name such as "." or "a..b" is kept whole, not nested under empty keys.
  const path = parts.includes('') ? [name] : parts;
  // "_" is reserved for the words that belong to no option.
  return path[0] === '_' ? null : path;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const strings = new Set(nameList(options.string));
  const booleans = new Set(nameList(options.boolean));
  const allBoolean = options.boolean === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  // Every name maps to the list of all names for the same option.
  // The list itself serves as the option's identity.
  const groups = new Map();
  for (const [name, aliases] of Object.entries(options.alias ?? {})) {
    const names = [name, ...nameList(aliases)];
    const group = [...new Set(names.flatMap((n) => groups.get(n) ?? [n]))];
    for (const n of group) groups.set(n, group);
  }
  const declared = new Set([...strings, ...booleans, ...groups.keys()]);

  const groupOf = (name) => {
    if (!groups.has(name)) groups.set(name, [name]);
    return groups.get(name);
  };
  const isString = (name) => groupOf(name).some((n) => strings.has(n));
  const isBoolean = (name) => groupOf(name).some((n) => booleans.has(n));

  const convert = (name, text) =>
    !isString(name) && NUMBER.test(text) ? Number(text) : text;

  const rejected = (word) => unknown !== null && unknown(word) === false;

  const given = new Map(); // group -> value
  const positional = [];

  function set(name, value, word, skipUnknown = false) {
    if (!skipUnknown && !declared.has(name) && rejected(word)) return;
    if (pathOf(name) === null) return;

    const group = groupOf(name);
    const previous = given.get(group);

    if (previous === undefined || typeof previous === 'boolean' || isBoolean(name)) {
      given.set(group, value);
    } else if (Array.isArray(previous)) {
      previous.push(value);
    } else {
      given.set(group, [previous, value]);
    }
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);
  let index = 0;

  /** The value of an option with nothing attached, consuming the next word if it fits. */
  function takeValue(name, asBoolean, acceptsEmpty) {
    const next = words[index + 1];
    const fits = next !== undefined && (asBoolean
      ? next === 'true' || next === 'false'
      : !OPTION_LIKE.test(next) && (acceptsEmpty || next !== ''));

    if (!fits) return isString(name) ? '' : true;

    index += 1;
    return asBoolean ? next === 'true' : convert(name, next);
  }

  function parseLong(word) {
    const body = word.slice(2);
    const equals = body.indexOf('=');

    if (equals > 0) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      // Only a directly declared boolean is treated as one here, not its aliases.
      set(name, booleans.has(name) ? text !== 'false' : convert(name, text), word);
    } else if (body.startsWith('no-') && body.length > 3) {
      set(body.slice(3), false, word, allBoolean);
    } else {
      const value = takeValue(body, allBoolean || isBoolean(body), true);
      set(body, value, word, allBoolean);
    }
  }

  function parseShort(word) {
    const chars = Array.from(word.slice(1));

    for (let i = 0; i < chars.length; i += 1) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');
      const letter = LETTER.test(name);
      let attached;

      if (letter && rest.startsWith('=')) {
        attached = rest.slice(1);
      } else if (letter && (ENDS_IN_NUMBER.test(rest) || NUMBER.test(rest))) {
        attached = rest;
      } else if (
        STARTS_WITH_PUNCTUATION.test(rest)
        // A final punctuation mark is its own option, unless it is "-" or "=".
        && (chars.length - i > 2 || rest === '-' || rest === '=')
      ) {
        attached = rest;
      }

      if (attached !== undefined) {
        set(name, convert(name, attached), word);
        return;
      }

      if (rest) {
        set(name, isString(name) ? '' : true, word);
      } else {
        set(name, takeValue(name, isBoolean(name), false), word);
      }
    }
  }

  for (; index < words.length; index += 1) {
    const word = words[index];

    if (word.startsWith('--')) {
      parseLong(word);
    } else if (word.length > 1 && word.startsWith('-')) {
      parseShort(word);
    } else {
      if (!rejected(word)) {
        positional.push(strings.has('_') ? word : convert('_', word));
      }
      if (options.stopEarly) {
        for (const later of words.slice(index + 1)) positional.push(later);
        break;
      }
    }
  }

  const result = { _: positional };
  const branches = new WeakSet(); // objects created here for dotted names

  // With `keep`, anything already in the result is left as it is.
  function write(name, value, keep = false) {
    const path = pathOf(name);
    if (path === null) return;

    const leaf = path.pop();
    let node = result;

    for (const key of path) {
      if (!Object.hasOwn(node, key) || !branches.has(node[key])) {
        if (keep && Object.hasOwn(node, key)) return;
        const branch = {};
        branches.add(branch);
        node[key] = branch;
      }
      node = node[key];
    }

    if (!keep || !Object.hasOwn(node, leaf)) node[leaf] = value;
  }

  for (const [group, value] of given) {
    for (const name of group) write(name, value);
  }

  for (const [name, value] of Object.entries(options.default ?? {})) {
    const group = groupOf(name);
    if (given.has(group)) continue;
    // A boolean's default counts only under its declared name.
    if (isBoolean(name) && !booleans.has(name)) continue;
    for (const n of group) write(n, value, true);
  }

  for (const declaredName of booleans) {
    const group = groupOf(declaredName);
    if (given.has(group)) continue;
    for (const name of group) write(name, false, true);
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) positional.push(word);
  }

  return result;
}
```

These are the choices I made where your rules left room:

- **`_` as an option name:** options such as `--_` are ignored, so their values can't end up among the ordinary words.
- **Punctuation:** in single-dash words, anything that isn't a letter or digit counts, including `_` and space.
- **Next word starting with dashes:** "another character" means a non-dash, so a word like `---x` can be taken as a value.
- **Ignored names:** `unknown` is still called for an undeclared `__proto__` or `constructor` option, although nothing is stored.
- **Dotted names:** names with empty parts, such as `a..b`, stay as single keys. If `--a 1` is followed by `--a.b 2`, the nested object replaces the `1`.
- **Aliases:** they chain, so `a→b` and `b→c` make one option. If any of them is a declared boolean, repeats keep only the last value.