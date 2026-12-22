```javascript
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object';

const isNumber = (x) =>
  typeof x === 'number' ||
  (typeof x === 'string' &&
    (/^0x[0-9a-f]+$/i.test(x) || /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(e[-+]?\d+)?$/.test(x)));

// A word that cannot be taken as an option's value: "--" or one/two dashes
// followed by a character that is not a dash.
const isOptionLike = (w) => w === '--' || /^--?[^-]/.test(w);

const toNames = (v) =>
  typeof v === 'boolean' || v === undefined || v === null
    ? []
    : [].concat(v).filter((x) => x !== undefined && x !== null && x !== '').map(String);

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  args = Array.isArray(args) ? args : [];

  const boolAll = opts.boolean === true;
  const boolSet = new Set(toNames(opts.boolean));
  const strSet = new Set(toNames(opts.string));
  const stopEarly = !!opts.stopEarly;
  const dashArr = !!opts['--'];
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const defaults = opts.default || {};

  // Alias map, built the same way as minimist: each entry links its names,
  // and a name shared by several entries keeps only the last entry's links.
  const aliasOpt = opts.alias || {};
  const aliases = Object.create(null);
  for (const key of Object.keys(aliasOpt)) {
    aliases[key] = [].concat(aliasOpt[key]).map(String);
    for (const x of aliases[key]) {
      aliases[x] = [key].concat(aliases[key].filter((y) => x !== y));
    }
  }

  const strAny = (k) => strSet.has(k) || (aliases[k] || []).some((x) => strSet.has(x));
  const boolAny = (k) => boolSet.has(k) || (aliases[k] || []).some((x) => boolSet.has(x));
  const known = (k) => strSet.has(k) || boolSet.has(k) || k in aliases;
  const argDefined = (key, arg) => known(key) || (boolAll && /^--[^=]+$/.test(arg));

  const argv = {};
  argv._ = boolSet.has('_') ? (hasOwn(defaults, '_') ? defaults._ : false) : [];
  if (dashArr) argv['--'] = [];

  const pushUnderscore = (v) => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('Cannot add a value to "_": it is not an array');
    }
    argv._.push(v);
  };

  const hasKey = (name) => {
    const parts = name.split('.');
    let o = argv;
    for (let i = 0; i < parts.length - 1; i++) {
      const cur = hasOwn(o, parts[i]) ? o[parts[i]] : undefined;
      if (!isObj(cur)) return false;
      o = cur;
    }
    return hasOwn(o, parts[parts.length - 1]);
  };

  // Stores a value under a (possibly dotted) name, collecting repeats.
  const setKey = (name, value) => {
    if (name === '_') {
      pushUnderscore(value);
      return;
    }
    const parts = name.split('.');
    if (parts.length === 1 && name in Object.prototype) {
      throw new Error(`Invalid option name: ${name}`);
    }
    let o = argv;
    const last = parts.length - 1;
    for (let i = 0; i < last; i++) {
      const p = parts[i];
      if (p === '__proto__' || p === 'constructor') return;
      let cur = hasOwn(o, p) ? o[p] : undefined;
      if (cur === undefined) {
        cur = {};
        o[p] = cur;
      }
      if (!isObj(cur)) {
        throw new Error(`Cannot set "${name}": "${p}" holds a non-object value`);
      }
      o = cur;
    }
    const lp = parts[last];
    if (lp === '__proto__' || lp === 'constructor') return;

    const cur = hasOwn(o, lp) ? o[lp] : undefined;
    if (cur === undefined || boolSet.has(lp) || typeof cur === 'boolean') {
      o[lp] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      o[lp] = [cur, value];
    }
  };

  // Stores a value parsed from the command line, honoring unknown() and
  // number conversion, and applies it to every alias.
  const setArg = (key, val, arg) => {
    if (unknown && !argDefined(key, arg) && unknown(arg) === false) return;
    const value = !strAny(key) && isNumber(val) ? Number(val) : val;
    setKey(key, value);
    for (const x of aliases[key] || []) setKey(x, value);
  };

  // Option with no attached value: takes the next word when the rules allow.
  const takeNext = (key, arg, i, isBool, noEmpty) => {
    const next = args[i + 1];
    if (isBool) {
      if (next === 'true' || next === 'false') {
        setArg(key, next === 'true', arg);
        return i + 1;
      }
      setArg(key, strAny(key) ? '' : true, arg);
      return i;
    }
    if (next !== undefined && !(noEmpty && next === '') && !isOptionLike(next)) {
      setArg(key, next, arg);
      return i + 1;
    }
    setArg(key, strAny(key) ? '' : true, arg);
    return i;
  };

  // Single-dash group such as -abc, -n5, -b=, -a/b.
  const group = (arg, i) => {
    const g = arg.slice(1);
    for (let j = 0; j < g.length; j++) {
      const ch = g[j];
      if (j === g.length - 1) return takeNext(ch, arg, i, boolAny(ch), true);
      const rest = g.slice(j + 1);
      const letter = /[A-Za-z]/.test(ch);
      let val;
      if (rest === '-') val = '-';
      else if (letter && rest[0] === '=') val = rest.slice(1);
      else if (letter && /\d\.?$/.test(rest)) val = rest;
      else if (rest.length > 1 && /^[^A-Za-z0-9_]/.test(rest)) val = rest;
      if (val !== undefined) {
        setArg(ch, val, arg);
        return i;
      }
      setArg(ch, strAny(ch) ? '' : true, arg);
    }
    return i;
  };

  // Starting values for boolean options (and their aliases).
  const conv = (v, name) => {
    if (strAny(name)) return v;
    if (isNumber(v)) return Number(v);
    if (Array.isArray(v) && v.length === 1 && isNumber(v[0])) return Number(v[0]);
    return v;
  };
  for (const k of boolSet) {
    if (k === '_') continue;
    const start = hasOwn(defaults, k) ? defaults[k] : false;
    for (const x of [k, ...(aliases[k] || [])]) {
      setKey(x, conv(start, x));
    }
  }

  // Main parse loop.
  let dashAt = -1;
  let stopAt = -1;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--') {
      dashAt = i;
      break;
    }

    if (arg.startsWith('--=')) {
      if (arg.indexOf('=', 3) !== -1) {
        throw new Error(`Invalid option: ${arg}`);
      }
      const key = arg.slice(2);
      i = takeNext(key, arg, i, boolAll || boolAny(key), false);
    } else if (arg.startsWith('--') && arg.indexOf('=') > 2) {
      const eq = arg.indexOf('=');
      const key = arg.slice(2, eq);
      let val = arg.slice(eq + 1);
      if (boolSet.has(key)) val = val !== 'false';
      setArg(key, val, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2);
      i = takeNext(key, arg, i, boolAll || boolAny(key), false);
    } else if (/^-[^-]/.test(arg)) {
      i = group(arg, i);
    } else {
      if (!unknown || unknown(arg) !== false) {
        pushUnderscore(strAny('_') || !isNumber(arg) ? arg : Number(arg));
      }
      if (stopEarly) {
        stopAt = i;
        break;
      }
    }
  }

  // Words that were not parsed: after "--", or after a stopEarly word.
  let from = -1;
  let dest = false;
  if (dashAt !== -1) {
    dest = true;
    from = dashAt + 1;
  } else if (stopAt !== -1) {
    from = stopAt + 1;
  }
  for (let j = from; from !== -1 && j < args.length; j++) {
    const w = args[j];
    if (!dest && w === '--') {
      dest = true;
      continue;
    }
    if (dest && dashArr) argv['--'].push(w);
    else pushUnderscore(w);
  }

  // Defaults fill in anything still missing; aliases always receive them.
  for (const key of Object.keys(defaults)) {
    if (hasKey(key)) continue;
    setKey(key, defaults[key]);
    for (const x of aliases[key] || []) setKey(x, defaults[key]);
  }

  return argv;
}
```