```javascript
// argparse.mjs
// Turns command-line words into an object. Follows the minimist-style rules
// described in the spec: long/short options, aliases, defaults, nested dotted
// names, `--` handling, and an optional `unknown` filter.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// A following word is not taken as a value if it is one or two dashes followed by a non-dash.
const NEXT_IS_OPTION = /^--?[^-]/;
const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

function isNumber(x) {
  if (typeof x === 'number') return true;
  if (typeof x !== 'string') return false;
  return HEX.test(x) || DECIMAL.test(x);
}

function maybeNumber(text, keepString) {
  return !keepString && isNumber(text) ? Number(text) : text;
}

function toNames(x) {
  if (x === undefined || x === null || x === false) return [];
  return [].concat(x).filter((v) => typeof v === 'string' && v !== '');
}

function hasPath(root, keys) {
  let o = root;
  for (const k of keys) {
    if (o === null || typeof o !== 'object' || !hasOwn(o, k)) return false;
    o = o[k];
  }
  return true;
}

export default function parse(args = [], opts = {}) {
  opts = opts || {};

  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const allBools = opts.boolean === true;
  const boolNames = allBools ? [] : [...new Set(toNames(opts.boolean))];
  const bools = new Set(boolNames);
  const strings = new Set(toNames(opts.string));
  const defaults = opts.default || {};
  const aliasSource = opts.alias || {};

  // Each alias entry maps every name in it to the other names in that entry.
  // A later entry that mentions a name replaces the earlier mapping for it.
  const aliasMap = new Map();
  for (const key of Object.keys(aliasSource)) {
    const group = [key, ...toNames(aliasSource[key])];
    group.forEach((name, idx) => {
      aliasMap.set(name, group.filter((_, j) => j !== idx));
    });
  }

  // Aliases of string options are string options too.
  for (const name of [...strings]) {
    for (const alias of aliasMap.get(name) || []) strings.add(alias);
  }

  const aliasesOf = (name) => aliasMap.get(name) || [];
  const aliasIsBoolean = (name) => aliasesOf(name).some((x) => bools.has(x));

  // `boolean: true` affects only long `--name` options, not single-dash groups.
  const takesBoolean = (name, long) =>
    (long && allBools) || bools.has(name) || aliasIsBoolean(name);

  // Whether an option counts as named (so `unknown` is not consulted for it).
  const isNamed = (name, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    strings.has(name) ||
    bools.has(name) ||
    aliasMap.has(name);

  const argv = { _: [] };

  // Split off words after the first `--`. They are never parsed.
  const dd = args.indexOf('--');
  const words = dd === -1 ? args : args.slice(0, dd);
  const trailing = dd === -1 ? [] : args.slice(dd + 1);

  function assignPath(name, value) {
    const keys = name.split('.');
    if (keys.length === 1 && name in Object.prototype) {
      throw new Error(`Option name "${name}" is reserved`);
    }
    let o = argv;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor') return;
      if (i < keys.length - 1) {
        if (!hasOwn(o, k)) {
          o[k] = {};
        } else if (o[k] === null || typeof o[k] !== 'object') {
          throw new Error(
            `Cannot set "${name}": "${keys.slice(0, i + 1).join('.')}" is not an object`,
          );
        }
        o = o[k];
      } else if (!hasOwn(o, k) || o[k] === undefined) {
        o[k] = value;
      } else {
        const existing = o[k];
        if (bools.has(k) || existing === true || existing === false) {
          o[k] = value;
        } else if (Array.isArray(existing)) {
          existing.push(value);
        } else {
          o[k] = [existing, value];
        }
      }
    }
  }

  // Sets an option and its aliases. Returns false if `unknown` rejected it.
  function setArg(name, value, arg) {
    if (arg !== undefined && unknown && !isNamed(name, arg) && unknown(arg) === false) {
      return false;
    }
    assignPath(name, value);
    for (const alias of aliasesOf(name)) assignPath(alias, value);
    return true;
  }

  function pushPositional(value) {
    if (!Array.isArray(argv._)) {
      throw new Error('Cannot add positional arguments: "_" is not an array');
    }
    argv._.push(value);
  }

  // Starting values for boolean options (skipped when boolean is true).
  for (const name of boolNames) {
    let v = hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    if (!strings.has(name)) {
      if (isNumber(v)) v = Number(v);
      else if (Array.isArray(v) && v.length === 1 && isNumber(v[0])) v = Number(v[0]);
    }
    setArg(name, v);
  }

  // Takes the next word as the value of `key` if the rules allow it.
  // `long` is true for `--name`, false for the last letter of a group.
  function takeNext(key, arg, i, long) {
    const next = words[i + 1];
    const isBool = takesBoolean(key, long);
    const canTake =
      next !== undefined &&
      (long || next !== '') &&
      !isBool &&
      !NEXT_IS_OPTION.test(next);

    if (canTake) {
      setArg(key, maybeNumber(next, strings.has(key)), arg);
      return i + 1;
    }
    if (next === 'true' || next === 'false') {
      setArg(key, next === 'true', arg);
      return i + 1;
    }
    setArg(key, strings.has(key) ? '' : true, arg);
    return i;
  }

  function parseLong(arg, i) {
    if (arg.startsWith('--=')) {
      const name = arg.slice(2);
      if (name.indexOf('=', 1) !== -1) {
        throw new Error(`Malformed option "${arg}"`);
      }
      return takeNext(name, arg, i, true);
    }

    const m = /^--([^=]+)=([\s\S]*)$/.exec(arg);
    if (m) {
      const name = m[1];
      const raw = m[2];
      const value = bools.has(name) ? raw !== 'false' : maybeNumber(raw, strings.has(name));
      setArg(name, value, arg);
      return i;
    }

    if (arg.length > 5 && arg.startsWith('--no-')) {
      setArg(arg.slice(5), false, arg);
      return i;
    }

    return takeNext(arg.slice(2), arg, i, true);
  }

  function parseGroup(arg, i) {
    const group = arg.slice(1);
    const last = group.length - 1;

    for (let j = 0; j < last; j++) {
      const ch = group[j];
      const rest = group.slice(j + 1);
      const isLetter = /[A-Za-z]/.test(ch);
      let raw;

      if (isLetter && rest[0] === '=') {
        raw = rest.slice(1);
      } else if (isLetter && /\d\.?$/.test(rest)) {
        raw = rest;
      } else if (rest === '-') {
        raw = rest;
      } else if (rest.length > 1 && !/[A-Za-z0-9_]/.test(rest[0])) {
        raw = rest;
      } else {
        setArg(ch, strings.has(ch) ? '' : true, arg);
        continue;
      }

      setArg(ch, maybeNumber(raw, strings.has(ch)), arg);
      return i;
    }

    return takeNext(group[last], arg, i, false);
  }

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      i = parseLong(arg, i);
    } else if (arg.length > 1 && arg[0] === '-') {
      i = parseGroup(arg, i);
    } else {
      if (!unknown || unknown(arg) !== false) {
        pushPositional(maybeNumber(arg, strings.has('_')));
      }
      if (opts.stopEarly) {
        for (const raw of words.slice(i + 1)) pushPositional(raw);
        break;
      }
    }
  }

  if (opts['--']) {
    argv['--'] = trailing.slice();
  } else {
    for (const raw of trailing) pushPositional(raw);
  }

  // Defaults fill in only where nothing exists yet. A filled default is also
  // given to the option's aliases, as if the option had been given again.
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined) continue;
    if (hasPath(argv, name.split('.'))) continue;
    setArg(name, value);
  }

  return argv;
}
```