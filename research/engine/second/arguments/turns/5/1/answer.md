```javascript
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const isNumber = (s) =>
  /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/.test(s) || /^0[xX][0-9a-fA-F]+$/.test(s);

const toList = (v) =>
  v === undefined || v === null || typeof v === 'boolean' ? [] : [].concat(v);

// A word that can be taken as an option's value.
const takesWord = (w) => w !== undefined && w !== '--' && !/^--?[^-]/.test(w);

export default function parse(args, opts = {}) {
  const allBools = opts.boolean === true;
  const boolListed = new Set(toList(opts.boolean));
  const defaults = opts.default || {};
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = !!opts.stopEarly;
  const dashArray = opts['--'] === true;

  // Alias groups. Each entry's names set each other; a name's list comes from the last entry mentioning it.
  const aliasMap = new Map();
  for (const [key, val] of Object.entries(opts.alias || {})) {
    const group = [key, ...toList(val)];
    group.forEach((name, i) => aliasMap.set(name, group.filter((_, j) => j !== i)));
  }
  const aliasesOf = (name) => aliasMap.get(name) || [];

  const stringSet = new Set();
  for (const s of toList(opts.string)) {
    stringSet.add(s);
    for (const a of aliasesOf(s)) stringSet.add(a);
  }
  const boolSet = new Set();
  for (const b of boolListed) {
    boolSet.add(b);
    for (const a of aliasesOf(b)) boolSet.add(a);
  }
  const stringy = (name) => stringSet.has(name);
  const isDefined = (key, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    stringSet.has(key) || boolSet.has(key) || aliasMap.has(key);

  const coerce = (name, raw) =>
    typeof raw === 'string' && !stringy(name) && isNumber(raw) ? Number(raw) : raw;

  const setKey = (obj, keys, value) => {
    if (keys.length === 1 && keys[0] in Object.prototype) {
      throw new Error(`Refusing to set reserved name "${keys[0]}"`);
    }
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor') return;
      if (!hasOwn(o, k)) o[k] = {};
      else if (o[k] === null || typeof o[k] !== 'object') {
        throw new Error(`Cannot set "${keys.join('.')}": "${keys.slice(0, i + 1).join('.')}" is not an object`);
      }
      o = o[k];
    }
    const leaf = keys[keys.length - 1];
    if (leaf === '__proto__' || leaf === 'constructor') return;
    const cur = hasOwn(o, leaf) ? o[leaf] : undefined;
    if (cur === undefined || boolListed.has(leaf) || typeof cur === 'boolean') o[leaf] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else o[leaf] = [cur, value];
  };

  const hasKey = (obj, keys) => {
    let o = obj;
    for (const k of keys.slice(0, -1)) {
      o = hasOwn(o, k) ? o[k] : undefined;
      if (o === null || typeof o !== 'object') return false;
    }
    return hasOwn(o, keys[keys.length - 1]);
  };

  const argv = { _: [] };

  const pushWord = (v) => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('"_" is not an array, so words cannot be added to it');
    }
    argv._.push(v);
  };

  const setKnown = (name, value) => {
    if (name === '_') return pushWord(value);
    setKey(argv, name.split('.'), value);
  };

  const setArg = (key, raw, arg) => {
    if (unknownFn && !isDefined(key, arg) && unknownFn(arg) === false) return;
    for (const name of [key, ...aliasesOf(key)]) setKnown(name, coerce(name, raw));
  };

  // Starting value for a listed boolean option.
  const startValue = (name) => {
    let v = hasOwn(defaults, name) ? defaults[name] : false;
    if (!stringy(name)) {
      if (typeof v === 'string' && isNumber(v)) v = Number(v);
      else if (Array.isArray(v) && v.length === 1) {
        const item = v[0];
        if (typeof item === 'number' || (typeof item === 'string' && isNumber(item))) {
          v = Number(item);
        }
      }
    }
    return v;
  };

  // Initialize listed booleans.
  for (const b of boolListed) {
    if (b === '_') {
      argv._ = hasOwn(defaults, '_') ? defaults._ : false;
      continue;
    }
    const v = startValue(b);
    for (const n of [b, ...aliasesOf(b)]) setKey(argv, n.split('.'), v);
  }

  const parseLong = (arg, i) => {
    if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
      throw new Error(`Malformed option "${arg}"`);
    }
    if (!arg.startsWith('--=') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      const key = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      setArg(key, boolListed.has(key) ? text !== 'false' : text, arg);
      return i;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setArg(arg.slice(5), false, arg);
      return i;
    }
    const key = arg.slice(2);
    const next = args[i + 1];
    if (!(allBools || boolSet.has(key)) && takesWord(next)) {
      setArg(key, next, arg);
      return i + 1;
    }
    if (next === 'true' || next === 'false') {
      setArg(key, next === 'true', arg);
      return i + 1;
    }
    setArg(key, stringy(key) ? '' : true, arg);
    return i;
  };

  const parseShort = (arg, i) => {
    const group = arg.slice(1);
    for (let j = 0; j < group.length; j++) {
      const ch = group[j];
      const rest = group.slice(j + 1);
      let takes = null;
      if (/[A-Za-z]/.test(ch) && (rest[0] === '=' || /\d\.?$/.test(rest))) {
        takes = rest[0] === '=' ? rest.slice(1) : rest;
      } else if (rest === '-' || (rest.length > 1 && !/^[A-Za-z0-9_]/.test(rest))) {
        takes = rest;
      }
      if (takes !== null) {
        setArg(ch, takes, arg);
        return i;
      }
      if (j < group.length - 1) {
        setArg(ch, stringy(ch) ? '' : true, arg);
        continue;
      }
      // Last letter of the group may take the next word.
      const next = args[i + 1];
      if (next !== '' && takesWord(next) && !boolSet.has(ch)) {
        setArg(ch, next, arg);
        return i + 1;
      }
      if (next === 'true' || next === 'false') {
        setArg(ch, next === 'true', arg);
        return i + 1;
      }
      setArg(ch, stringy(ch) ? '' : true, arg);
      return i;
    }
    return i;
  };

  let stopped = false;
  let dash = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      dash = args.slice(i + 1);
      break;
    }
    if (stopped) {
      pushWord(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      i = parseLong(arg, i);
    } else if (/^-[^-]/.test(arg)) {
      i = parseShort(arg, i);
    } else {
      if (!unknownFn || unknownFn(arg) !== false) pushWord(coerce('_', arg));
      if (stopEarly) stopped = true;
    }
  }

  if (dashArray) argv['--'] = dash || [];
  else if (dash) for (const w of dash) pushWord(w);

  // Fill defaults that nothing set.
  for (const key of Object.keys(defaults)) {
    const keys = key.split('.');
    if (!hasKey(argv, keys)) {
      setKey(argv, keys, defaults[key]);
      for (const a of aliasesOf(key)) setKey(argv, a.split('.'), defaults[key]);
    }
  }

  return argv;
}
```