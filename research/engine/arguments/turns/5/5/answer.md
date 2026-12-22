```javascript
// Command-line argument parser (minimist-style), Node.js built-ins only.

const isNum = (s) =>
  /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/.test(s) || /^0[xX][0-9a-fA-F]+$/.test(s);
const isDigit = (c) => /[0-9]/.test(c);
// Punctuation in a single-dash group: anything other than a-z, 0-9 and underscore.
const isPunct = (c) => !/[a-z0-9_]/.test(c);
// A word that is read as an option rather than taken as a value.
const isOptionWord = (w) => /^--?[^-]/.test(w) || w === '--';
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const unsafe = (name) => name.split('.').some((p) => p === '__proto__' || p === 'constructor');

export default function parse(args, opts) {
  const o = opts || {};
  const input = Array.isArray(args) ? args.map(String) : [];

  const toList = (v) =>
    v === undefined || v === null || typeof v === 'boolean' ? [] : [].concat(v).map(String);

  const allBools = o.boolean === true;
  const boolList = allBools ? [] : toList(o.boolean);
  const strList = toList(o.string);
  const rawBools = new Set(boolList);
  const dashOn = o['--'] === true;

  // ---- Alias structure ----
  const aliasEntry = new Map();
  for (const k of Object.keys(o.alias || {})) aliasEntry.set(k, toList(o.alias[k]));
  const aliasKeys = [...aliasEntry.keys()];
  const aliasNames = new Set();
  for (const [k, vs] of aliasEntry) {
    aliasNames.add(k);
    for (const v of vs) aliasNames.add(v);
  }

  // Names that a typed name sets. An option's own entry decides; otherwise the
  // last alias key that lists the name supplies the group. No chaining.
  const cache = new Map();
  const groupOf = (name) => {
    if (cache.has(name)) return cache.get(name);
    let g;
    if (aliasEntry.has(name)) {
      g = [name, ...aliasEntry.get(name)];
    } else {
      let owner = null;
      for (const k of aliasKeys) if (aliasEntry.get(k).includes(name)) owner = k;
      g = owner === null ? [name] : [name, owner, ...aliasEntry.get(owner)];
    }
    g = [...new Set(g)];
    cache.set(name, g);
    return g;
  };

  // ---- Expanded option sets ----
  const strSet = new Set();
  for (const s of strList) for (const n of groupOf(s)) strSet.add(n);

  const boolSet = new Set();
  const boolSrc = new Map(); // member name -> boolean-listed name that decides its default
  for (const b of boolList) {
    for (const n of groupOf(b)) {
      boolSet.add(n);
      boolSrc.set(n, b); // later-listed names overwrite earlier ones
    }
  }

  // ---- Result and state ----
  const out = { _: [] };
  if (dashOn) out['--'] = [];
  const defaulted = new Set(); // full names whose current value came from defaults

  const conv = (text, key) => (strSet.has(key) || !isNum(text) ? text : Number(text));

  const accept = (name, arg) => {
    if (typeof o.unknown !== 'function') return true;
    if (strSet.has(name) || boolSet.has(name) || aliasNames.has(name)) return true;
    if (allBools && /^--[^=]+$/.test(arg)) return true;
    return o.unknown(arg) !== false;
  };

  const setDefault = (name, val) => {
    const parts = name.split('.');
    let obj = out;
    for (let p = 0; p < parts.length - 1; p++) {
      const k = parts[p];
      if (!hasOwn(obj, k)) obj[k] = {};
      else if (!isPlainObj(obj[k])) return;
      obj = obj[k];
    }
    obj[parts[parts.length - 1]] = val;
    defaulted.add(name);
  };

  const assign = (name, val) => {
    const parts = name.split('.');
    let obj = out;
    for (let p = 0; p < parts.length - 1; p++) {
      const k = parts[p];
      if (!hasOwn(obj, k)) obj[k] = {};
      else if (!isPlainObj(obj[k])) {
        throw new Error(`Cannot set nested option "${name}" over a plain value`);
      }
      obj = obj[k];
    }
    const last = parts[parts.length - 1];
    const cur = hasOwn(obj, last) ? obj[last] : undefined;
    if (cur === undefined || defaulted.has(name)) {
      obj[last] = val;
      defaulted.delete(name);
    } else if (boolSet.has(name) || typeof cur === 'boolean') {
      obj[last] = val;
    } else if (Array.isArray(cur)) {
      cur.push(val);
    } else {
      obj[last] = [cur, val];
    }
  };

  const setArg = (key, val) => {
    for (const n of groupOf(key)) {
      if (unsafe(n)) continue;
      if (n === '_') out._.push(val);
      else assign(n, val);
    }
  };

  // ---- Defaults ----
  const defaults = o.default || {};
  const filled = new Set();
  for (const k of Object.keys(defaults)) {
    for (const n of groupOf(k)) {
      if (boolSet.has(n) || filled.has(n) || n === '_' || unsafe(n)) continue;
      filled.add(n);
      setDefault(n, defaults[k]);
    }
  }
  for (const n of boolSet) {
    if (n === '_' || unsafe(n)) continue;
    const src = boolSrc.get(n);
    let v = false;
    if (src !== undefined && hasOwn(defaults, src)) {
      v = defaults[src];
      if (typeof v === 'string' && isNum(v)) v = Number(v);
    }
    setDefault(n, v);
  }

  // ---- Parsing ----
  let stopped = false;
  let dashSeen = false;
  let i = 0;

  for (; i < input.length; i++) {
    const arg = input[i];

    if (arg === '--') {
      dashSeen = true;
      break;
    }

    // Double-dash options.
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        if (accept(key, arg)) {
          setArg(key, rawBools.has(key) ? raw !== 'false' : conv(raw, key));
        }
        continue;
      }

      if (arg.length > 5 && arg.startsWith('--no-')) {
        const key = arg.slice(5);
        if (accept(key, arg)) setArg(key, false);
        continue;
      }

      const key = arg.slice(2);
      const next = input[i + 1];
      let val;
      let took = false;
      if (boolSet.has(key) || allBools) {
        if (next === 'true' || next === 'false') {
          val = next === 'true';
          took = true;
        } else {
          val = strSet.has(key) ? '' : true;
        }
      } else if (next !== undefined && !isOptionWord(next)) {
        val = conv(next, key);
        took = true;
      } else {
        val = strSet.has(key) ? '' : true;
      }
      if (took) i++;
      if (accept(key, arg)) setArg(key, val);
      continue;
    }

    // Single-dash groups.
    if (arg.length > 1 && arg[0] === '-') {
      const g = arg.slice(1);
      for (let j = 0; j < g.length; j++) {
        const c = g[j];
        const rest = g.slice(j + 1);

        if (rest.length === 0) {
          // Last letter: the only one that may take the next word.
          const next = input[i + 1];
          let val;
          let took = false;
          if (boolSet.has(c)) {
            if (next === 'true' || next === 'false') {
              val = next === 'true';
              took = true;
            } else {
              val = strSet.has(c) ? '' : true;
            }
          } else if (next !== undefined && next !== '' && !isOptionWord(next)) {
            val = conv(next, c);
            took = true;
          } else {
            val = strSet.has(c) ? '' : true;
          }
          if (took) i++;
          if (accept(c, arg)) setArg(c, val);
          break;
        }

        let attached = null;
        if (rest === '=') {
          attached = '';
        } else if (rest === '-') {
          attached = '-';
        } else if (rest.length === 1 && isPunct(rest)) {
          attached = null; // a lone final punctuation character is its own option
        } else if (isPunct(rest[0])) {
          attached = isDigit(c) ? rest : rest.replace(/^=/, '');
        } else if (!isDigit(c) && /[0-9]\.?$/.test(rest)) {
          attached = rest;
        }

        if (attached !== null) {
          if (accept(c, arg)) setArg(c, conv(attached, c));
          break;
        }

        if (accept(c, arg)) setArg(c, strSet.has(c) ? '' : true);
      }
      continue;
    }

    // Loose word.
    if (typeof o.unknown !== 'function' || o.unknown(arg) !== false) {
      out._.push(conv(arg, '_'));
    }
    if (o.stopEarly) {
      stopped = true;
      break;
    }
  }

  // ---- Tail handling ----
  // Words after a terminator are text. Only the first `--` is removed.
  const takeTail = (words, dash) => {
    for (const w of words) {
      if (!dash && w === '--') {
        dash = true;
        continue;
      }
      (dash && dashOn ? out['--'] : out._).push(w);
    }
  };

  if (dashSeen) takeTail(input.slice(i + 1), true);
  else if (stopped) takeTail(input.slice(i + 1), false);

  return out;
}
```