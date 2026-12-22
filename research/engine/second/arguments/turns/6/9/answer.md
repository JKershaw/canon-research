```javascript
// Command-line argument parser. Behaves like minimist: see the rules in the
// spec for option forms, value inference, aliases, defaults, and unknown handling.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const isNumber = (x) => {
  if (typeof x === 'number') return true;
  if (typeof x !== 'string') return false;
  return (
    /^0[xX][0-9a-fA-F]+$/.test(x) ||
    /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/.test(x)
  );
};

const isCtorOrProto = (obj, key) =>
  key === '__proto__' || (key === 'constructor' && typeof obj[key] === 'function');

const hasKeyPath = (obj, keys) => {
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (typeof o[k] !== 'object' || o[k] === null) return false;
    o = o[k];
  }
  return hasOwn(o, keys[keys.length - 1]);
};

export default function parse(args, opts) {
  opts = opts || {};

  const flags = {
    bools: Object.create(null),
    strings: Object.create(null),
    allBools: false,
    unknownFn: null,
  };

  if (typeof opts.unknown === 'function') flags.unknownFn = opts.unknown;

  if (typeof opts.boolean === 'boolean') {
    flags.allBools = opts.boolean;
  } else {
    [].concat(opts.boolean ?? []).filter(Boolean).forEach((k) => {
      flags.bools[k] = true;
    });
  }

  // Each alias entry links its names; a later entry mentioning a name overrides earlier ones.
  const aliases = Object.create(null);
  const aliasOpt = opts.alias || {};
  Object.keys(aliasOpt).forEach((key) => {
    aliases[key] = [].concat(aliasOpt[key]);
    aliases[key].forEach((x) => {
      aliases[x] = [key].concat(aliases[key].filter((y) => x !== y));
    });
  });

  [].concat(opts.string ?? []).filter(Boolean).forEach((k) => {
    flags.strings[k] = true;
    (aliases[k] || []).forEach((a) => {
      flags.strings[a] = true;
    });
  });

  const defaults = opts.default || {};
  const defaultOf = (k) => (hasOwn(defaults, k) ? defaults[k] : undefined);

  const argv = { _: [] };

  const aliasIsBoolean = (key) => (aliases[key] || []).some((x) => flags.bools[x]);

  const argDefined = (key, arg) =>
    (flags.allBools && /^--[^=]+$/.test(arg)) ||
    flags.strings[key] ||
    flags.bools[key] ||
    aliases[key];

  const setKey = (obj, keys, value) => {
    if (keys.length === 1 && keys[0] in Object.prototype) {
      throw new Error(`Refusing to set built-in property "${keys[0]}"`);
    }
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (isCtorOrProto(o, k)) return;
      if (o[k] === undefined) o[k] = {};
      if (typeof o[k] !== 'object' || o[k] === null) {
        throw new Error(`Cannot set "${keys.join('.')}": "${k}" holds a non-object value`);
      }
      o = o[k];
    }
    const last = keys[keys.length - 1];
    if (isCtorOrProto(o, last)) return;
    if (o[last] === undefined || flags.bools[last] || typeof o[last] === 'boolean') {
      o[last] = value;
    } else if (Array.isArray(o[last])) {
      o[last].push(value);
    } else {
      o[last] = [o[last], value];
    }
  };

  const setArg = (key, val, arg) => {
    if (arg !== undefined && flags.unknownFn && !argDefined(key, arg)) {
      if (flags.unknownFn(arg) === false) return;
    }
    const value = !flags.strings[key] && isNumber(val) ? Number(val) : val;
    setKey(argv, key.split('.'), value);
    (aliases[key] || []).forEach((x) => setKey(argv, x.split('.'), value));
  };

  // Boolean options start out false (or their default) before any argument is read.
  Object.keys(flags.bools).forEach((key) => {
    let v = defaultOf(key);
    if (v === undefined) v = false;
    if (!flags.strings[key] && Array.isArray(v) && v.length === 1 && isNumber(v[0])) {
      v = Number(v[0]);
    }
    setArg(key, v);
  });

  // Words after the first "--" are never parsed.
  let words = args;
  let notFlags = [];
  const dd = words.indexOf('--');
  if (dd !== -1) {
    notFlags = words.slice(dd + 1);
    words = words.slice(0, dd);
  }

  const takeLong = (key, arg, i) => {
    const next = words[i + 1];
    if (
      next !== undefined &&
      !/^(-|--)[^-]/.test(next) &&
      !flags.bools[key] &&
      !flags.allBools &&
      !aliasIsBoolean(key)
    ) {
      setArg(key, next, arg);
      return i + 1;
    }
    if (next === 'true' || next === 'false') {
      setArg(key, next === 'true', arg);
      return i + 1;
    }
    setArg(key, flags.strings[key] ? '' : true, arg);
    return i;
  };

  const takeShort = (arg, i) => {
    const letters = arg.slice(1, -1).split('');
    let broken = false;

    for (let j = 0; j < letters.length; j++) {
      const rest = arg.slice(j + 2);
      const letter = letters[j];
      const isLetter = /[A-Za-z]/.test(letter);

      if (rest === '-') {
        setArg(letter, rest, arg);
        continue;
      }
      if (isLetter && rest[0] === '=') {
        setArg(letter, rest.slice(1), arg);
        broken = true;
        break;
      }
      if (isLetter && /\d\.?$/.test(rest)) {
        setArg(letter, rest, arg);
        broken = true;
        break;
      }
      if (letters[j + 1] && /\W/.test(letters[j + 1])) {
        setArg(letter, rest, arg);
        broken = true;
        break;
      }
      setArg(letter, flags.strings[letter] ? '' : true, arg);
    }

    const key = arg.slice(-1);
    if (!broken && key !== '-') {
      const next = words[i + 1];
      if (
        next &&
        !/^(-|--)[^-]/.test(next) &&
        !flags.bools[key] &&
        !aliasIsBoolean(key)
      ) {
        setArg(key, next, arg);
        return i + 1;
      }
      if (next === 'true' || next === 'false') {
        setArg(key, next === 'true', arg);
        return i + 1;
      }
      setArg(key, flags.strings[key] ? '' : true, arg);
    }
    return i;
  };

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--=')) {
      if (arg.indexOf('=', 3) !== -1) {
        throw new Error(`Malformed option: ${arg}`);
      }
      i = takeLong(arg.slice(2), arg, i);
    } else if (/^--.+=/.test(arg)) {
      const eq = arg.indexOf('=');
      const key = arg.slice(2, eq);
      let value = arg.slice(eq + 1);
      if (flags.bools[key]) value = value !== 'false';
      setArg(key, value, arg);
    } else if (/^--no-.+/.test(arg)) {
      setArg(arg.slice(5), false, arg);
    } else if (/^--.+/.test(arg)) {
      i = takeLong(arg.slice(2), arg, i);
    } else if (/^-[^-]+/.test(arg)) {
      i = takeShort(arg, i);
    } else {
      if (!flags.unknownFn || flags.unknownFn(arg) !== false) {
        argv._.push(flags.strings._ || !isNumber(arg) ? arg : Number(arg));
      }
      if (opts.stopEarly) {
        for (const w of words.slice(i + 1)) argv._.push(w);
        break;
      }
    }
  }

  if (opts['--']) {
    argv['--'] = notFlags.slice();
  } else {
    notFlags.forEach((v) => argv._.push(v));
  }

  // Defaults fill in anything still missing, including for aliases.
  Object.keys(defaults).forEach((key) => {
    const path = key.split('.');
    if (!hasKeyPath(argv, path)) {
      setKey(argv, path, defaults[key]);
      (aliases[key] || []).forEach((x) => setKey(argv, x.split('.'), defaults[key]));
    }
  });

  return argv;
}
```