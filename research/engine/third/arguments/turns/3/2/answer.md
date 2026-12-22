```javascript
const NUMERIC = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;

const toList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const isOptionLike = (w) => /^--?[^-]/.test(w);
const takesNext = (w) => w !== undefined && w !== '--' && !isOptionLike(w);
const conv = (text, isStr) =>
  !isStr && (NUMERIC.test(text) || HEX.test(text)) ? Number(text) : text;
const isBadPath = (parts) => parts.includes('__proto__') || parts.includes('constructor');
const own = (o, p) => (Object.prototype.hasOwnProperty.call(o, p) ? o[p] : undefined);

function getPath(obj, name) {
  const parts = name.split('.');
  if (isBadPath(parts)) return undefined;
  let o = obj;
  for (const p of parts) {
    if (o === null || typeof o !== 'object') return undefined;
    o = own(o, p);
  }
  return o;
}

function setPath(obj, name, value) {
  const parts = name.split('.');
  if (isBadPath(parts)) return;
  let o = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    const cur = own(o, p);
    if (cur === null || typeof cur !== 'object') o[p] = {};
    o = o[p];
  }
  o[parts[parts.length - 1]] = value;
}

export default function parse(args, opts) {
  opts = opts || {};
  const list = Array.from(args || [], (a) => String(a));
  const boolAll = opts.boolean === true;
  const strings = new Set(toList(opts.string).filter((s) => typeof s === 'string'));
  const bools = new Set(toList(opts.boolean).filter((s) => typeof s === 'string'));
  const stopEarly = !!opts.stopEarly;
  const plainStr = strings.has('_');
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  // Alias groups (union-find over names).
  const parent = new Map();
  const aliasNames = new Set();
  const root = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r);
    return r;
  };
  for (const [key, val] of Object.entries(opts.alias || {})) {
    for (const a of toList(val).map(String)) {
      aliasNames.add(key);
      aliasNames.add(a);
      parent.set(root(key), root(a));
    }
  }
  const groups = new Map();
  for (const n of aliasNames) {
    const r = root(n);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(n);
  }
  const groupOf = (n) => (aliasNames.has(n) ? groups.get(root(n)) : [n]);

  const isStr = (n) => groupOf(n).some((x) => strings.has(x));
  const isBool = (n) => groupOf(n).some((x) => bools.has(x));
  const known = (n, dashNoEq) =>
    (dashNoEq && boolAll) || strings.has(n) || bools.has(n) || aliasNames.has(n);
  const reject = (arg, n, dashNoEq) =>
    unknown !== null && !known(n, dashNoEq) && unknown(arg) === false;

  const assign = (out, name, value, boolish) => {
    let v = value;
    const cur = getPath(out, name);
    if (cur !== undefined) {
      if (boolish || typeof cur === 'boolean') v = value;
      else if (Array.isArray(cur)) v = [...cur, value];
      else v = [cur, value];
    }
    for (const n of groupOf(name)) setPath(out, n, v);
  };

  const out = { _: [] };
  const dashRest = [];
  let afterDash = false;
  let stopped = false;

  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    if (afterDash) {
      dashRest.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDash = true;
      continue;
    }
    if (stopped) {
      out._.push(arg);
      continue;
    }

    // --name=value, --no-name, --name
    if (arg.length > 2 && arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const name = arg.slice(2, eq);
        if (reject(arg, name, false)) continue;
        const text = arg.slice(eq + 1);
        const value = bools.has(name) ? text !== 'false' : conv(text, isStr(name));
        assign(out, name, value, isBool(name));
        continue;
      }

      if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        if (reject(arg, name, true)) continue;
        assign(out, name, false, isBool(name));
        continue;
      }

      const name = arg.slice(2);
      const b = isBool(name);
      const s = isStr(name);
      const next = list[i + 1];
      let value;
      let used = 0;
      if (b || boolAll) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          used = 1;
        } else {
          value = s && !b ? '' : true;
        }
      } else if (takesNext(next)) {
        value = conv(next, s);
        used = 1;
      } else {
        value = s ? '' : true;
      }
      if (!reject(arg, name, true)) assign(out, name, value, b);
      i += used;
      continue;
    }

    // Single-dash group: -abc, -n5, -a=1, -5, -a/b
    if (/^-[^-]/.test(arg)) {
      const g = arg.slice(1);
      let skip = 0;
      let stopGroup = false;
      for (let k = 0; k < g.length && !stopGroup; k++) {
        const c = g[k];
        const restS = g.slice(k + 1);
        const last = k === g.length - 1;
        const s = isStr(c);
        const b = isBool(c);
        const letter = /[A-Za-z]/.test(c);
        let value;
        let endGroup = false;
        let used = 0;

        if (!last && letter && restS.startsWith('=')) {
          value = conv(restS.slice(1), s);
          endGroup = true;
        } else if (!last && letter && /\d\.?$/.test(restS)) {
          value = conv(restS, s);
          endGroup = true;
        } else if (!last && restS === '-') {
          value = '-';
          endGroup = true;
        } else if (!last && !/[A-Za-z0-9_]/.test(g[k + 1]) && k + 1 < g.length - 1) {
          value = conv(restS, s);
          endGroup = true;
        } else if (!last) {
          value = s && !b ? '' : true;
        } else {
          const next = list[i + 1];
          if (b) {
            if (next === 'true' || next === 'false') {
              value = next === 'true';
              used = 1;
            } else {
              value = true;
            }
          } else if (next !== undefined && next !== '' && takesNext(next)) {
            value = conv(next, s);
            used = 1;
          } else {
            value = s ? '' : true;
          }
        }

        if (endGroup) stopGroup = true;
        if (!reject(arg, c, false)) assign(out, c, value, b);
        skip += used;
      }
      i += skip;
      continue;
    }

    // Plain word
    const keep = unknown === null || unknown(arg) !== false;
    if (keep) out._.push(conv(arg, plainStr));
    if (stopEarly) stopped = true;
  }

  if (opts['--']) out['--'] = dashRest;
  else out._.push(...dashRest);

  // Defaults fill in options that were not given.
  const defaults = opts.default || {};
  for (const [k, v] of Object.entries(defaults)) {
    const grp = groupOf(k);
    if (grp.some((n) => getPath(out, n) !== undefined)) continue;
    if (grp.some((n) => bools.has(n)) && !bools.has(k)) continue;
    for (const n of grp) setPath(out, n, v);
  }

  // Boolean options not given are false.
  for (const b of bools) {
    const grp = groupOf(b);
    if (grp.some((n) => getPath(out, n) !== undefined)) continue;
    for (const n of grp) setPath(out, n, false);
  }

  return out;
}
```