```js
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (x) => typeof x === 'object' && x !== null;
const isBuiltIn = (name) => name in Object.prototype;

// Accepts a single name, an array of names, or nothing at all.
const toNames = (x) =>
  [].concat(x)
    .filter((n) => n !== undefined && n !== null && n !== '' && typeof n !== 'boolean')
    .map(String);

const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;

const toNumberIfNumeric = (x) =>
  typeof x === 'string' && (HEX.test(x) || DECIMAL.test(x)) ? Number(x) : x;

// One or two dashes followed by something else. Three or more dashes do not
// count, so such a word can still be taken as a value.
const looksLikeOption = (word) => /^--?[^-]/.test(word);

const isTrueOrFalse = (word) => word === 'true' || word === 'false';

// Key steps that would lead out of the result and into shared built-ins.
const isUnsafeStep = (obj, key) =>
  key === '__proto__' || (key === 'constructor' && typeof obj?.[key] === 'function');

const shallowCopy = (x) =>
  Array.isArray(x)
    ? x.slice()
    : Object.assign(Object.create(Object.getPrototypeOf(x)), x);

/** Maps every name to the other names that are set along with it. */
function buildAliases(spec) {
  const aliases = new Map();
  for (const name of Object.keys(spec || {})) {
    const others = [...new Set(toNames(spec[name]))].filter((n) => n !== name);
    aliases.set(name, others);
    for (const other of others) {
      aliases.set(other, [name, ...others.filter((n) => n !== other)]);
    }
  }
  return aliases;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args words typed after the command
 * @param {object} [opts] string, boolean, alias, default, stopEarly, '--', unknown
 * @returns {object} option values, with loose words in `_`
 */
export default function parse(args, opts) {
  args = args || [];
  opts = opts || {};

  const allBools = opts.boolean === true;
  const bools = new Set(toNames(opts.boolean));
  const aliases = buildAliases(opts.alias);
  const defaults = opts.default || {};
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  const strings = new Set();
  for (const name of toNames(opts.string)) {
    strings.add(name);
    for (const other of aliases.get(name) || []) strings.add(other);
  }

  const argv = { _: [] };

  // Containers created here may be changed in place. Anything else came from
  // the caller's defaults and is copied before it is changed.
  const ours = new WeakSet([argv, argv._]);
  const claim = (container) => {
    ours.add(container);
    return container;
  };

  function store(obj, key, value) {
    const current = own(obj, key) ? obj[key] : undefined;
    const isLooseList = obj === argv && key === '_';

    if (
      !isLooseList &&
      (current === undefined || typeof current === 'boolean' || bools.has(key))
    ) {
      obj[key] = value;
    } else if (!Array.isArray(current)) {
      obj[key] = claim([current, value]);
    } else if (ours.has(current)) {
      // Not current.push(): a typed name such as --a.push may shadow it.
      Array.prototype.push.call(current, value);
    } else {
      obj[key] = claim([...current, value]);
    }
  }

  function setPath(name, value) {
    const path = name.split('.');
    const last = path.length - 1;
    let obj = argv;

    for (let i = 0; i <= last; i++) {
      const key = path[i];
      if (isUnsafeStep(obj, key)) return;
      if (!isObject(obj)) {
        const parent = path.slice(0, i).join('.');
        throw new TypeError(
          `Cannot set option "${name}": "${parent}" already has a plain value`
        );
      }
      if (i === last) {
        store(obj, key, value);
        return;
      }

      const current = own(obj, key) ? obj[key] : undefined;
      let child = current;
      if (current === undefined) {
        child = claim({});
      } else if (isObject(current) && !ours.has(current)) {
        child = claim(shallowCopy(current));
      }
      if (child !== current) obj[key] = child;
      obj = child;
    }
  }

  function hasPath(name) {
    let obj = argv;
    for (const key of name.split('.')) {
      if (!isObject(obj) || !own(obj, key)) return false;
      obj = obj[key];
    }
    return true;
  }

  function setAllNames(name, value) {
    setPath(name, value);
    for (const other of aliases.get(name) || []) setPath(other, value);
  }

  const isKnown = (name, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    strings.has(name) ||
    bools.has(name) ||
    aliases.has(name);

  // `arg` is the word as typed; it is missing when setting starting values.
  function setOption(name, value, arg) {
    if (isBuiltIn(name)) {
      throw new TypeError(`Invalid option name "${name}"`);
    }
    if (arg !== undefined && unknown && !isKnown(name, arg) && unknown(arg) === false) {
      return;
    }
    setAllNames(name, strings.has(name) ? value : toNumberIfNumeric(value));
  }

  const isSwitch = (name) =>
    bools.has(name) || (aliases.get(name) || []).some((n) => bools.has(n));

  const bareValue = (name) => (strings.has(name) ? '' : true);

  // Sets an option that may take the following word.
  // Returns how many extra words were used.
  function setWithNext(name, next, arg, leavesNext) {
    if (next !== undefined && !leavesNext && !looksLikeOption(next)) {
      setOption(name, next, arg);
      return 1;
    }
    if (isTrueOrFalse(next)) {
      setOption(name, next === 'true', arg);
      return 1;
    }
    setOption(name, bareValue(name), arg);
    return 0;
  }

  function readLong(arg, next) {
    // The first character always belongs to the name, even if it is "=".
    const assigned = /^--(.[^=]*)=(.*)$/s.exec(arg);
    if (assigned) {
      const [, name, text] = assigned;
      setOption(name, bools.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    const negated = /^--no-(.+)$/s.exec(arg);
    if (negated) {
      setOption(negated[1], false, arg);
      return 0;
    }

    const name = arg.slice(2);
    return setWithNext(name, next, arg, allBools || isSwitch(name));
  }

  function readGroup(arg, next) {
    const chars = [...arg.slice(1)];
    const last = chars.length - 1;

    for (let j = 0; j < last; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);

      if (rest === '-') {
        setOption(name, rest, arg);
        return 0;
      }
      if (isLetter && rest[0] === '=') {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      const endsInNumber = /\d\.?$/.test(rest);
      const startsWithPunctuation = j + 1 < last && /^\W/.test(rest);
      if ((isLetter && endsInNumber) || startsWithPunctuation) {
        setOption(name, rest, arg);
        return 0;
      }

      setOption(name, bareValue(name), arg);
    }

    // Unlike a double-dash option, this does not take an empty word.
    const name = chars[last];
    return setWithNext(name, next === '' ? undefined : next, arg, isSwitch(name));
  }

  for (const name of bools) {
    if (name === '_') continue; // always the list of loose words
    const value = defaults[name];
    setOption(name, value === undefined ? false : value);
  }

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const afterDashes = end === -1 ? [] : args.slice(end + 1);

  const addLoose = (word) => Array.prototype.push.call(argv._, word);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.length > 2 && arg.startsWith('--')) {
      i += readLong(arg, words[i + 1]);
    } else if (arg.length > 1 && arg.startsWith('-')) {
      i += readGroup(arg, words[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        addLoose(strings.has('_') ? arg : toNumberIfNumeric(arg));
      }
      if (opts.stopEarly) {
        words.slice(i + 1).forEach(addLoose);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!isBuiltIn(name) && !hasPath(name)) setAllNames(name, defaults[name]);
  }

  if (opts['--']) {
    argv['--'] = afterDashes;
  } else {
    afterDashes.forEach(addLoose);
  }

  return argv;
}
```

I haven't run this code. Where the definition left something open, I chose the following:

- **Caller's defaults are never changed.** If a default is an array or object and typed values add to it, the module copies it first. Untouched defaults are returned as the same object you passed in.
- **Built-in names inside a dotted option are ordinary keys.** `--a.toString 1` gives `a` its own `toString` value. `__proto__` and `constructor` are still ignored, as you specified.
- **`--=x=y` sets the option `=x` to `y`.** This follows from the first equals sign being part of the name.
- **`_` is always a list.** This holds even if someone names it in `boolean`.
- **Duplicate aliases count once.** An alias listed twice, or one that points to itself, does not set a value twice.
- **An emoji in a single-dash group is one character.** It is not split into two broken halves.
- **A default named after a built-in is skipped.** For example, a default for `toString` has no effect, but typing `--toString` still fails with an error.