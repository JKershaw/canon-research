```javascript
const NUMERIC = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const toArray = (v) => [].concat(v ?? []).filter(Boolean);

function isNumeric(v) {
  if (typeof v === 'number') return true;
  return typeof v === 'string' && (NUMERIC.test(v) || HEX.test(v));
}

// Starting values and option values become numbers when they look like one.
// A single-item array whose item looks like a number also becomes that number.
function convert(v) {
  if (isNumeric(v)) return Number(v);
  if (Array.isArray(v) && v.length === 1 && isNumeric(v[0])) return Number(v[0]);
  return v;
}

export default function parse(args = [], opts = {}) {
  const options = opts ?? {};
  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const allBools = options.boolean === true;

  const bools = Object.create(null);
  if (!allBools) for (const k of toArray(options.boolean)) bools[k] = true;

  // Each alias entry forms a group; a name's group is the last entry mentioning it.
  const aliases = Object.create(null);
  const aliasSrc = options.alias ?? {};
  for (const key of Object.keys(aliasSrc)) {
    aliases[key] = toArray(aliasSrc[key]);
    for (const x of aliases[key]) {
      aliases[x] = [key].concat(aliases[key].filter((y) => x !== y));
    }
  }

  const strings = Object.create(null);
  for (const k of toArray(options.string)) {
    strings[k] = true;
    for (const a of aliases[k] ?? []) strings[a] = true;
  }

  const defaults = options.default ?? {};
  const argv = { _: [] };

  const aliasIsBoolean = (key) => (aliases[key] ?? []).some((x) => bools[x]);
  const argDefined = (key, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    strings[key] ||
    bools[key] ||
    aliases[key] !== undefined;

  // Stores a value under a (possibly nested) key path, collecting repeats.
  function setKey(keys, value) {
    const last = keys[keys.length - 1];
    if (keys.length === 1 && last in Object.prototype) {
      throw new Error(`Option name "${last}" is reserved`);
    }
    let o = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor') return;
      if (!hasOwn(o, k)) {
        o[k] = {};
      } else if (typeof o[k] !== 'object' || o[k] === null) {
        throw new Error(`Cannot set "${keys.join('.')}": "${k}" already holds a non-object value`);
      }
      o = o[k];
    }
    if (last === '__proto__' || last === 'constructor') return;

    const cur = hasOwn(o, last) ? o[last] : undefined;
    if (cur === undefined || bools[last] || typeof cur === 'boolean') {
      o[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      o[last] = [cur, value];
    }
  }

  function getKey(keys) {
    let o = argv;
    for (const k of keys) {
      if (typeof o !== 'object' || o === null || !hasOwn(o, k)) return undefined;
      o = o[k];
    }
    return o;
  }

  function setArg(key, val, arg) {
    if (arg !== undefined && unknownFn && !argDefined(key, arg) && unknownFn(arg) === false) {
      return;
    }
    const value = strings[key] ? val : convert(val);
    setKey(key.split('.'), value);
    for (const x of aliases[key] ?? []) setKey(x.split('.'), value);
  }

  function pushWord(value) {
    if (!Array.isArray(argv._)) {
      throw new Error('Cannot add a positional argument: "_" is not an array');
    }
    argv._.push(value);
  }

  // Starting values for boolean options.
  for (const key of Object.keys(bools)) {
    const dv = hasOwn(defaults, key) ? defaults[key] : undefined;
    setArg(key, dv === undefined ? false : dv);
  }

  const dashIndex = args.indexOf('--');
  const words = dashIndex === -1 ? args : args.slice(0, dashIndex);
  const notFlags = dashIndex === -1 ? [] : args.slice(dashIndex + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
      throw new Error(`Invalid option "${arg}": "=" may appear only once after "--="`);
    }

    if (/^--[^=]+=/.test(arg)) {
      const eq = arg.indexOf('=');
      const key = arg.slice(2, eq);
      let value = arg.slice(eq + 1);
      if (bools[key]) value = value !== 'false';
      setArg(key, value, arg);
    } else if (/^--no-[\s\S]/.test(arg)) {
      setArg(arg.slice(5), false, arg);
    } else if (/^--[\s\S]/.test(arg)) {
      const key = arg.slice(2);
      const next = words[i + 1];
      if (
        next !== undefined &&
        !/^(-|--)[^-]/.test(next) &&
        !bools[key] &&
        !allBools &&
        !aliasIsBoolean(key)
      ) {
        setArg(key, next, arg);
        i++;
      } else if (next !== undefined && /^(true|false)$/.test(next)) {
        setArg(key, next === 'true', arg);
        i++;
      } else {
        setArg(key, strings[key] ? '' : true, arg);
      }
    } else if (/^-[\s\S]/.test(arg)) {
      let broken = false;
      for (let k = 1; k < arg.length - 1; k++) {
        const ch = arg[k];
        const rest = arg.slice(k + 1);
        const isLetter = /[A-Za-z]/.test(ch);
        let value;
        if (isLetter && rest[0] === '=') {
          value = rest.slice(1);
        } else if (isLetter && /\d\.?$/.test(rest)) {
          value = rest;
        } else if (rest === '-' || (rest.length > 1 && /^\W/.test(rest))) {
          value = rest;
        } else {
          setArg(ch, strings[ch] ? '' : true, arg);
          continue;
        }
        setArg(ch, value, arg);
        broken = true;
        break;
      }

      if (!broken) {
        const key = arg[arg.length - 1];
        const next = words[i + 1];
        if (
          next !== undefined &&
          next !== '' &&
          !/^(-|--)[^-]/.test(next) &&
          !bools[key] &&
          !aliasIsBoolean(key)
        ) {
          setArg(key, next, arg);
          i++;
        } else if (next !== undefined && /^(true|false)$/.test(next)) {
          setArg(key, next === 'true', arg);
          i++;
        } else {
          setArg(key, strings[key] ? '' : true, arg);
        }
      }
    } else {
      const value = strings._ ? arg : isNumeric(arg) ? Number(arg) : arg;
      if (!unknownFn || unknownFn(arg) !== false) pushWord(value);
      if (options.stopEarly) {
        for (const w of words.slice(i + 1)) pushWord(w);
        break;
      }
    }
  }

  if (options['--']) {
    argv['--'] = notFlags.slice();
  } else {
    for (const w of notFlags) pushWord(w);
  }

  // Defaults fill in only where nothing exists, and then reach every alias.
  for (const key of Object.keys(defaults)) {
    const keys = key.split('.');
    if (getKey(keys) === undefined) {
      setKey(keys, defaults[key]);
      for (const x of aliases[key] ?? []) setKey(x.split('.'), defaults[key]);
    }
  }

  return argv;
}
```