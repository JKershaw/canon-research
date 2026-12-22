This is a flag parser in the style of minimist. I haven't run it.

```js
const NUMBER = /^(?:0x[\da-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/i;
const INTEGER = /^(?:0x[\da-f]+|[-+]?\d+)$/i;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Normalise "a name or an array of names" to an array of strings. */
const list = (value) =>
  [].concat(value ?? [])
    .filter((name) => name != null && name !== '' && typeof name !== 'boolean')
    .map(String);

/** Convert numeric text to a number, unless doing so would corrupt it. */
function toNumber(text) {
  if (!NUMBER.test(text)) return text;
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  if (INTEGER.test(text) && !Number.isSafeInteger(number)) return text;
  return number;
}

/** "a.b.c" addresses a nested property; names like "a." are taken literally. */
function toPath(name) {
  const parts = name.split('.');
  return parts.includes('') ? [name] : parts;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args words, usually process.argv.slice(2)
 * @param {object} [opts]
 * @param {string|string[]} [opts.string] options whose values stay strings
 *   (include "_" to keep positional words as strings too)
 * @param {boolean|string|string[]} [opts.boolean] options that take no value;
 *   `true` means every undeclared --option written without "="
 * @param {Object<string, string|string[]>} [opts.alias] equivalent names
 * @param {Object<string, *>} [opts.default] values for options not given
 * @param {boolean} [opts.stopEarly] stop parsing at the first positional word
 * @param {boolean} [opts.--] put words after "--" in result['--'], not in _
 * @param {(arg: string) => *} [opts.unknown] called with each argument that is
 *   not declared in opts; return false to leave it out of the result
 * @returns {object}
 */
export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const options = opts ?? {};
  const defaults = Object.entries(options.default ?? {})
    .filter(([, value]) => value !== undefined);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBools = options.boolean === true;
  const keepTail = Boolean(options['--']);

  // Every name in an alias group maps to the same Set of names.
  const groups = new Map();
  const namesOf = (name) => groups.get(name) ?? [name];
  for (const [name, others] of Object.entries(options.alias ?? {})) {
    const group = new Set([name, ...list(others)].flatMap((n) => [...namesOf(n)]));
    for (const member of group) groups.set(member, group);
  }

  const expand = (names) => new Set(names.flatMap((n) => [...namesOf(n)]));
  const strings = expand(list(options.string));
  const bools = expand(list(options.boolean));
  const known = new Set([
    ...groups.keys(),
    ...strings,
    ...bools,
    ...expand(defaults.map(([name]) => name)),
  ]);
  const hasDigitOption = [...known].some((name) => /^\d$/.test(name));

  const positional = [];
  const result = { _: positional };

  // "-" is an ordinary word, and so is a negative number unless the program
  // declares options such as -1.
  const isOption = (word) =>
    /^-\S/.test(word) && (hasDigitOption || !NUMBER.test(word));

  function assign(name, value) {
    const path = toPath(name);
    if (path.includes('__proto__')) return;

    // "_" always remains the array of positional words.
    if (path[0] === '_') {
      if (path.length === 1 && typeof value !== 'boolean') positional.push(value);
      return;
    }

    const last = path.pop();
    let node = result;
    for (const key of path) {
      if (!hasOwn(node, key) || !isObject(node[key])) node[key] = {};
      node = node[key];
    }

    const current = hasOwn(node, last) ? node[last] : undefined;
    const replace =
      bools.has(name) ||
      value === false ||
      current === undefined ||
      typeof current === 'boolean' ||
      isObject(current);

    if (replace) node[last] = value;
    else if (Array.isArray(current)) current.push(value);
    else node[last] = [current, value];
  }

  /** True if a default can go here without disturbing what was given. */
  function isFree(name) {
    let node = result;
    for (const key of toPath(name)) {
      if (!isObject(node)) return false;
      if (!hasOwn(node, key)) return true;
      node = node[key];
    }
    return false;
  }

  function assignDefault(name, value) {
    for (const member of namesOf(name)) {
      if (isFree(member)) assign(member, value);
    }
  }

  const separator = words.indexOf('--');
  const end = separator === -1 ? words.length : separator;
  let tail = words.slice(end + 1);
  let i = 0;

  const convert = (name, text) => (strings.has(name) ? text : toNumber(text));

  /** Value written in the same word: --name=text, -n=text or -ntext. */
  function attachedValue(name, text, isLong) {
    if (bools.has(name)) return text !== 'false';
    if (isLong && allBools && !strings.has(name) && /^(?:true|false)$/.test(text)) {
      return text === 'true';
    }
    return convert(name, text);
  }

  /** Value of an option that ends its word; may consume the next word. */
  function followingValue(name, isLong) {
    const next = i + 1 < end ? words[i + 1] : undefined;

    if (bools.has(name) || (isLong && allBools && !strings.has(name))) {
      if (next !== 'true' && next !== 'false') return true;
      i += 1;
      return next === 'true';
    }
    if (next !== undefined && !isOption(next)) {
      i += 1;
      return convert(name, next);
    }
    return strings.has(name) ? '' : true;
  }

  for (; i < end; i += 1) {
    const word = words[i];
    const long = /^--([^=]+)(?:=([\s\S]*))?$/.exec(word);

    // Ask about each argument at most once, even for a cluster like -abc.
    let verdict;
    const accepts = () => {
      if (!unknown) return true;
      if (verdict === undefined) verdict = unknown(word) !== false;
      return verdict;
    };
    const store = (name, value, declared = known.has(name)) => {
      if (!declared && !accepts()) return;
      for (const member of namesOf(name)) assign(member, value);
    };

    if (long) {
      const [, name, text] = long;
      if (text !== undefined) {
        store(name, attachedValue(name, text, true));
      } else if (/^no-./.test(name) && !known.has(name)) {
        const target = name.slice(3);
        store(target, false, allBools || known.has(target));
      } else {
        store(name, followingValue(name, true), allBools || known.has(name));
      }
    } else if (isOption(word) && !word.startsWith('--')) {
      const letters = [...word.slice(1)];
      for (let j = 0; j < letters.length; j += 1) {
        const name = letters[j];
        const rest = letters.slice(j + 1).join('');

        if (rest === '') {
          store(name, followingValue(name, false));
        } else if (rest[0] === '=') {
          store(name, attachedValue(name, rest.slice(1), false));
          break;
        } else if (bools.has(name)) {
          store(name, true);
        } else if (
          strings.has(name) ||
          (!/^\p{L}/u.test(rest) && !known.has(letters[j + 1]))
        ) {
          store(name, attachedValue(name, rest, false));
          break;
        } else {
          store(name, true);
        }
      }
    } else {
      if (accepts()) positional.push(convert('_', word));
      if (options.stopEarly) {
        // The rest probably belongs to a subcommand, so pass it on untouched,
        // including "--" unless the caller asked for that part separately.
        const stop = keepTail ? end : words.length;
        for (const other of words.slice(i + 1, stop)) positional.push(other);
        if (!keepTail) tail = [];
        break;
      }
    }
  }

  for (const [name, value] of defaults) assignDefault(name, value);
  for (const name of bools) assignDefault(name, false);

  if (keepTail) result['--'] = tail;
  else for (const word of tail) positional.push(word);

  return result;
}
```

These are the choices I made where the definition was open:

- **Forms accepted:** It takes `--name value`, `--name=value`, `--no-name`, `-n value`, `-n5`, `-n=value` and clusters like `-abc`. Dotted names such as `--db.host x` create nested objects.
- **Numbers:** Numeric text becomes a number unless the option is declared `string`. Integers too large to represent exactly stay as strings, so long IDs aren't corrupted. Add `_` to `string` to keep positional words as text.
- **Negative numbers:** `--offset -5` and a bare `-5` are treated as values, unless you declare a digit option such as `-5`.
- **Short string options:** A declared string option takes the rest of its word, so `-ofile` gives `o: 'file'`.
- **Repeats:** Repeated options collect into an array. For booleans the last one wins, and `--no-name` clears earlier values.
- **Missing values:** A string option with no value gives `''`, and an undeclared option gives `true`. Declared booleans default to `false`.
- **Aliases:** All names in a group share their type, default and value.
- **`unknown`:** It is called at most once per undeclared argument, including positional words. Returning `false` drops the argument, along with any value it took. An option listed only in `default` counts as declared.
- **After `--` or an early stop:** Remaining words are passed through exactly as typed and are not sent to `unknown`.
- **Safety:** Any name containing `__proto__` is ignored, so input can't alter object prototypes.