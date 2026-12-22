This parses in the style of common Node argument parsers such as minimist. I haven't run it.

```js
// Decimal (optionally signed, fractional, exponential) or unsigned hex.
const NUMERIC = /^(?:0x[0-9a-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/i;

const toList = (value) =>
  [].concat(value ?? []).filter((x) => typeof x === 'string' && x !== '');

/** Convert numeric text to a number, unless doing so would corrupt it. */
function toNumber(text) {
  if (!NUMERIC.test(text)) return text;
  const number = Number(text);
  if (!Number.isFinite(number)) return text;
  if (/^(?:[-+]?\d+|0x.+)$/i.test(text) && !Number.isSafeInteger(number)) return text;
  return number;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Map every aliased name to the set of all names it is interchangeable with. */
function buildGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const member of [name, ...toList(others)]) {
      for (const x of groups.get(member) ?? [member]) merged.add(x);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args  usually process.argv.slice(2)
 * @param {object} [opts]
 * @param {string|string[]} [opts.string]  options whose values stay strings;
 *   include '_' to keep positional words as strings too
 * @param {boolean|string|string[]} [opts.boolean]  options that take no value;
 *   `true` means every `--option` without an `=`
 * @param {Object<string, string|string[]>} [opts.alias]
 * @param {Object<string, *>} [opts.default]
 * @param {boolean} [opts.stopEarly]  leave everything after the first
 *   positional word unparsed in `_`
 * @param {boolean} [opts.--]  put words after `--` in result['--'], not in `_`
 * @param {(arg: string) => *} [opts.unknown]  called with each argument not
 *   described by opts; return false to leave it out of the result
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildGroups(options.alias);
  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const expand = (names) => new Set(names.flatMap(namesOf));

  const strings = expand(toList(options.string));
  const booleans = expand(toList(options.boolean));
  const declared = new Set([
    ...strings,
    ...booleans,
    ...groups.keys(),
    ...expand(Object.keys(defaults)),
  ]);
  const hasDigitOption = [...declared].some((name) => /^\d$/.test(name));

  const isString = (name) => strings.has(name);
  const isBoolean = (name) => booleans.has(name) && !strings.has(name);

  const argv = { _: [] };

  // Nested objects created here. Others came from the caller's defaults and
  // must be copied before being written to.
  const owned = new WeakSet();

  function has(name) {
    let node = argv;
    for (const key of name.split('.')) {
      if (node === null || typeof node !== 'object' || !Object.hasOwn(node, key)) {
        return false;
      }
      node = node[key];
    }
    return true;
  }

  /**
   * Write a value at a dotted path. Only own properties are ever followed, so
   * input cannot reach a prototype.
   *   replace:  overwrite instead of collecting repeats into an array
   *   fallback: never displace something that is already there
   */
  function store(name, value, { replace = false, fallback = false } = {}) {
    const path = name.split('.');
    if (path.includes('__proto__')) return;

    // `_` always stays an array: it can be added to, but not replaced.
    if (path[0] === '_') {
      if (path.length === 1 && typeof value !== 'boolean') argv._.push(value);
      return;
    }

    const last = path.pop();
    let node = argv;
    for (const key of path) {
      const child = Object.hasOwn(node, key) ? node[key] : undefined;
      if (!isPlainObject(child)) {
        if (fallback && child !== undefined) return;
        node[key] = {};
        owned.add(node[key]);
      } else if (!owned.has(child)) {
        node[key] = { ...child };
        owned.add(node[key]);
      }
      node = node[key];
    }

    const current = Object.hasOwn(node, last) ? node[last] : undefined;
    if (replace || current === undefined || typeof current === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[last] = [current, value];
    }
  }

  // The unknown callback runs at most once per argument, even for `-abc`.
  let verdict;
  function accepts(arg) {
    if (!unknown) return true;
    verdict ??= { ok: unknown(arg) !== false };
    return verdict.ok;
  }

  function assign(name, value, arg, replace = isBoolean(name)) {
    const known =
      declared.has(name) ||
      (allBooleans && arg.startsWith('--') && !arg.includes('=', 3));
    if (!known && !accepts(arg)) return;

    const converted =
      typeof value === 'string' && !isString(name) ? toNumber(value) : value;
    for (const each of namesOf(name)) store(each, converted, { replace });
  }

  /** Interpret the text after an `=`. */
  function inlineValue(name, text) {
    if (isBoolean(name)) return text !== 'false';
    if (allBooleans && !isString(name) && /^(?:true|false)$/.test(text)) {
      return text === 'true';
    }
    return text;
  }

  const isNegativeNumber = (word) =>
    word.startsWith('-') && NUMERIC.test(word) && !hasDigitOption;

  const isOption = (word) =>
    word.startsWith('-') && word !== '-' && !isNegativeNumber(word);

  /** Set an option that may use the next word. Returns true if it did. */
  function assignFromNext(name, next, arg, flagOnly) {
    if (flagOnly) {
      const explicit = next === 'true' || next === 'false';
      assign(name, explicit ? next === 'true' : true, arg);
      return explicit;
    }
    if (next !== undefined && !isOption(next)) {
      assign(name, next, arg);
      return true;
    }
    assign(name, isString(name) ? '' : true, arg);
    return false;
  }

  function parseLong(arg, next) {
    const equals = arg.indexOf('=', 3);
    if (equals !== -1) {
      const name = arg.slice(2, equals);
      assign(name, inlineValue(name, arg.slice(equals + 1)), arg);
      return false;
    }

    const name = arg.slice(2);
    if (/^no-[^]/.test(name) && !declared.has(name)) {
      assign(name.slice(3), false, arg, true);
      return false;
    }
    const flagOnly = isBoolean(name) || (allBooleans && !isString(name));
    return assignFromNext(name, next, arg, flagOnly);
  }

  function parseShort(arg, next) {
    const letters = [...arg.slice(1)];
    for (let i = 0; i < letters.length; i++) {
      const name = letters[i];
      const rest = letters.slice(i + 1).join('');

      if (rest === '') {
        if (name === '-') return false;
        return assignFromNext(name, next, arg, isBoolean(name));
      }
      if (rest[0] === '=') {
        assign(name, inlineValue(name, rest.slice(1)), arg);
        return false;
      }
      // -ofile (declared string), -n5, -I/usr/include, -f-
      const attached =
        isString(name) || (/^[^\p{L}_]/u.test(rest) && !declared.has(rest[0]));
      if (attached && !isBoolean(name)) {
        assign(name, rest, arg);
        return false;
      }
      assign(name, true, arg);
    }
    return false;
  }

  const all = Array.from(args ?? [], String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const literal = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    verdict = undefined;

    if (isOption(arg)) {
      const parseOption = arg.startsWith('--') ? parseLong : parseShort;
      if (parseOption(arg, words[i + 1])) i++;
      continue;
    }

    if (accepts(arg)) argv._.push(isString('_') ? arg : toNumber(arg));
    if (options.stopEarly) {
      argv._.push(...words.slice(i + 1));
      break;
    }
  }

  // Defaults go last so that they never mix with values that were given.
  function fallBack(name, value) {
    const names = namesOf(name);
    if (value === undefined || names.some(has)) return;
    for (const each of names) store(each, value, { replace: true, fallback: true });
  }
  for (const [name, value] of Object.entries(defaults)) fallBack(name, value);
  for (const name of booleans) {
    if (isBoolean(name)) fallBack(name, false);
  }

  if (options['--']) argv['--'] = literal;
  else argv._.push(...literal);

  return argv;
}
```

These are the choices I made where the definition was open:

**Option forms**
- **Supported syntax:** it accepts `--name value`, `--name=value`, `--no-name`, `-n value`, `-n=value`, `-n5` and grouped flags like `-abc`. Dotted names nest, so `--db.port 1` gives `{ db: { port: 1 } }`.
- **Attached short values:** `-ofile` means `o: 'file'` only if `o` is declared as a string. Otherwise it is a group of flags.
- **Missing values:** an option with no value becomes `true`, or `''` if it is a declared string.

**Values**
- **Numbers:** numeric text becomes a number unless the option is a declared `string`. Integers too large to be exact stay as text. Add `'_'` to `string` to keep positional words as text.
- **Negative numbers:** `-5` is treated as a number, not a flag, unless you declare an option named with a digit.
- **Repeats:** repeated options collect into an array. For booleans, the last one wins.

**Settings**
- **Booleans:** declared booleans default to `false`. They only use the next word if it is `true` or `false`.
- **Aliases:** all names in an alias group share their type, value and default, including chained aliases.
- **`unknown`:** it is called once per undeclared argument, including positional words. Returning `false` drops that argument, along with any value it took.
- **Unparsed words:** words after `--`, or after the first positional word with `stopEarly`, are kept exactly as typed.

**Safety**
- **Prototype pollution:** names containing `__proto__` are ignored, and command-line input can't modify built-in prototypes.
- **Your inputs:** `args` and `opts` are never modified.