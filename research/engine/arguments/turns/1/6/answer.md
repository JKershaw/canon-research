This is written from the definition and hasn't been run.

```js
const NUMBER = /^(?:0x[0-9a-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/i;
const INTEGER = /^(?:0x[0-9a-f]+|[-+]?\d+)$/i;

/** Convert numeric text to a number, unless that would change its value. */
function toNumber(text) {
  if (!NUMBER.test(text)) return text;
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  if (INTEGER.test(text) && !Number.isSafeInteger(number)) return text;
  return number;
}

/** Normalise "one name or an array of names" to an array of names. */
function toNames(value) {
  return [value ?? []].flat().filter((name) => typeof name !== 'boolean').map(String);
}

/** 'a.b' addresses a nested key; names with empty segments are literal. */
function toPath(name) {
  const parts = name.split('.');
  return parts.includes('') ? [name] : parts;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args usually process.argv.slice(2)
 * @param {object} [opts]
 * @param {string|string[]} [opts.string] options whose values stay strings;
 *   include '_' to keep positional words as strings too
 * @param {boolean|string|string[]} [opts.boolean] options that take no value;
 *   true applies this to every `--name` written without `=`
 * @param {Object<string, string|string[]>} [opts.alias]
 * @param {Object<string, *>} [opts.default]
 * @param {boolean} [opts.stopEarly] stop at the first positional word
 * @param {boolean} [opts.--] put the words after `--` in result['--']
 * @param {(arg: string) => *} [opts.unknown] called with each undeclared
 *   argument; returning false leaves that argument out of the result
 * @returns {object}
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = Object.entries(options.default ?? {});
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  // Every name in an alias group maps to the same set of names.
  const groups = new Map();
  for (const [name, others] of Object.entries(options.alias ?? {})) {
    const names = [name, ...toNames(others)];
    const group = new Set(names.flatMap((n) => [...(groups.get(n) ?? [n])]));
    for (const member of group) groups.set(member, group);
  }
  const namesOf = (name) => [...(groups.get(name) ?? [name])];

  // If an option is declared as both, string wins.
  const strings = new Set(toNames(options.string).flatMap(namesOf));
  const booleans = new Set(
    toNames(options.boolean).flatMap(namesOf).filter((name) => !strings.has(name)),
  );
  const declared = new Set([
    ...strings,
    ...booleans,
    ...groups.keys(),
    ...defaults.flatMap(([name]) => namesOf(name)),
  ]);

  const positionals = [];
  const result = { _: positionals };
  // Objects created here for dotted names. Only these are ever descended into,
  // so prototypes and objects supplied as defaults are never modified.
  const branches = new Set([result]);

  function assign(path, value, replace) {
    if (path[0] === '_' || path.includes('__proto__')) return;

    let node = result;
    for (const key of path.slice(0, -1)) {
      if (!Object.hasOwn(node, key) || !branches.has(node[key])) {
        node[key] = {};
        branches.add(node[key]);
      }
      node = node[key];
    }

    const last = path[path.length - 1];
    const current = Object.hasOwn(node, last) ? node[last] : undefined;
    if (
      replace ||
      current === undefined ||
      typeof current === 'boolean' ||
      branches.has(current)
    ) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[last] = [current, value];
    }
  }

  /** Is there already a value at this path, or one that blocks it? */
  function isTaken(path) {
    let node = result;
    for (const key of path) {
      if (!Object.hasOwn(node, key)) return false;
      node = node[key];
      if (!branches.has(node)) return true;
    }
    return true;
  }

  function fillIn(name, value) {
    for (const path of namesOf(name).map(toPath)) {
      if (!isTaken(path)) assign(path, value, true);
    }
  }

  function convert(name, text) {
    if (strings.has(name)) return text;
    if (booleans.has(name)) return text !== 'false';
    if (text === 'true') return true;
    if (text === 'false') return false;
    return toNumber(text);
  }

  // '-' and '---' are ordinary words. So are negative numbers, unless the
  // digit has been declared as an option.
  function isOption(word) {
    if (!/^--?[^-]/.test(word)) return false;
    return !NUMBER.test(word) || declared.has(word[1]);
  }

  const all = Array.from(args, String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const rest = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    // Ask about each argument at most once, even for a group such as -xyz.
    let verdict;
    const accepts = () => {
      verdict ??= unknown === null || unknown(word) !== false;
      return verdict;
    };

    if (!isOption(word)) {
      if (accepts()) positionals.push(strings.has('_') ? word : toNumber(word));
      if (options.stopEarly) {
        positionals.push(...words.slice(i + 1));
        break;
      }
      continue;
    }

    const isLong = word.startsWith('--');
    const equals = isLong ? word.indexOf('=', 3) : -1;
    const coveredByAll = allBooleans && isLong && equals === -1;

    const set = (name, value, replace = false) => {
      if (!declared.has(name) && !coveredByAll && !accepts()) return;
      for (const each of namesOf(name)) {
        assign(toPath(each), value, replace || booleans.has(name));
      }
    };

    // The value for an option with nothing attached: the next word if it fits.
    const takeValue = (name) => {
      const next = words[i + 1];
      const isFlag = booleans.has(name) || (coveredByAll && !strings.has(name));
      const fits = isFlag
        ? next === 'true' || next === 'false'
        : next !== undefined && !isOption(next);
      if (!fits) return strings.has(name) ? '' : true;
      i += 1;
      return convert(name, next);
    };

    if (isLong) {
      const body = word.slice(2);
      if (equals !== -1) {
        const name = word.slice(2, equals);
        set(name, convert(name, word.slice(equals + 1)));
      } else if (/^no-[^]/.test(body) && !declared.has(body)) {
        set(body.slice(3), false, true);
      } else {
        set(body, takeValue(body));
      }
      continue;
    }

    // Short options: -a, -abc, -n5, -n=5, -ofile, -I/usr/include
    const body = word.slice(1);
    for (let j = 0; j < body.length; j++) {
      const name = body[j];
      const attached = body.slice(j + 1);

      if (attached === '') {
        set(name, takeValue(name));
        break;
      }
      if (attached[0] === '=') {
        set(name, convert(name, attached.slice(1)));
        break;
      }

      const startsValue =
        /^\W/.test(attached) ||
        (/[a-z]/i.test(name) && /^\d/.test(attached) && !declared.has(attached[0]));
      if (strings.has(name) || (!booleans.has(name) && startsValue)) {
        set(name, convert(name, attached));
        break;
      }
      set(name, true);
    }
  }

  for (const [name, value] of defaults) {
    if (value !== undefined) fillIn(name, value);
  }
  for (const name of booleans) fillIn(name, false);

  if (options['--']) result['--'] = rest;
  else positionals.push(...rest);

  return result;
}
```

These are the choices I made where the definition was open:

- **Values:** `--name value`, `--name=value`, `-n value`, `-n5` and `-n=5` all work. An option with no value is `true`, or `''` if it is declared as a string.
- **Conversion:** Numeric text becomes a number, and `true`/`false` given to an option become booleans, unless the option is declared as a string. Integers too large to represent exactly stay as strings. Add `'_'` to `string` to keep positional words as text.
- **Negative numbers:** `-5` is treated as a value, not an option, unless you declare an option whose name is that first digit.
- **Short groups:** `-abc` sets three flags. A declared string option takes the rest of the word, so `-ofile` gives `o: 'file'`.
- **Booleans:** They default to `false`, and they only consume a following word if it is `true` or `false`. `--no-name` sets `name` to `false`.
- **Repeats:** Repeated values collect into an array, but for flags the last one wins.
- **Aliases:** Every name in an alias group gets the value, the type and the default.
- **Dotted names:** `--db.host x` gives `{ db: { host: 'x' } }`. Any name containing `__proto__` is ignored, to prevent prototype pollution.
- **`--`:** Everything after the first `--` is left unconverted. It goes into `_`, or into `result['--']` if that option is on.
- **`unknown`:** It is called at most once per argument, for undeclared options and for positional words before `--`. Returning `false` drops the argument, along with any value it took. Words left over after `stopEarly` are not checked.

It needs Node.js 16.9 or later, because it uses `Object.hasOwn`.