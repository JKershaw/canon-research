```javascript
// parse.js — command-line argument parser (ES module, Node.js built-ins only)

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const BLOCKED = new Set(['__proto__', 'constructor']);

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const toList = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.map(String) : []);

function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (isPlainObject(v)) {
    return Object.fromEntries(Object.keys(v).map((k) => [k, clone(v[k])]));
  }
  return v;
}

function convert(text, asString) {
  if (asString) return text;
  if (NUMBER.test(text) || HEX.test(text)) return Number(text);
  return text;
}

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  const list = Array.from(args, String);
  const defaults = opts.default || {};
  const stringSet = new Set(toList(opts.string));
  const boolAll = opts.boolean === true;
  const boolSet = new Set(typeof opts.boolean === 'boolean' ? [] : toList(opts.boolean));
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const dashDashSetting = opts['--'] === true;

  // Alias graph: names connected by alias entries form one group.
  const adj = new Map();
  const addEdge = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const [name, targets] of Object.entries(opts.alias || {})) {
    for (const t of toList(targets)) addEdge(name, t);
  }

  const groupCache = new Map();
  function group(name) {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      const n = queue.pop();
      for (const m of adj.get(n) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          queue.push(m);
        }
      }
    }
    const out = [...seen];
    groupCache.set(name, out);
    return out;
  }

  const isBool = (name) => group(name).some((n) => boolSet.has(n));
  const isString = (name) => group(name).some((n) => stringSet.has(n));

  const known = new Set([...stringSet, ...boolSet, ...adj.keys()]);

  const result = {};

  // Path helpers (dotted names create nested objects).
  const parts = (name) => name.split('.');
  const blocked = (ps) => ps.some((p) => BLOCKED.has(p));

  function slot(root, ps) {
    let o = root;
    for (let j = 0; j < ps.length - 1; j++) {
      if (!isPlainObject(o[ps[j]])) o[ps[j]] = {};
      o = o[ps[j]];
    }
    return o;
  }

  function has(ps) {
    let o = result;
    for (const p of ps) {
      if (!isPlainObject(o) || !hasOwn(o, p)) return false;
      o = o[p];
    }
    return true;
  }

  // Overwrite the value under every name in the group.
  function assign(name, value) {
    for (const n of group(name)) {
      const ps = parts(n);
      if (blocked(ps)) continue;
      slot(result, ps)[ps[ps.length - 1]] = clone(value);
    }
  }

  // Set a value from the command line, collecting repeats.
  function store(name, value) {
    const replaceAll = isBool(name);
    for (const n of group(name)) {
      const ps = parts(n);
      if (blocked(ps)) continue;
      const o = slot(result, ps);
      const k = ps[ps.length - 1];
      if (!hasOwn(o, k) || o[k] === undefined || replaceAll || typeof o[k] === 'boolean') {
        o[k] = value;
      } else if (Array.isArray(o[k])) {
        o[k].push(value);
      } else {
        o[k] = [o[k], value];
      }
    }
  }

  const rejects = (arg) => unknownFn !== null && unknownFn(arg) === false;
  const canBool = (w) => w === 'true' || w === 'false';
  const canNext = (w, dashed) =>
    w !== undefined && w !== '--' && !/^--?[^-]/.test(w) && (dashed || w !== '');

  // Preset boolean options before reading any words.
  for (const b of boolSet) {
    const v = hasOwn(defaults, b) ? defaults[b] : false;
    assign(b, v);
  }

  function longOpt(arg, i) {
    const body = arg.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      const keep = known.has(name) || !rejects(arg);
      const value = boolSet.has(name) ? text !== 'false' : convert(text, isString(name));
      if (keep) store(name, value);
      return i;
    }

    if (body.startsWith('no-') && body.length > 3) {
      const name = body.slice(3);
      const keep = boolAll || known.has(name) || !rejects(arg);
      if (keep) store(name, false);
      return i;
    }

    const name = body;
    const keep = boolAll || known.has(name) || !rejects(arg);
    const boolish = boolAll || isBool(name);
    const next = list[i + 1];
    let value;
    if (boolish && canBool(next)) {
      value = next === 'true';
      i++;
    } else if (boolish) {
      value = !isBool(name) && isString(name) ? '' : true;
    } else if (canNext(next, true)) {
      value = convert(next, isString(name));
      i++;
    } else {
      value = isString(name) ? '' : true;
    }
    if (keep) store(name, value);
    return i;
  }

  function shortGroup(arg, i) {
    const chars = Array.from(arg.slice(1));
    const last = chars.length - 1;

    for (let k = 0; k <= last; k++) {
      const c = chars[k];
      const rest = chars.slice(k + 1).join('');
      const keep = known.has(c) || !rejects(arg);

      if (k < last) {
        const letter = /[A-Za-z]/.test(c);
        const takesRest =
          (letter && rest[0] === '=') ||
          (letter && /\d\.?$/.test(rest)) ||
          rest === '-' ||
          (!/[A-Za-z0-9_]/.test(chars[k + 1]) && k + 1 !== last);

        if (takesRest) {
          const text = letter && rest[0] === '=' ? rest.slice(1) : rest;
          if (keep) store(c, convert(text, isString(c)));
          return i;
        }
        if (keep) store(c, isString(c) && !isBool(c) ? '' : true);
        continue;
      }

      // Last character of the group: may take the next word.
      const next = list[i + 1];
      let value;
      if (isBool(c)) {
        if (canBool(next)) {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (canNext(next, false)) {
        value = convert(next, isString(c));
        i++;
      } else {
        value = isString(c) ? '' : true;
      }
      if (keep) store(c, value);
    }
    return i;
  }

  // Main scan.
  const positional = [];
  let stopped = false;
  let i = 0;
  for (; i < list.length; i++) {
    const arg = list[i];

    if (arg === '--') break;

    if (stopped) {
      positional.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      i = longOpt(arg, i);
    } else if (arg.length > 1 && arg[0] === '-') {
      i = shortGroup(arg, i);
    } else {
      if (!rejects(arg)) positional.push(convert(arg, stringSet.has('_')));
      if (stopEarly) stopped = true;
    }
  }

  const tail = list.slice(i + 1);
  if (dashDashSetting) {
    result['--'] = tail;
  } else {
    positional.push(...tail);
  }
  result._ = positional;

  // Fill defaults for options that were not given.
  for (const [name, value] of Object.entries(defaults)) {
    if (group(name).some((n) => has(parts(n)))) continue;
    assign(name, value);
  }

  return result;
}
```