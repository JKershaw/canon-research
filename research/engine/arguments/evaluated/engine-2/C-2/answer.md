```javascript
/**
 * Parse command-line words into a plain object.
 *
 * Design choices where the spec leaves room:
 * - Option names are checked with own-property lookups, so inherited names
 *   such as `toString` never leak in as existing values.
 * - A name that is a built-in on every object (`__proto__`, `constructor`,
 *   `toString`, ...) throws when it is the whole option name. In a longer
 *   dotted name, `__proto__` and `constructor` set nothing and the parts before
 *   them are still created.
 * - Setting `a.b` when `a` holds a non-object throws a TypeError.
 * - `unknown` receives the word exactly as typed, before number conversion.
 * - Adding a positional word when `_` does not hold an array throws a TypeError.
 * - A single-item array starting value for a boolean option is unwrapped when
 *   that item looks like a number, which matches the spec's `[5] -> 5` example.
 *
 * @param {string[]} args
 * @param {{
 *   string?: string | string[],
 *   boolean?: boolean | string | string[],
 *   alias?: Record<string, string | string[]>,
 *   default?: Record<string, unknown>,
 *   stopEarly?: boolean,
 *   '--'?: boolean,
 *   unknown?: (arg: string) => unknown,
 * }} [opts]
 * @returns {Record<string, any>}
 */
export default function parse(args, opts) {
  opts = opts ?? {};
  args = Array.from(args ?? []);

  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const toList = (value) => [].concat(value ?? []).filter(Boolean);

  const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(e[-+]?\d+)?$/;
  const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
  const DASH_OPTION_RE = /^--?[^-]/;
  const looksNumeric = (text) => NUMBER_RE.test(text) || HEX_RE.test(text);

  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const allBools = opts.boolean === true;
  const bools = new Set(allBools ? [] : toList(opts.boolean));
  const defaults = opts.default ?? {};
  const stopEarly = Boolean(opts.stopEarly);
  const keepDashDash = Boolean(opts['--']);

  // Alias groups. Each entry maps a name to the other names it sets. A name
  // mentioned in several entries takes the entry mentioned last.
  const aliasMap = new Map();
  const aliasSpec = opts.alias ?? {};
  for (const key of Object.keys(aliasSpec)) {
    const list = [].concat(aliasSpec[key]);
    aliasMap.set(key, list.slice());
    for (const name of list) {
      if (name !== key) {
        aliasMap.set(name, [key, ...list.filter((other) => other !== name)]);
      }
    }
  }
  const aliasesOf = (key) => aliasMap.get(key) ?? [];

  const strings = new Set();
  for (const key of toList(opts.string)) {
    strings.add(key);
    for (const name of aliasesOf(key)) strings.add(name);
  }

  const hasBoolAlias = (key) => aliasesOf(key).some((name) => bools.has(name));

  const argDefined = (key, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    strings.has(key) ||
    bools.has(key) ||
    aliasMap.has(key);

  const coerce = (key, value) => {
    if (strings.has(key)) return value;
    if (typeof value === 'string') return looksNumeric(value) ? Number(value) : value;
    if (Array.isArray(value) && value.length === 1) {
      const [item] = value;
      if (typeof item === 'number' && Number.isFinite(item)) return item;
      if (typeof item === 'string' && looksNumeric(item)) return Number(item);
    }
    return value;
  };

  const isBlockedPart = (part) => part === '__proto__' || part === 'constructor';

  const argv = { _: [] };

  const pushPositional = (value) => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('Cannot add a positional argument: "_" does not hold an array');
    }
    argv._.push(value);
  };

  const setKey = (keys, value) => {
    if (keys.length === 1 && keys[0] in Object.prototype) {
      throw new Error(`Option name "${keys[0]}" is reserved`);
    }
    let target = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const part = keys[i];
      if (isBlockedPart(part)) return;
      let child = hasOwn(target, part) ? target[part] : undefined;
      if (child === undefined) {
        child = {};
        target[part] = child;
      }
      if (child === null || typeof child !== 'object') {
        throw new TypeError(
          `Cannot set "${keys.join('.')}": "${keys.slice(0, i + 1).join('.')}" holds a non-object value`,
        );
      }
      target = child;
    }
    const last = keys[keys.length - 1];
    if (isBlockedPart(last)) return;
    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || bools.has(last) || typeof current === 'boolean') {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  };

  const hasKey = (keys) => {
    let target = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      if (!hasOwn(target, keys[i])) return false;
      target = target[keys[i]];
      if (target === null || typeof target !== 'object') return false;
    }
    return hasOwn(target, keys[keys.length - 1]);
  };

  const setArg = (key, value, arg) => {
    if (arg !== undefined && unknownFn && !argDefined(key, arg) && unknownFn(arg) === false) {
      return;
    }
    const finalValue = coerce(key, value);
    setKey(key.split('.'), finalValue);
    for (const name of aliasesOf(key)) setKey(name.split('.'), finalValue);
  };

  // Starting values for boolean options.
  for (const key of bools) {
    const fallback = hasOwn(defaults, key) ? defaults[key] : undefined;
    setArg(key, fallback === undefined ? false : fallback);
  }

  // Split at the first "--". Words after it are never parsed.
  let words = args;
  let afterDashDash = [];
  const dashDashAt = args.indexOf('--');
  if (dashDashAt !== -1) {
    afterDashDash = args.slice(dashDashAt + 1);
    words = args.slice(0, dashDashAt);
  }

  // Long option "--name": the next word may be its value.
  const readLong = (key, arg, index) => {
    const next = words[index + 1];
    if (
      next !== undefined &&
      !DASH_OPTION_RE.test(next) &&
      !bools.has(key) &&
      !allBools &&
      !hasBoolAlias(key)
    ) {
      setArg(key, next, arg);
      return index + 1;
    }
    if (next === 'true' || next === 'false') {
      setArg(key, next === 'true', arg);
      return index + 1;
    }
    setArg(key, strings.has(key) ? '' : true, arg);
    return index;
  };

  // Single-dash group such as "-abc" or "-n5".
  const readGroup = (arg, index) => {
    const group = arg.slice(1);
    const lastPos = group.length - 1;

    for (let k = 0; k < lastPos; k++) {
      const ch = group[k];
      const rest = group.slice(k + 1);
      const isLetter = /^[A-Za-z]$/.test(ch);

      if (rest === '-') {
        setArg(ch, rest, arg);
        return index;
      }
      if (isLetter && rest.startsWith('=')) {
        setArg(ch, rest.slice(1), arg);
        return index;
      }
      if (isLetter && /\d\.?$/.test(rest)) {
        setArg(ch, rest, arg);
        return index;
      }
      if (rest.length > 1 && /\W/.test(rest[0])) {
        setArg(ch, rest, arg);
        return index;
      }
      setArg(ch, strings.has(ch) ? '' : true, arg);
    }

    // Only the last letter can take the next word.
    const key = group[lastPos];
    if (key === '-') return index;

    const next = words[index + 1];
    if (next && !DASH_OPTION_RE.test(next) && !bools.has(key) && !hasBoolAlias(key)) {
      setArg(key, next, arg);
      return index + 1;
    }
    if (next === 'true' || next === 'false') {
      setArg(key, next === 'true', arg);
      return index + 1;
    }
    setArg(key, strings.has(key) ? '' : true, arg);
    return index;
  };

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--=')) {
      // Named by everything after "--", including the leading "=".
      const name = arg.slice(2);
      if (name.indexOf('=', 1) !== -1) {
        throw new Error(`Malformed option "${arg}": "=" may appear only once`);
      }
      i = readLong(name, arg, i);
    } else if (arg.startsWith('--') && arg.indexOf('=', 2) !== -1) {
      const eq = arg.indexOf('=', 2);
      const key = arg.slice(2, eq);
      let value = arg.slice(eq + 1);
      if (bools.has(key)) value = value !== 'false';
      setArg(key, value, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--') && arg.length > 2) {
      i = readLong(arg.slice(2), arg, i);
    } else if (arg.startsWith('-') && arg.length > 1 && arg[1] !== '-') {
      i = readGroup(arg, i);
    } else {
      // Ordinary word.
      if (!unknownFn || unknownFn(arg) !== false) {
        pushPositional(strings.has('_') || !looksNumeric(arg) ? arg : Number(arg));
      }
      if (stopEarly) {
        for (const word of words.slice(i + 1)) pushPositional(word);
        break;
      }
    }
  }

  // Defaults fill in only where the result has nothing under the name.
  for (const key of Object.keys(defaults)) {
    const parts = key.split('.');
    if (!hasKey(parts)) {
      setKey(parts, defaults[key]);
      for (const name of aliasesOf(key)) setKey(name.split('.'), defaults[key]);
    }
  }

  if (keepDashDash) {
    argv['--'] = afterDashDash.slice();
  } else {
    for (const word of afterDashDash) pushPositional(word);
  }

  return argv;
}
```