```javascript
// Command-line argument parser. Follows the rules in the spec:
// --name=value, --no-name, grouped short flags, aliases, defaults,
// stopEarly, the "--" separator, and an unknown() filter.

const DECIMAL = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Accepts a string, an array of strings, or anything else (ignored).
const names = (x) => [].concat(x ?? []).filter((s) => typeof s === 'string' && s !== '');

function isNumber(x) {
  if (typeof x === 'number') return true;
  return typeof x === 'string' && (DECIMAL.test(x) || HEX.test(x));
}

// Reads a dotted path using own properties only.
function getPath(root, name) {
  let o = root;
  for (const key of name.split('.')) {
    if (o === null || typeof o !== 'object' || !hasOwn(o, key)) return undefined;
    o = o[key];
  }
  return o;
}

export default function parse(args = [], opts = {}) {
  const options = opts ?? {};
  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const allBool = options.boolean === true;
  const boolListed = new Set(names(options.boolean));
  const stringListed = new Set(names(options.string));
  const defaults = options.default ?? {};

  // Alias groups: each entry links all its names. A name's partners come from
  // the last entry that mentions it. A name listed as its own alias appears
  // twice in its partner list, so it receives each value twice.
  const aliasMap = new Map();
  for (const key of Object.keys(options.alias ?? {})) {
    const group = [key, ...names(options.alias[key])];
    group.forEach((name, idx) => {
      aliasMap.set(name, group.filter((_, j) => j !== idx));
    });
  }

  // Option lists expanded by one step through aliases.
  const expand = (listed) => {
    const out = new Set(listed);
    for (const n of listed) for (const a of aliasMap.get(n) ?? []) out.add(a);
    return out;
  };
  const boolEff = expand(boolListed);
  const strEff = expand(stringListed);
  const isStr = (n) => strEff.has(n);
  const isBoolish = (n) => boolEff.has(n);

  // Known options are the ones named in string, boolean or alias. With
  // boolean: true, a plain --name (no "=") is known too.
  const isKnown = (name, arg) =>
    stringListed.has(name) ||
    boolListed.has(name) ||
    aliasMap.has(name) ||
    (allBool && arg.startsWith('--') && !/^--[^=]+=/.test(arg));

  const argv = { _: [] };

  const pushUnderscore = (value) => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('cannot add to "_": it is not an array');
    }
    argv._.push(value);
  };

  // Sets a (possibly dotted) name. A repeated name collects values into an array.
  const assignPath = (name, value) => {
    const keys = name.split('.');
    if (keys.length === 1) {
      if (name === '_') return pushUnderscore(value);
      if (name in Object.prototype) throw new Error(`invalid option name: ${name}`);
    }

    let o = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i];
      if (key === '__proto__' || key === 'constructor') return; // earlier parts already exist
      if (!hasOwn(o, key) || o[key] === undefined) {
        o[key] = {};
      } else if (o[key] === null || typeof o[key] !== 'object') {
        throw new Error(`cannot set "${name}": "${key}" holds a non-object value`);
      }
      o = o[key];
    }

    const last = keys[keys.length - 1];
    if (last === '__proto__' || last === 'constructor') return;

    const cur = hasOwn(o, last) ? o[last] : undefined;
    const replace = boolListed.has(last) || cur === true || cur === false;
    if (cur === undefined || replace) o[last] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else o[last] = [cur, value];
  };

  // Sets a name and then each of its alias partners.
  const assignAll = (name, value) => {
    assignPath(name, value);
    for (const partner of aliasMap.get(name) ?? []) assignPath(partner, value);
  };

  // Applies unknown() filtering, then numeric conversion (unless string), then assigns.
  const setOpt = (name, value, arg) => {
    if (!isKnown(name, arg) && unknownFn && unknownFn(arg) === false) return;
    const v = typeof value === 'string' && !isStr(name) && isNumber(value) ? Number(value) : value;
    assignAll(name, v);
  };

  const convertWord = (w) => (!stringListed.has('_') && isNumber(w) ? Number(w) : w);

  // Starting value for a boolean option: its default (or false), with numeric
  // conversion unless it is a string option.
  const startValue = (name, raw) => {
    if (isStr(name)) return raw;
    if (isNumber(raw)) return Number(raw);
    if (Array.isArray(raw) && raw.length === 1 && isNumber(raw[0])) return Number(raw[0]);
    return raw;
  };

  const initName = (name, value) => {
    if (name === '_') {
      argv._ = value;
      return;
    }
    if (getPath(argv, name) !== undefined) return;
    assignPath(name, value);
  };

  // Split at the first "--". Words after it are never parsed.
  const sep = args.indexOf('--');
  const pre = sep === -1 ? args : args.slice(0, sep);
  const post = sep === -1 ? [] : args.slice(sep + 1);

  // Starting values for boolean options and their aliases.
  const initialized = new Set();
  for (const key of boolListed) {
    const raw = hasOwn(defaults, key) && defaults[key] !== undefined ? defaults[key] : false;
    const value = startValue(key, raw);
    for (const name of [key, ...(aliasMap.get(key) ?? [])]) {
      if (initialized.has(name)) continue;
      initialized.add(name);
      initName(name, value);
    }
  }

  // Long option "--name" with no "=": takes the next word per the rules.
  const takeLong = (name, arg, i) => {
    const next = pre[i + 1];
    const bool = allBool || isBoolish(name);
    if (!bool && next !== undefined && !/^(-|--)[^-]/.test(next)) {
      setOpt(name, next, arg);
      return i + 2;
    }
    if (bool && (next === 'true' || next === 'false')) {
      setOpt(name, next === 'true', arg);
      return i + 2;
    }
    setOpt(name, isStr(name) ? '' : true, arg);
    return i + 1;
  };

  // Single-dash group such as -abc, -n5, -b=, -a/b.
  const takeGroup = (arg, i) => {
    const chars = arg.slice(1);
    for (let j = 0; j < chars.length; j++) {
      const ch = chars[j];
      const tail = chars.slice(j + 1);
      const letter = /[A-Za-z]/.test(ch);

      if (letter && tail.startsWith('=')) {
        setOpt(ch, tail.slice(1), arg);
        return i + 1;
      }
      if (letter && /\d\.?$/.test(tail)) {
        setOpt(ch, tail, arg);
        return i + 1;
      }
      if (tail === '-' || (tail.length > 1 && /^[^A-Za-z0-9_]/.test(tail))) {
        setOpt(ch, tail, arg);
        return i + 1;
      }
      if (j < chars.length - 1) {
        setOpt(ch, isStr(ch) ? '' : true, arg);
        continue;
      }

      // Last letter in the group: may take the next word.
      const next = pre[i + 1];
      if (next !== undefined && next !== '' && !/^(-|--)[^-]/.test(next) && !isBoolish(ch)) {
        setOpt(ch, next, arg);
        return i + 2;
      }
      if (isBoolish(ch) && (next === 'true' || next === 'false')) {
        setOpt(ch, next === 'true', arg);
        return i + 2;
      }
      setOpt(ch, isStr(ch) ? '' : true, arg);
      return i + 1;
    }
    return i + 1;
  };

  let i = 0;
  while (i < pre.length) {
    const arg = pre[i];

    // Ordinary word (a lone "-" is one too).
    if (arg === '-' || !arg.startsWith('-')) {
      if (!unknownFn || unknownFn(arg) !== false) pushUnderscore(convertWord(arg));
      if (options.stopEarly) {
        for (const w of pre.slice(i + 1)) pushUnderscore(w);
        break;
      }
      i++;
      continue;
    }

    if (arg.startsWith('--=')) {
      // "--=..." is an option named by everything after "--", with no value attached.
      if (arg.slice(2).indexOf('=', 1) !== -1) {
        throw new Error(`invalid option: ${arg}`);
      }
      i = takeLong(arg.slice(2), arg, i);
    } else if (/^--[^=]+=/.test(arg)) {
      const eq = arg.indexOf('=');
      const name = arg.slice(2, eq);
      const raw = arg.slice(eq + 1);
      setOpt(name, boolListed.has(name) ? raw !== 'false' : raw, arg);
      i++;
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      setOpt(arg.slice(5), false, arg);
      i++;
    } else if (arg.startsWith('--') && arg.length > 2) {
      i = takeLong(arg.slice(2), arg, i);
    } else {
      i = takeGroup(arg, i);
    }
  }

  // Words after the first "--".
  if (options['--'] === true) {
    argv['--'] = post.slice();
  } else {
    for (const w of post) pushUnderscore(w);
  }

  // Defaults fill in only where nothing is present under the listed name.
  for (const key of Object.keys(defaults)) {
    const dv = defaults[key];
    if (dv === undefined || getPath(argv, key) !== undefined) continue;
    assignAll(key, dv);
  }

  return argv;
}
```