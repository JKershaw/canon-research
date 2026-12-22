```javascript
// parse(args, opts) -> object
// Turns command-line words into an object. Behaviour follows the rules in the
// module spec: dotted names nest, aliases mirror each other, booleans and
// strings are typed, and unknown() can filter any word or option.

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const FORBIDDEN = k => k === '__proto__' || k === 'constructor';
const DEC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const isNumeric = v =>
  typeof v === 'number' || (typeof v === 'string' && (DEC.test(v) || HEX.test(v)));

const getPath = (obj, keys) => {
  let o = obj;
  for (const k of keys) {
    if (o === null || typeof o !== 'object' || !hasOwn(o, k)) return undefined;
    o = o[k];
  }
  return o;
};

export default function parse(args, opts) {
  const o = opts || {};
  const list = v => (v == null || typeof v === 'boolean' ? [] : [].concat(v));

  const boolAll = o.boolean === true;
  const boolListed = new Set(list(o.boolean));
  const strListed = new Set(list(o.string));

  // Alias groups: each name maps to the last group that mentions it.
  const aliasGroups = new Map();
  for (const [key, val] of Object.entries(o.alias || {})) {
    const group = [key, ...list(val)];
    for (const name of group) aliasGroups.set(name, group);
  }
  const targetsOf = name => {
    const group = aliasGroups.get(name);
    if (!group) return [];
    const t = group.slice();
    t.splice(t.indexOf(name), 1); // a self-alias keeps one copy, so it sets twice
    return t;
  };
  const expand = set => {
    const out = new Set(set);
    for (const n of set) for (const t of targetsOf(n)) out.add(t);
    return out;
  };
  const strSet = expand(strListed);
  const boolSet = expand(boolListed);

  const defs = o.default || {};
  const defOf = name => (hasOwn(defs, name) ? defs[name] : undefined);
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const argv = { _: [] };

  const checkName = name => {
    if (!name.includes('.') && name in Object.prototype) {
      throw new TypeError(`Option name "${name}" is reserved`);
    }
  };

  // Walk to the parent of the last key, creating empty objects on the way.
  // Returns null when a forbidden part stops the walk.
  const walk = keys => {
    let cur = argv;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (FORBIDDEN(k)) return null;
      if (!hasOwn(cur, k)) cur[k] = {};
      else if (cur[k] === null || typeof cur[k] !== 'object') {
        throw new TypeError(
          `Cannot set "${keys.join('.')}": "${keys.slice(0, i + 1).join('.')}" is not an object`
        );
      }
      cur = cur[k];
    }
    return cur;
  };

  const pushPositional = v => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('Cannot add ordinary words: "_" is not an array');
    }
    argv._.push(v);
  };

  // Overwrite, used for the starting values of boolean options.
  const setStart = (name, value) => {
    checkName(name);
    const keys = name.split('.');
    if (keys.length === 1) {
      argv[name] = value;
      return;
    }
    const parent = walk(keys);
    const last = keys[keys.length - 1];
    if (parent && !FORBIDDEN(last)) parent[last] = value;
  };

  // Given-once or given-again semantics: repeats collect into an array.
  const assign = (name, value) => {
    checkName(name);
    const keys = name.split('.');
    if (keys.length === 1 && name === '_') {
      pushPositional(value);
      return;
    }
    const parent = walk(keys);
    const last = keys[keys.length - 1];
    if (!parent || FORBIDDEN(last)) return;
    const cur = hasOwn(parent, last) ? parent[last] : undefined;
    if (cur === undefined || boolSet.has(last) || cur === true || cur === false) {
      parent[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      parent[last] = [cur, value];
    }
  };

  const shape = (name, raw) => (strSet.has(name) || !isNumeric(raw) ? raw : Number(raw));

  const isDefined = (key, arg) =>
    (boolAll && /^--[^=]+$/.test(arg)) ||
    strSet.has(key) ||
    boolSet.has(key) ||
    aliasGroups.has(key);

  const setOpt = (name, value, arg) => {
    if (unknown && !isDefined(name, arg) && unknown(arg) === false) return;
    assign(name, value);
    for (const t of targetsOf(name)) assign(t, value);
  };

  // Starting values for boolean options, applied before any argument is read.
  const startConv = v => {
    if (typeof v === 'string' && isNumeric(v)) return Number(v);
    if (Array.isArray(v) && v.length === 1 && isNumeric(v[0])) return Number(v[0]);
    return v;
  };
  for (const name of boolListed) {
    let v = defOf(name);
    if (v === undefined) v = false;
    if (name !== '_' && !strSet.has(name)) v = startConv(v);
    for (const n of [name, ...targetsOf(name)]) setStart(n, v);
  }

  // --name [value]
  const longOption = (name, arg, i) => {
    const next = args[i + 1];
    let value;
    let used = false;
    if (next !== undefined && !/^--?[^-]/.test(next) && !boolSet.has(name) && !boolAll) {
      value = shape(name, next);
      used = true;
    } else if (next === 'true' || next === 'false') {
      value = next === 'true';
      used = true;
    } else {
      value = strSet.has(name) ? '' : true;
    }
    setOpt(name, value, arg);
    return used ? i + 1 : i;
  };

  // -abc
  const shortGroup = (arg, i) => {
    const body = arg.slice(1);
    for (let j = 0; j < body.length; j++) {
      const c = body[j];
      const rest = body.slice(j + 1);
      if (/[A-Za-z]/.test(c) && (rest[0] === '=' || /\d\.?$/.test(rest))) {
        setOpt(c, shape(c, rest[0] === '=' ? rest.slice(1) : rest), arg);
        return i;
      }
      if (rest === '-' || (rest.length > 1 && /^[^A-Za-z0-9_]/.test(rest))) {
        setOpt(c, shape(c, rest), arg);
        return i;
      }
      if (j < body.length - 1) {
        setOpt(c, strSet.has(c) ? '' : true, arg);
        continue;
      }
      const next = args[i + 1];
      if (next !== undefined && next !== '' && !/^--?[^-]/.test(next) && !boolSet.has(c)) {
        setOpt(c, shape(c, next), arg);
        return i + 1;
      }
      if ((next === 'true' || next === 'false') && boolSet.has(c)) {
        setOpt(c, next === 'true', arg);
        return i + 1;
      }
      setOpt(c, strSet.has(c) ? '' : true, arg);
    }
    return i;
  };

  const dashWords = [];
  let inDash = false;
  let stopped = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (inDash) {
      dashWords.push(arg);
      continue;
    }
    if (stopped) {
      if (arg === '--') inDash = true;
      else pushPositional(arg);
      continue;
    }
    if (arg === '--') {
      inDash = true;
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      if (body[0] === '=') {
        if (body.indexOf('=', 1) !== -1) {
          throw new SyntaxError(`Malformed option: ${arg}`);
        }
        i = longOption(body, arg, i);
      } else if (body.includes('=')) {
        const eq = body.indexOf('=');
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        setOpt(name, boolListed.has(name) ? raw !== 'false' : shape(name, raw), arg);
      } else if (body.startsWith('no-') && body.length > 3) {
        setOpt(body.slice(3), false, arg);
      } else {
        i = longOption(body, arg, i);
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      i = shortGroup(arg, i);
    } else {
      if (!unknown || unknown(arg) !== false) pushPositional(shape('_', arg));
      if (o.stopEarly) stopped = true;
    }
  }

  if (o['--']) argv['--'] = dashWords;
  else for (const w of dashWords) pushPositional(w);

  // Defaults fill in only where nothing was given.
  for (const name of Object.keys(defs)) {
    const v = defs[name];
    if (v === undefined || getPath(argv, name.split('.')) !== undefined) continue;
    assign(name, v);
    for (const t of targetsOf(name)) assign(t, v);
  }

  return argv;
}
```