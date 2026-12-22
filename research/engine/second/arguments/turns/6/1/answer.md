```javascript
// Command-line argument parser (minimist-style), ES module, Node.js built-ins only.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isBuiltinName = (key) => key in Object.prototype;
const isProtoName = (key) => key === '__proto__' || key === 'constructor';
const isNumeric = (s) => typeof s === 'string' && (NUMBER_RE.test(s) || HEX_RE.test(s));
const looksNumeric = (v) => typeof v === 'number' || isNumeric(v);

// Accepts undefined, a string, an array of strings, or a boolean (ignored).
function toList(x) {
  if (x === undefined || x === null || typeof x === 'boolean') return [];
  return [].concat(x).filter((v) => typeof v === 'string');
}

// Reads a dotted path using own properties only.
function getPath(obj, keys) {
  let o = obj;
  for (const k of keys) {
    if (o === null || typeof o !== 'object' || !hasOwn(o, k)) return undefined;
    o = o[k];
  }
  return o;
}

export default function parse(args, opts) {
  opts = opts || {};

  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const allBools = opts.boolean === true;
  const boolListed = new Set(allBools ? [] : toList(opts.boolean));
  const stopEarly = opts.stopEarly === true;
  const dashDashSetting = opts['--'] === true;
  const defaults = opts.default || {};

  // ---- aliases: each entry links its names; later entries overwrite earlier links ----
  const aliasOf = new Map();
  const aliasSpec = opts.alias || {};
  for (const key of Object.keys(aliasSpec)) {
    const group = [key, ...toList(aliasSpec[key])];
    group.forEach((name, i) => {
      aliasOf.set(name, group.filter((_, j) => j !== i));
    });
  }
  const aliasesOf = (name) => aliasOf.get(name) || [];

  // ---- type sets (aliases of a listed name inherit its type) ----
  const strings = new Set();
  for (const s of toList(opts.string)) {
    strings.add(s);
    for (const a of aliasesOf(s)) strings.add(a);
  }

  const boolAny = new Set();
  for (const b of boolListed) {
    boolAny.add(b);
    for (const a of aliasesOf(b)) boolAny.add(a);
  }

  const isKnown = (name, noEqBool) =>
    strings.has(name) ||
    boolAny.has(name) ||
    aliasOf.has(name) ||
    (allBools && noEqBool);

  // ---- storage ----
  const argv = { _: [] };

  function setKey(keys, value) {
    let o = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (isBuiltinName(k)) {
        if (isProtoName(k)) return; // parents already created; no value set
        throw new Error(`Option name part "${k}" is reserved`);
      }
      let cur = hasOwn(o, k) ? o[k] : undefined;
      if (cur === undefined) {
        cur = {};
        o[k] = cur;
      } else if (cur === null || typeof cur !== 'object') {
        throw new Error(`Cannot set "${keys.join('.')}": "${k}" already holds a non-object value`);
      }
      o = cur;
    }

    const last = keys[keys.length - 1];
    if (isBuiltinName(last)) {
      if (keys.length > 1 && isProtoName(last)) return;
      throw new Error(`Option name "${keys.join('.')}" is reserved`);
    }

    const cur = hasOwn(o, last) ? o[last] : undefined;
    if (cur === undefined || boolListed.has(last) || typeof cur === 'boolean') {
      o[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      o[last] = [cur, value];
    }
  }

  const store = (name, value) => setKey(name.split('.'), value);

  // Stores a value under a name and its aliases.
  // convertValues: turn numeric text into numbers unless the name is a string option.
  function setName(name, raw, convertValues = true) {
    const conv = (n) =>
      convertValues && typeof raw === 'string' && !strings.has(n) && isNumeric(raw)
        ? Number(raw)
        : raw;
    store(name, conv(name));
    for (const a of aliasesOf(name)) store(a, conv(a));
  }

  function setArg(name, raw, arg, noEqBool) {
    if (arg !== undefined && unknownFn && !isKnown(name, noEqBool)) {
      if (unknownFn(arg) === false) return;
    }
    setName(name, raw);
  }

  function pushPositional(value) {
    if (!Array.isArray(argv._)) {
      throw new Error('Cannot add words to "_": it was replaced by a non-array value');
    }
    argv._.push(value);
  }

  function positional(word) {
    if (unknownFn && unknownFn(word) === false) return;
    pushPositional(strings.has('_') ? word : isNumeric(word) ? Number(word) : word);
  }

  // ---- starting values for boolean options ----
  for (const name of boolListed) {
    let v = hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    if (!strings.has(name)) {
      if (looksNumeric(v)) {
        v = Number(v);
      } else if (Array.isArray(v) && v.length === 1 && looksNumeric(v[0])) {
        v = Number(v[0]);
      }
    }
    store(name, v);
    for (const a of aliasesOf(name)) store(a, v);
  }

  // ---- split off the words after the first "--" ----
  const dd = args.indexOf('--');
  const pre = dd === -1 ? args : args.slice(0, dd);
  const post = dd === -1 ? [] : args.slice(dd + 1);

  // ---- option handlers ----
  function longNoValue(name, arg, i) {
    const next = pre[i + 1];
    const isBool = allBools || boolAny.has(name);
    let value;
    let consumed = 0;

    if (isBool) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        consumed = 1;
      } else {
        value = strings.has(name) ? '' : true;
      }
    } else if (next !== undefined && !/^--?[^-]/.test(next)) {
      value = next;
      consumed = 1;
    } else {
      value = strings.has(name) ? '' : true;
    }

    setArg(name, value, arg, true);
    return i + consumed;
  }

  function longOption(arg, i) {
    const m = /^--([^=]+)=([\s\S]*)$/.exec(arg);
    if (m) {
      const name = m[1];
      const text = m[2];
      setArg(name, boolListed.has(name) ? text !== 'false' : text, arg, false);
      return i;
    }

    if (arg.startsWith('--=')) {
      const body = arg.slice(2);
      if (body.indexOf('=', 1) !== -1) {
        throw new Error(`Malformed option "${arg}": more than one "="`);
      }
      return longNoValue(body, arg, i);
    }

    if (/^--no-./.test(arg)) {
      setArg(arg.slice(5), false, arg, true);
      return i;
    }

    return longNoValue(arg.slice(2), arg, i);
  }

  function shortGroup(arg, i) {
    const s = arg.slice(1);
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      const rest = s.slice(j + 1);
      const isLetter = /^[A-Za-z]$/.test(c);

      if (isLetter && rest[0] === '=') {
        setArg(c, rest.slice(1), arg, false);
        return i;
      }
      if (isLetter && /\d\.?$/.test(rest)) {
        setArg(c, rest, arg, false);
        return i;
      }
      if (rest === '-' || (rest.length > 1 && !/^[A-Za-z0-9_]/.test(rest))) {
        setArg(c, rest, arg, false);
        return i;
      }

      if (j < s.length - 1) {
        setArg(c, strings.has(c) ? '' : true, arg, false);
        continue;
      }

      // Last character of the group may take the next word.
      const next = pre[i + 1];
      let value;
      let consumed = 0;
      if (boolAny.has(c)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          consumed = 1;
        } else {
          value = strings.has(c) ? '' : true;
        }
      } else if (next !== undefined && next !== '' && !/^--?[^-]/.test(next)) {
        value = next;
        consumed = 1;
      } else {
        value = strings.has(c) ? '' : true;
      }
      setArg(c, value, arg, false);
      return i + consumed;
    }
    return i;
  }

  // ---- main loop over the words before "--" ----
  for (let i = 0; i < pre.length; i++) {
    const arg = pre[i];

    if (arg.startsWith('--')) {
      i = longOption(arg, i);
    } else if (arg.length > 1 && arg[0] === '-') {
      i = shortGroup(arg, i);
    } else {
      positional(arg);
      if (stopEarly) {
        for (const word of pre.slice(i + 1)) pushPositional(word);
        break;
      }
    }
  }

  // ---- words after "--" are never parsed ----
  if (dashDashSetting) {
    argv['--'] = post.slice();
  } else {
    for (const word of post) pushPositional(word);
  }

  // ---- defaults fill in anything still missing ----
  for (const name of Object.keys(defaults)) {
    if (getPath(argv, name.split('.')) === undefined) {
      setName(name, defaults[name], false);
    }
  }

  return argv;
}
```