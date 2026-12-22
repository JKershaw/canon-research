```javascript
/**
 * Command-line argument parser.
 *
 * Usage: parse(args, opts) -> object
 *
 * Where the definition leaves a case open, these choices apply:
 *  - `__proto__` is never written, even as a single-part name.
 *  - A single-part `constructor` is an ordinary own property. Inside a longer
 *    dotted name it is refused, like `__proto__`.
 *  - A dotted name that runs into a primitive (e.g. `--a 5 --a.b 3`) is dropped
 *    rather than throwing or overwriting the primitive.
 *  - Writing through an array (`--a.b`) adds a property to the array. The
 *    `length` property is never written.
 *  - A boolean listed as `_` gets no starting value, so `_` only ever holds
 *    words and values given to `--_` / `-_`.
 */

const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-f]+$/i;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function isNumber(x) {
  if (typeof x === 'number') return true;
  if (typeof x !== 'string') return false;
  return HEX_RE.test(x) || NUMBER_RE.test(x);
}

function toList(x) {
  if (x === undefined || x === null || x === false) return [];
  return (Array.isArray(x) ? x : [x]).filter((v) => typeof v === 'string' && v !== '');
}

function isBlockedPart(keys, i) {
  const part = keys[i];
  return part === '__proto__' || (part === 'constructor' && keys.length > 1);
}

export default function parse(args, opts) {
  args = args || [];
  opts = opts || {};

  const defaults = opts.default || {};
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const boolAll = opts.boolean === true;
  const bools = new Set(boolAll ? [] : toList(opts.boolean));
  const strings = new Set(toList(opts.string));

  // Each name maps to the other names of the last alias entry that mentions it.
  const aliasOf = new Map();
  for (const key of Object.keys(opts.alias || {})) {
    const group = [key, ...toList(opts.alias[key])];
    group.forEach((name, i) => {
      aliasOf.set(name, group.filter((_, j) => j !== i));
    });
  }

  // Aliases of string options are string options too.
  for (const name of [...strings]) {
    for (const other of aliasOf.get(name) || []) strings.add(other);
  }

  // A boolean option, or an alias of one, governs how the next word is taken.
  const isBoolName = (name) =>
    bools.has(name) || (aliasOf.get(name) || []).some((other) => bools.has(other));

  const argDefined = (name, arg) =>
    (boolAll && /^--[^=]+$/.test(arg)) ||
    strings.has(name) ||
    bools.has(name) ||
    aliasOf.has(name);

  // Next word is an option when it is one dash or two dashes followed by a non-dash.
  const looksLikeOption = (word) => /^--?[^-]/.test(word);

  const argv = { _: [] };

  // Stores a value at a (possibly dotted) path, collecting repeats into arrays.
  function setKey(keys, value) {
    if (keys.length === 1 && keys[0] === '_') {
      argv._.push(value);
      return;
    }

    let o = argv;
    const last = keys.length - 1;

    for (let i = 0; i < last; i++) {
      if (isBlockedPart(keys, i)) return;
      const part = keys[i];
      if (!hasOwn(o, part) || o[part] == null) o[part] = {};
      if (typeof o[part] !== 'object') return;
      o = o[part];
    }

    if (isBlockedPart(keys, last)) return;
    const part = keys[last];
    if (Array.isArray(o) && part === 'length') return;

    if (!hasOwn(o, part) || o[part] == null) {
      o[part] = value;
    } else if (bools.has(part) || typeof o[part] === 'boolean') {
      o[part] = value;
    } else if (Array.isArray(o[part])) {
      o[part].push(value);
    } else {
      o[part] = [o[part], value];
    }
  }

  // True when the dotted path already has its own property in the result.
  function hasKeyPath(keys) {
    let o = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const part = keys[i];
      if (!hasOwn(o, part) || o[part] === null || typeof o[part] !== 'object') return false;
      o = o[part];
    }
    return hasOwn(o, keys[keys.length - 1]);
  }

  // Stores a value under a name and under each of its aliases.
  function store(name, value) {
    setKey(name.split('.'), value);
    for (const other of aliasOf.get(name) || []) setKey(other.split('.'), value);
  }

  // Applies an option from the command line, calling `unknown` first.
  function setArg(name, val, arg) {
    if (unknownFn && !argDefined(name, arg) && unknownFn(arg) === false) return;
    store(name, !strings.has(name) && isNumber(val) ? Number(val) : val);
  }

  // Starting values for boolean options, before any argument is read.
  for (const name of bools) {
    if (name === '_') continue;
    let value = hasOwn(defaults, name) ? defaults[name] : undefined;
    if (value === undefined) {
      value = false;
    } else if (!strings.has(name)) {
      if (isNumber(value)) {
        value = Number(value);
      } else if (Array.isArray(value) && value.length === 1 && isNumber(value[0])) {
        value = Number(value[0]);
      }
    }
    store(name, value);
  }

  // Words after the first "--" are never parsed.
  const dashAt = args.indexOf('--');
  const body = dashAt === -1 ? args : args.slice(0, dashAt);
  const notFlags = dashAt === -1 ? [] : args.slice(dashAt + 1);

  for (let i = 0; i < body.length; i++) {
    const arg = body[i];
    const next = body[i + 1];

    if (arg.startsWith('--') && arg[2] !== '=' && arg.indexOf('=') > 2) {
      // --name=value
      const eq = arg.indexOf('=');
      const name = arg.slice(2, eq);
      let value = arg.slice(eq + 1);
      if (bools.has(name)) value = value !== 'false';
      setArg(name, value, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      // --no-name
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--') && arg.length > 2) {
      // --name [value]
      const name = arg.slice(2);
      if (next !== undefined && !looksLikeOption(next) && !isBoolName(name) && !boolAll) {
        setArg(name, next, arg);
        i++;
      } else if ((isBoolName(name) || boolAll) && (next === 'true' || next === 'false')) {
        setArg(name, next === 'true', arg);
        i++;
      } else {
        setArg(name, strings.has(name) ? '' : true, arg);
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      // -abc [value]: each letter is an option; only the last may take the next word.
      const letters = arg.slice(1, -1);
      let broken = false;

      for (let j = 0; j < letters.length && !broken; j++) {
        const ch = letters[j];
        const rest = arg.slice(j + 2);
        const isLetter = /[A-Za-z]/.test(ch);

        if (rest === '-') {
          setArg(ch, rest, arg);
        } else if (isLetter && rest[0] === '=') {
          setArg(ch, rest.slice(1), arg);
          broken = true;
        } else if (isLetter && /\d\.?$/.test(rest)) {
          setArg(ch, rest, arg);
          broken = true;
        } else if (letters[j + 1] !== undefined && /\W/.test(letters[j + 1])) {
          setArg(ch, rest, arg);
          broken = true;
        } else {
          setArg(ch, strings.has(ch) ? '' : true, arg);
        }
      }

      const key = arg[arg.length - 1];
      if (!broken && key !== '-') {
        if (next !== undefined && next !== '' && !looksLikeOption(next) && !isBoolName(key)) {
          setArg(key, next, arg);
          i++;
        } else if (isBoolName(key) && (next === 'true' || next === 'false')) {
          setArg(key, next === 'true', arg);
          i++;
        } else {
          setArg(key, strings.has(key) ? '' : true, arg);
        }
      }
    } else {
      // Ordinary word.
      if (!unknownFn || unknownFn(arg) !== false) {
        argv._.push(strings.has('_') || !isNumber(arg) ? arg : Number(arg));
      }
      if (opts.stopEarly) {
        argv._.push(...body.slice(i + 1));
        break;
      }
    }
  }

  // Defaults fill in anything the arguments did not provide.
  for (const key of Object.keys(defaults)) {
    const keys = key.split('.');
    if (!hasKeyPath(keys)) {
      setKey(keys, defaults[key]);
      for (const other of aliasOf.get(key) || []) setKey(other.split('.'), defaults[key]);
    }
  }

  if (opts['--']) {
    argv['--'] = notFlags.slice();
  } else {
    argv._.push(...notFlags);
  }

  return argv;
}
```