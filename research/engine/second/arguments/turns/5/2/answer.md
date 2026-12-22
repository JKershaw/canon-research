```javascript
/**
 * Turns the words typed after a command into an options object.
 *
 * @param {string[]} args  The words to parse.
 * @param {object} [opts]  Optional settings: string, boolean, alias, default,
 *                         stopEarly, '--', unknown.
 * @returns {object} The parsed options, with unmatched words in `_`.
 */

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const DASH_OPTION_RE = /^(-|--)[^-]/;
const TRUE_FALSE_RE = /^(true|false)$/;
const SHORT_GROUP_RE = /^-[^-]/;
const LETTER_RE = /^[A-Za-z]$/;
const DIGIT_TAIL_RE = /\d\.?$/;
const SPECIAL_START_RE = /^[^A-Za-z0-9_]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isBuiltin = (name) => name in Object.prototype;

const nameList = (value) =>
  [].concat(value ?? []).filter((item) => typeof item === 'string');

const looksNumeric = (value) =>
  typeof value === 'number' ||
  (typeof value === 'string' && (NUMBER_RE.test(value) || HEX_RE.test(value)));

export default function parse(args, opts) {
  const options = opts ?? {};
  const input = (args ?? []).map(String);

  const allBools = options.boolean === true;
  const bools = new Set(nameList(options.boolean));
  const stringNames = nameList(options.string);
  const strings = new Set(stringNames);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = options.default ?? {};
  const stopEarly = Boolean(options.stopEarly);
  const wantSeparatorKey = Boolean(options['--']);

  // Alias graph. Each entry links its names to each other; a name that
  // appears in several entries keeps the links from the last one.
  const aliases = new Map();
  const aliasSpec = options.alias ?? {};
  for (const key of Object.keys(aliasSpec)) {
    const names = [].concat(aliasSpec[key]);
    aliases.set(key, names);
    for (const name of names) {
      aliases.set(name, [key].concat(aliases.get(key).filter((other) => other !== name)));
    }
  }
  // Aliases of string options are string options too.
  for (const key of stringNames) {
    for (const name of aliases.get(key) ?? []) strings.add(name);
  }

  const aliasIsBoolean = (key) =>
    (aliases.get(key) ?? []).some((name) => bools.has(name));

  const argDefined = (key, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    strings.has(key) ||
    bools.has(key) ||
    aliases.has(key);

  // Converts a value to a number when the option is not a string option.
  const coerce = (key, value) => {
    if (strings.has(key)) return value;
    if (looksNumeric(value)) return Number(value);
    if (Array.isArray(value) && value.length === 1 && looksNumeric(value[0])) {
      return Number(value[0]);
    }
    return value;
  };

  const argv = { _: [] };

  // Stores a value under a (possibly dotted) name, applying the
  // repeat-to-array rules.
  function setPath(root, name, value) {
    const keys = name.split('.');
    if (keys.length === 1 && isBuiltin(name)) {
      throw new Error(`Option name "${name}" is reserved`);
    }

    let obj = root;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (isBuiltin(k)) return;
      if (!hasOwn(obj, k) || obj[k] === undefined) obj[k] = {};
      const next = obj[k];
      if (next === null || typeof next !== 'object') {
        throw new Error(
          `Cannot set "${name}": "${keys.slice(0, i + 1).join('.')}" holds a non-object value`
        );
      }
      obj = next;
    }

    const last = keys[keys.length - 1];
    if (isBuiltin(last)) return;

    const current = hasOwn(obj, last) ? obj[last] : undefined;
    if (current === undefined || bools.has(last) || typeof current === 'boolean') {
      obj[last] = value;
    } else if (Array.isArray(current)) {
      Array.prototype.push.call(current, value);
    } else {
      obj[last] = [current, value];
    }
  }

  // True if the (possibly dotted) name already has an own entry.
  function hasKey(root, keys) {
    let obj = root;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (!hasOwn(obj, k)) return false;
      const next = obj[k];
      if (next === null || typeof next !== 'object') return false;
      obj = next;
    }
    return hasOwn(obj, keys[keys.length - 1]);
  }

  // Sets an option and its aliases. `arg` is the word as typed, used for
  // the unknown callback; it is undefined for starting values.
  function setArg(key, value, arg) {
    if (arg !== undefined && unknown && !argDefined(key, arg) && unknown(arg) === false) {
      return;
    }
    const converted = coerce(key, value);
    setPath(argv, key, converted);
    for (const name of aliases.get(key) ?? []) setPath(argv, name, converted);
  }

  function addPositional(word) {
    if (!Array.isArray(argv._)) {
      throw new Error(`Cannot add "${word}" to "_": it no longer holds an array`);
    }
    argv._.push(word);
  }

  // Handles an option that has no attached value. Returns true if it used
  // the next word.
  function setWithOptionalValue(name, arg, next, isShort) {
    const takesNext =
      next !== undefined &&
      (!isShort || next !== '') &&
      !DASH_OPTION_RE.test(next) &&
      (isShort || !allBools) &&
      !bools.has(name) &&
      !(aliases.has(name) && aliasIsBoolean(name));

    if (takesNext) {
      setArg(name, next, arg);
      return true;
    }
    if (next !== undefined && TRUE_FALSE_RE.test(next)) {
      setArg(name, next === 'true', arg);
      return true;
    }
    setArg(name, strings.has(name) ? '' : true, arg);
    return false;
  }

  // Starting values for boolean options.
  for (const key of bools) {
    const start = hasOwn(defaults, key) ? defaults[key] : undefined;
    setArg(key, start === undefined ? false : start);
  }

  // Everything after the first "--" is set aside.
  const separator = input.indexOf('--');
  const words = separator === -1 ? input : input.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : input.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--')) {
      // "--=..." is an ordinary option named by everything after "--".
      if (arg.startsWith('--=')) {
        if (arg.indexOf('=', 3) !== -1) {
          throw new Error(`Malformed option "${arg}": it contains more than one "="`);
        }
        if (setWithOptionalValue(arg.slice(2), arg, next, false)) i++;
        continue;
      }

      const attached = /^--([^=]+)=([\s\S]*)$/.exec(arg);
      if (attached) {
        const name = attached[1];
        const text = attached[2];
        setArg(name, bools.has(name) ? text !== 'false' : text, arg);
        continue;
      }

      if (arg.length > 5 && arg.startsWith('--no-')) {
        setArg(arg.slice(5), false, arg);
        continue;
      }

      if (setWithOptionalValue(arg.slice(2), arg, next, false)) i++;
      continue;
    }

    if (SHORT_GROUP_RE.test(arg)) {
      const group = arg.slice(1);
      const last = group.length - 1;
      let valueTaken = false;

      for (let j = 0; j < last && !valueTaken; j++) {
        const ch = group[j];
        const rest = group.slice(j + 1);

        if (rest === '-') {
          setArg(ch, rest, arg);
          valueTaken = true;
        } else if (LETTER_RE.test(ch) && (rest[0] === '=' || DIGIT_TAIL_RE.test(rest))) {
          setArg(ch, rest[0] === '=' ? rest.slice(1) : rest, arg);
          valueTaken = true;
        } else if (rest.length > 1 && SPECIAL_START_RE.test(rest)) {
          setArg(ch, rest, arg);
          valueTaken = true;
        } else {
          setArg(ch, strings.has(ch) ? '' : true, arg);
        }
      }

      if (!valueTaken && setWithOptionalValue(group[last], arg, next, true)) i++;
      continue;
    }

    // Ordinary word.
    if (!unknown || unknown(arg) !== false) addPositional(coerce('_', arg));
    if (stopEarly) {
      for (const word of words.slice(i + 1)) addPositional(word);
      break;
    }
  }

  // Defaults fill in only what is still missing.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined || hasKey(argv, key.split('.'))) continue;
    setPath(argv, key, value);
    for (const name of aliases.get(key) ?? []) setPath(argv, name, value);
  }

  if (wantSeparatorKey) {
    argv['--'] = afterSeparator.slice();
  } else {
    for (const word of afterSeparator) addPositional(word);
  }

  return argv;
}
```