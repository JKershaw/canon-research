```javascript
// argparse.js — turn command-line words into an options object.
// Only Node.js built-ins are used (none are needed).

const LETTER = /\p{L}/u;
const DIGIT = /[0-9]/;
const DEC = /^-?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:e[-+]?[0-9]+)?$/; // small "e" only
const HEX = /^0[xX][0-9a-fA-F]+$/;                                  // no sign allowed
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Punctuation for grouped single-dash letters: anything that is not a letter,
// digit or underscore (so space counts, underscore does not).
const isPunct = (ch) => !(LETTER.test(ch) || DIGIT.test(ch) || ch === '_');

const toList = (v) =>
  v === undefined || v === null || v === false
    ? []
    : (Array.isArray(v) ? v : [v]).map(String);

// A word that can be taken as an option's value. Words starting with a dash
// followed by more text are options, except words starting with three dashes.
const isValueWord = (w) => w.startsWith('---') || !(w.length > 1 && w[0] === '-');

function convert(text, asString) {
  if (asString) return text;
  return HEX.test(text) || DEC.test(text) ? Number(text) : text;
}

export default function parse(args, opts) {
  const o = opts || {};
  const words = Array.isArray(args) ? args.map(String) : [];
  const n = words.length;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const rejected = (arg) => unknown !== null && unknown(arg) === false;

  // ---- Declarations -------------------------------------------------------
  const boolAll = o.boolean === true;
  const boolDecl = new Set(boolAll ? [] : toList(o.boolean));
  const strDecl = new Set(toList(o.string));

  // Aliases are directed and do not chain: setting `a` also sets each
  // target of `a`, and nothing further.
  const aliases = new Map();
  const reverse = new Map();
  for (const [key, val] of Object.entries(o.alias || {})) {
    const targets = toList(val);
    aliases.set(key, [...(aliases.get(key) || []), ...targets]);
    for (const t of targets) reverse.set(t, [...(reverse.get(t) || []), key]);
  }
  const targetsOf = (name) => aliases.get(name) || [];
  const reverseOf = (name) => reverse.get(name) || [];

  // Names that make an option "known" (defaults alone do not).
  const known = new Set([
    ...strDecl,
    ...boolDecl,
    ...aliases.keys(),
    ...[...aliases.values()].flat(),
  ]);

  // Names that inherit boolean / string behaviour, including through aliases.
  const boolish = new Set();
  const strish = new Set();
  const spread = (set, decl) => {
    for (const d of decl) {
      set.add(d);
      for (const t of targetsOf(d)) set.add(t);
      for (const r of reverseOf(d)) set.add(r);
    }
  };
  spread(boolish, boolDecl);
  spread(strish, strDecl);

  const emptyFor = (name) => (strish.has(name) ? '' : true);

  const defaults = o.default || {};
  const defaultEntries = Object.entries(defaults);
  // Defaults given only under an alias of a boolean option are ignored.
  const boolAliasOnly = new Set([...boolish].filter((x) => !boolDecl.has(x)));

  // ---- Result storage -----------------------------------------------------
  const out = {};
  const nested = new WeakSet(); // containers created for dotted names
  const clone = (v) => (Array.isArray(v) ? v.slice() : v);

  function hasPath(path) {
    let obj = out;
    for (const seg of path.split('.')) {
      if (obj === null || typeof obj !== 'object' || !hasOwn(obj, seg)) return false;
      obj = obj[seg];
    }
    return true;
  }

  // Store one value at a (possibly dotted) path, collecting repeats.
  function put(path, value, replace) {
    const segs = path.split('.');
    if (segs.some((s) => FORBIDDEN.has(s))) return;

    let obj = out;
    for (let k = 0; k < segs.length - 1; k++) {
      const seg = segs[k];
      if (!hasOwn(obj, seg)) {
        const child = {};
        nested.add(child);
        obj[seg] = child;
        obj = child;
      } else if (nested.has(obj[seg])) {
        obj = obj[seg];
      } else {
        throw new Error(
          `Option "${path}" conflicts with a plain value already given to "${segs.slice(0, k + 1).join('.')}"`
        );
      }
    }

    const leaf = segs[segs.length - 1];
    if (!hasOwn(obj, leaf)) {
      obj[leaf] = value;
      return;
    }
    const cur = obj[leaf];
    if (nested.has(cur)) {
      throw new Error(`Option "${path}" conflicts with nested options already given`);
    }
    if (replace || typeof cur === 'boolean') obj[leaf] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else obj[leaf] = [cur, value];
  }

  // Set an option and the names it aliases to (one hop only).
  function setOption(name, value) {
    for (const nm of [name, ...targetsOf(name)]) put(nm, value, boolish.has(nm));
  }

  // Boolean options start as false (or their default) under their name group.
  for (const b of boolDecl) {
    const val = hasOwn(defaults, b) ? defaults[b] : false;
    for (const nm of new Set([b, ...targetsOf(b), ...reverseOf(b)])) {
      if (!hasPath(nm)) put(nm, val, true);
    }
  }

  // ---- Word readers -------------------------------------------------------

  // Returns the index of the next unread word.
  function readLong(i) {
    const w = words[i];
    const body = w.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      if (!known.has(name) && rejected(w)) return i + 1;
      const value = boolDecl.has(name) ? raw !== 'false' : convert(raw, strish.has(name));
      setOption(name, value);
      return i + 1;
    }

    // --no-name always sets name to false and never takes a value.
    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      if (!boolAll && !known.has(name) && rejected(w)) return i + 1;
      setOption(name, false);
      return i + 1;
    }

    const name = body;
    const hasNext = i + 1 < n;
    const next = hasNext ? words[i + 1] : '';
    const boolLike = boolAll || boolish.has(name);
    const strLike = strish.has(name);
    let value;
    let used = 0;

    if (boolLike) {
      if (hasNext && (next === 'true' || next === 'false')) {
        value = next === 'true';
        used = 1;
      } else {
        value = strLike ? '' : true;
      }
    } else if (strLike) {
      // Empty words are allowed as values for double-dash options.
      if (hasNext && isValueWord(next)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (hasNext && isValueWord(next)) {
      value = convert(next, false);
      used = 1;
    } else {
      value = true;
    }

    if (!boolAll && !known.has(name) && rejected(w)) return i + 1 + used;
    setOption(name, value);
    return i + 1 + used;
  }

  // Returns the index of the next unread word.
  function readShort(i) {
    const w = words[i];
    const chars = Array.from(w.slice(1));
    const hasNext = i + 1 < n;
    const next = hasNext ? words[i + 1] : '';
    const acts = [];
    let used = 0;

    for (let p = 0; p < chars.length; p++) {
      const c = chars[p];
      const rest = chars.slice(p + 1);

      // Last letter in the group: may take the next word.
      if (rest.length === 0) {
        let value;
        if (strish.has(c)) {
          if (hasNext && next !== '' && isValueWord(next)) {
            value = next;
            used = 1;
          } else {
            value = '';
          }
        } else if (boolish.has(c)) {
          if (hasNext && (next === 'true' || next === 'false')) {
            value = next === 'true';
            used = 1;
          } else {
            value = true;
          }
        } else if (hasNext && next !== '' && isValueWord(next)) {
          value = convert(next, false);
          used = 1;
        } else {
          value = true;
        }
        acts.push([c, value]);
        break;
      }

      // A single trailing punctuation character is its own option.
      if (rest.length === 1 && isPunct(rest[0])) {
        const r = rest[0];
        if (r === '-') acts.push([c, convert('-', strish.has(c))]);
        else if (r === '=') acts.push([c, '']);
        else {
          acts.push([c, emptyFor(c)]);
          acts.push([r, emptyFor(r)]);
        }
        break;
      }

      // Rest starts with punctuation: it is the value (leading "=" dropped).
      if (isPunct(rest[0])) {
        const text = rest[0] === '=' ? rest.slice(1).join('') : rest.join('');
        acts.push([c, convert(text, strish.has(c))]);
        break;
      }

      // A letter followed by text ending in a digit takes the rest as value.
      if (LETTER.test(c) && DIGIT.test(rest[rest.length - 1])) {
        acts.push([c, convert(rest.join(''), strish.has(c))]);
        break;
      }

      acts.push([c, emptyFor(c)]);
    }

    for (const [name, value] of acts) {
      if (!known.has(name) && rejected(w)) continue;
      setOption(name, value);
    }
    return i + 1 + used;
  }

  // ---- Main loop ----------------------------------------------------------
  const loose = [];
  const dashed = [];
  const restDest = o['--'] === true ? dashed : loose;
  let dashSeen = false;
  let i = 0;

  while (i < n) {
    const w = words[i];

    if (w === '--') {
      // Everything after the first "--" is text and never reaches unknown.
      for (let j = i + 1; j < n; j++) restDest.push(words[j]);
      break;
    }
    if (w.startsWith('--')) {
      i = readLong(i);
      continue;
    }
    if (w.length > 1 && w[0] === '-') {
      i = readShort(i);
      continue;
    }

    // Loose word.
    if (!rejected(w)) loose.push(convert(w, strish.has('_')));

    if (o.stopEarly) {
      for (let j = i + 1; j < n; j++) {
        if (!dashSeen && words[j] === '--') {
          dashSeen = true;
          continue;
        }
        (dashSeen ? restDest : loose).push(words[j]);
      }
      break;
    }
    i++;
  }

  // ---- Defaults for anything not typed ------------------------------------
  for (const [key, val] of defaultEntries) {
    if (boolDecl.has(key) || boolAliasOnly.has(key)) continue;
    for (const nm of [key, ...targetsOf(key)]) {
      if (hasPath(nm)) continue;
      try {
        put(nm, clone(val), boolish.has(nm));
      } catch {
        // A default that conflicts with what was typed is ignored.
      }
    }
  }

  if (o['--'] === true) out['--'] = dashed;
  // Loose words always fill "_"; an option named "_" cannot override them.
  out._ = loose;
  return out;
}
```