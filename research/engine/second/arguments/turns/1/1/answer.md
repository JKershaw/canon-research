```javascript
// parse.js - command-line argument parser (ES module, Node.js built-ins only)

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);

const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const looksLikeOption = (s) => /^-{1,2}[\s\S]/.test(s);
const isUnsafe = (name) => name.split('.').some((p) => UNSAFE_PARTS.has(p));
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const toStrings = (x) =>
  typeof x === 'string' ? [x] : Array.isArray(x) ? x.filter((s) => typeof s === 'string') : [];

function getKey(obj, name) {
  let cur = obj;
  for (const p of name.split('.')) {
    if (cur === null || typeof cur !== 'object' || !hasOwn(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function setKey(obj, name, value) {
  const parts = name.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i];
    if (!hasOwn(cur, p) || typeof cur[p] !== 'object' || cur[p] === null) cur[p] = {};
    cur = cur[p];
  }
  cur[parts[parts.length - 1]] = value;
}

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  const aliasMap = opts.alias || {};
  const defaults = opts.default || {};
  const stopEarly = opts.stopEarly === true;
  const doubleDash = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const boolAll = opts.boolean === true;

  // Alias graph: every name linked to its aliases, in both directions.
  const adj = new Map();
  const addEdge = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const [key, val] of Object.entries(aliasMap)) {
    for (const other of toStrings(val)) {
      addEdge(key, other);
      addEdge(other, key);
    }
  }

  // All names equal to `name` through aliases (including itself).
  const groupOf = (name) => {
    if (!adj.has(name)) return [name];
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      const n = queue.shift();
      for (const m of adj.get(n) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          queue.push(m);
        }
      }
    }
    return [...seen];
  };

  const strNames = toStrings(opts.string);
  const boolNames = toStrings(opts.boolean);
  const strSet = new Set();
  const boolSet = new Set();
  const boolExact = new Set(boolNames);
  for (const n of strNames) for (const m of groupOf(n)) strSet.add(m);
  for (const n of boolNames) for (const m of groupOf(n)) boolSet.add(m);

  const isKnown = (n) => strSet.has(n) || boolSet.has(n) || adj.has(n);
  const rejects = (text) => unknown !== null && unknown(text) === false;
  const coerce = (name, raw) => (strSet.has(name) ? raw : isNumeric(raw) ? Number(raw) : raw);

  const out = { _: [] };
  if (doubleDash) out['--'] = [];

  // Boolean options listed explicitly start as false (or their listed default).
  for (const b of boolNames) {
    if (isUnsafe(b)) continue;
    const v = hasOwn(defaults, b) && defaults[b] !== undefined ? defaults[b] : false;
    for (const m of groupOf(b)) if (!isUnsafe(m)) setKey(out, m, v);
  }

  const setValue = (name, value, forceReplace = false) => {
    if (isUnsafe(name)) return;
    const members = groupOf(name);
    const existing = getKey(out, name);
    const replace =
      forceReplace || members.some((m) => boolSet.has(m)) || typeof existing === 'boolean';
    let next;
    if (existing === undefined || replace) next = value;
    else if (Array.isArray(existing)) next = [...existing, value];
    else next = [existing, value];
    for (const m of members) if (!isUnsafe(m)) setKey(out, m, next);
  };

  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);

    // Everything after the first "--" is unparsed.
    if (arg === '--') {
      const tail = args.slice(i + 1).map(String);
      if (doubleDash) out['--'].push(...tail);
      else out._.push(...tail);
      break;
    }

    const isOrdinary = !arg.startsWith('-') || arg === '-';

    if (isOrdinary) {
      if (!rejects(arg)) {
        out._.push(strSet.has('_') ? arg : isNumeric(arg) ? Number(arg) : arg);
      }
      if (stopEarly) {
        out._.push(...args.slice(i + 1).map(String));
        break;
      }
      continue;
    }

    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');

      if (eq !== -1) {
        // --name=value
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        const value = boolExact.has(name) ? raw !== 'false' : coerce(name, raw);
        if (!isKnown(name) && rejects(arg)) continue;
        setValue(name, value);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        // --no-name
        const name = arg.slice(5);
        if (!isKnown(name) && !boolAll && rejects(arg)) continue;
        setValue(name, false, true);
      } else {
        // --name [value]
        const name = arg.slice(2);
        const known = isKnown(name);
        const isBoolTok = !strSet.has(name) && (boolSet.has(name) || boolAll);
        const nxt = args[i + 1] !== undefined ? String(args[i + 1]) : undefined;
        let value;
        if (isBoolTok) {
          if (nxt === 'true' || nxt === 'false') {
            value = nxt === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (nxt !== undefined && !looksLikeOption(nxt)) {
          value = coerce(name, nxt);
          i++;
        } else {
          value = strSet.has(name) ? '' : true;
        }
        if (!known && !boolAll && rejects(arg)) continue;
        setValue(name, value, isBoolTok);
      }
      continue;
    }

    // Single-dash group: -abc
    const letters = arg.slice(1);
    for (let j = 0; j < letters.length; j++) {
      const ch = letters[j];
      const tail = letters.slice(j + 1);
      const isLast = tail.length === 0;
      let value;
      let fromRest = false;

      if (!isLast && tail[0] === '=') {
        value = boolExact.has(ch) ? tail.slice(1) !== 'false' : coerce(ch, tail.slice(1));
        fromRest = true;
      } else if (!isLast && /\d\.?$/.test(tail)) {
        value = boolExact.has(ch) ? tail !== 'false' : coerce(ch, tail);
        fromRest = true;
      } else if (
        !isLast &&
        (tail === '-' || (tail.length > 1 && !/^[A-Za-z0-9_]/.test(tail)))
      ) {
        value = boolExact.has(ch) ? tail !== 'false' : coerce(ch, tail);
        fromRest = true;
      } else if (isLast) {
        const nxt = args[i + 1] !== undefined ? String(args[i + 1]) : undefined;
        if (boolSet.has(ch)) {
          if (nxt === 'true' || nxt === 'false') {
            value = nxt === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (nxt !== undefined && nxt !== '' && !looksLikeOption(nxt)) {
          value = coerce(ch, nxt);
          i++;
        } else {
          value = strSet.has(ch) ? '' : true;
        }
      } else {
        value = strSet.has(ch) ? '' : true;
      }

      const keep = isKnown(ch) || !rejects('-' + ch);
      if (keep) setValue(ch, value);
      if (fromRest) break;
    }
  }

  // Defaults fill in options that were not given (and their aliases).
  for (const [k, v] of Object.entries(defaults)) {
    if (isUnsafe(k)) continue;
    if (getKey(out, k) !== undefined) continue;
    for (const m of groupOf(k)) if (!isUnsafe(m)) setKey(out, m, v);
  }

  return out;
}
```