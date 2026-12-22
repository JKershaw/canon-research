```javascript
// Command-line argument parser. Single ES module, Node.js built-ins only.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/; // small e only
const HEX_RE = /^0x[0-9a-fA-F]+$/;                              // hex without a sign
const PUNCT_RE = /^[!-\/:-@\[-`{-~]/;                           // ASCII punctuation at start
const ENDS_IN_DIGIT_RE = /\d$/;
const LETTER_RE = /^[A-Za-z]$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const isOptionLike = (s) => s.length > 1 && s[0] === '-';
const toList = (v) => {
  if (v === undefined || v === null || typeof v === 'boolean') return [];
  return (Array.isArray(v) ? v : [v]).map(String);
};
const pushAll = (target, words) => {
  for (const w of words) target.push(w);
};
const cloneValue = (v) => (typeof v === 'object' && v !== null ? structuredClone(v) : v);

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @param {string|string[]|boolean} [opts.boolean]
 * @param {string|string[]} [opts.string]
 * @param {Object<string, string|string[]>} [opts.alias]
 * @param {Object<string, any>} [opts.default]
 * @param {boolean} [opts.stopEarly]
 * @param {boolean} [opts['--']]
 * @param {(arg: string) => boolean|void} [opts.unknown]
 * @returns {Record<string, any>}
 */
export default function parse(args = [], opts = {}) {
  const o = opts ?? {};
  const stopEarly = o.stopEarly === true;
  const dashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const boolAll = o.boolean === true;
  const boolList = boolAll ? [] : toList(o.boolean);
  const stringList = toList(o.string);
  const aliasPairs = Object.entries(o.alias ?? {}).map(([k, v]) => [k, toList(v)]);

  // Alias graph: names linked to the names they are aliased with.
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const [key, targets] of aliasPairs) {
    for (const t of targets) link(key, t);
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    if (!adj.has(name)) return [name];
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length > 0) {
      const n = stack.pop();
      for (const m of adj.get(n)) {
        if (!seen.has(m)) {
          seen.add(m);
          stack.push(m);
        }
      }
    }
    const group = [...seen];
    for (const m of group) groupCache.set(m, group);
    return group;
  };
  const expand = (names) => {
    const out = new Set();
    for (const n of names) for (const m of groupOf(n)) out.add(m);
    return out;
  };

  const stringSet = expand(stringList);
  const boolSet = expand(boolList);             // boolean names, closed over aliases
  const boolDirect = new Set(boolList);         // literal names only (used for --name=value)
  const declared = new Set([...stringSet, ...boolSet, ...adj.keys()]);

  const convert = (name, raw) => {
    if (stringSet.has(name)) return raw;
    return isNumeric(raw) ? Number(raw) : raw;
  };
  const rejected = (arg) => unknown !== null && unknown(arg) === false;

  const result = { _: [] };
  if (dashDash) result['--'] = [];

  const hasPath = (name) => {
    let obj = result;
    for (const seg of name.split('.')) {
      if (!isPlainObject(obj) || !hasOwn(obj, seg)) return false;
      obj = obj[seg];
    }
    return true;
  };

  // Write a value at a (possibly dotted) name. When `collect` is set, repeats
  // are gathered into an array unless the option is boolean or holds true/false.
  const place = (name, value, collect) => {
    const segs = name.split('.');
    if (segs.some((s) => FORBIDDEN.has(s))) return;
    let obj = result;
    for (const seg of segs.slice(0, -1)) {
      if (!hasOwn(obj, seg) || !isPlainObject(obj[seg])) obj[seg] = {};
      obj = obj[seg];
    }
    const last = segs[segs.length - 1];
    if (!collect || !hasOwn(obj, last)) {
      obj[last] = value;
      return;
    }
    const cur = obj[last];
    if (boolSet.has(name) || cur === true || cur === false) {
      obj[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      obj[last] = [cur, value];
    }
  };

  // Set an option and all of its aliases.
  const assign = (name, value) => {
    for (const m of groupOf(name)) place(m, value, true);
  };

  const emitText = (words) => pushAll(dashDash ? result['--'] : result._, words);

  // After a loose word with stopEarly: the first "--" is removed, words before
  // it go to _, words after it go to -- (if enabled) or _.
  const stopTail = (rest) => {
    const k = rest.indexOf('--');
    if (k === -1) {
      pushAll(result._, rest);
      return;
    }
    pushAll(result._, rest.slice(0, k));
    emitText(rest.slice(k + 1));
  };

  // Decide the value of an option whose next word may be its value.
  // Returns { used: 0|1, value }.
  const readValue = (name, dbl, i) => {
    const has = i + 1 < args.length;
    const nxt = has ? args[i + 1] : undefined;
    const isStr = stringSet.has(name);

    if (boolSet.has(name) || (boolAll && dbl)) {
      if (has && (nxt === 'true' || nxt === 'false')) {
        return { used: 1, value: isStr ? nxt : nxt === 'true' };
      }
      return { used: 0, value: isStr ? '' : true };
    }

    if (has && !isOptionLike(nxt) && (dbl || nxt !== '')) {
      return { used: 1, value: convert(name, nxt) };
    }
    return { used: 0, value: isStr ? '' : true };
  };

  const handleDouble = (arg, i) => {
    // --name=value
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      const key = arg.slice(2, eq);
      const raw = arg.slice(eq + 1);
      if (key === '') return 0;
      if (!declared.has(key) && rejected(arg)) return 0;
      const value = boolDirect.has(key) ? raw !== 'false' : convert(key, raw);
      assign(key, value);
      return 0;
    }

    // --no-name: always false, never takes the next word
    if (arg.startsWith('--no-') && arg.length > 5) {
      const name = arg.slice(5);
      const known = declared.has(name) || boolAll;
      if (!known && rejected(arg)) return 0;
      assign(name, false);
      return 0;
    }

    // --name [value]
    const name = arg.slice(2);
    const r = readValue(name, true, i);
    const known = declared.has(name) || boolAll;
    if (known || !rejected(arg)) assign(name, r.value);
    return r.used;
  };

  const handleSingle = (arg, i) => {
    const s = arg.slice(1);
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      const rest = s.slice(j + 1);
      const isLast = j === s.length - 1;

      // A letter that takes the rest of the group as its value.
      if (!isLast && LETTER_RE.test(c) &&
          (rest[0] === '=' || PUNCT_RE.test(rest) || ENDS_IN_DIGIT_RE.test(rest))) {
        const raw = rest[0] === '=' ? rest.slice(1) : rest;
        if (declared.has(c) || !rejected(arg)) assign(c, convert(c, raw));
        return 0;
      }

      // Earlier letters are simply on (or empty text for string options).
      if (!isLast) {
        if (declared.has(c) || !rejected(arg)) assign(c, stringSet.has(c) ? '' : true);
        continue;
      }

      // The last letter may take the next word.
      const r = readValue(c, false, i);
      if (declared.has(c) || !rejected(arg)) assign(c, r.value);
      return r.used;
    }
    return 0;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--') {
      emitText(args.slice(i + 1));
      break;
    }

    if (isOptionLike(arg)) {
      i += arg.startsWith('--') ? handleDouble(arg, i) : handleSingle(arg, i);
      continue;
    }

    // Loose word
    if (!rejected(arg)) result._.push(convert('_', arg));
    if (stopEarly) {
      stopTail(args.slice(i + 1));
      break;
    }
  }

  // Defaults fill in names that were not given.
  for (const [key, value] of Object.entries(o.default ?? {})) {
    for (const m of groupOf(key)) {
      if (!hasPath(m)) place(m, cloneValue(value), false);
    }
  }

  // Declared booleans that were never given are false, aliases included.
  for (const name of boolSet) {
    if (!hasPath(name)) place(name, false, false);
  }

  return result;
}
```