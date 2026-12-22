```javascript
// parse.js — command-line argument parser (ES module, Node.js built-ins only)

const NUMBER_DEC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/; // lowercase e only
const NUMBER_HEX = /^0x[0-9a-fA-F]+$/; // unsigned hex only
const LETTER = /[A-Za-z]/;
const ATTACH_START = /^[^A-Za-z0-9]/; // rest starts with punctuation
const ATTACH_END = /[0-9]$/; // rest ends in a digit

const FORBIDDEN = new Set(['__proto__', 'constructor']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

const toList = (v) => {
  if (v === undefined || v === null || typeof v === 'boolean') return [];
  return (Array.isArray(v) ? v : [v]).map((x) => String(x));
};

const isForbidden = (name) => name.split('.').some((seg) => FORBIDDEN.has(seg));

const toValue = (s) => {
  if (NUMBER_HEX.test(s)) return parseInt(s.slice(2), 16);
  if (NUMBER_DEC.test(s)) return Number(s);
  return s;
};

// A word with a leading dash and more after it is an option, never a value.
const isOptionWord = (s) => s.length > 1 && s[0] === '-';

const validNext = (next, emptyOk) =>
  next !== undefined && !isOptionWord(next) && (emptyOk || next !== '');

const getPath = (obj, path) => {
  let cur = obj;
  for (const seg of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = own(cur, seg);
  }
  return cur;
};

const setPath = (obj, path, value) => {
  const segs = path.split('.');
  let cur = obj;
  for (let k = 0; k < segs.length - 1; k++) {
    if (!isObj(own(cur, segs[k]))) cur[segs[k]] = {};
    cur = cur[segs[k]];
  }
  cur[segs[segs.length - 1]] = value;
};

const clone = (v) => {
  if (Array.isArray(v)) return v.map(clone);
  if (isObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clone(x)]));
  return v;
};

export default function parse(args, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const argv = Array.isArray(args) ? args.map((a) => String(a)) : [];

  const stringSet = new Set(toList(o.string));
  const boolAll = o.boolean === true;
  const boolSet = new Set(boolAll ? [] : toList(o.boolean));
  const stopEarly = o.stopEarly === true;
  const collectDashes = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  // Alias groups: every name linked by alias shares one group.
  const groups = new Map();
  const aliasNames = new Set();

  const link = (a, b) => {
    if (a === b || isForbidden(a) || isForbidden(b)) return;
    let ga = groups.get(a) ?? new Set([a]);
    let gb = groups.get(b) ?? new Set([b]);
    if (ga === gb) return;
    if (ga.size < gb.size) [ga, gb] = [gb, ga];
    for (const x of gb) {
      ga.add(x);
      groups.set(x, ga);
    }
    groups.set(a, ga);
  };

  const aliasMap = o.alias && typeof o.alias === 'object' ? o.alias : {};
  for (const [key, targets] of Object.entries(aliasMap)) {
    aliasNames.add(key);
    for (const t of toList(targets)) {
      aliasNames.add(t);
      link(key, t);
    }
  }

  const groupOf = (name) => groups.get(name) ?? new Set([name]);
  const anyIn = (set, name) => {
    for (const m of groupOf(name)) if (set.has(m)) return true;
    return false;
  };
  const isStr = (name) => anyIn(stringSet, name);
  const isBool = (name) => anyIn(boolSet, name);
  const isKnown = (name) => stringSet.has(name) || boolSet.has(name) || aliasNames.has(name);
  // Storage key for a name: the first non-forbidden member of its alias group.
  const canonOf = (name) => [...groupOf(name)].filter((m) => !isForbidden(m)).sort()[0];

  const result = {};
  const loose = [];
  const dashWords = [];
  let afterDashes = false;
  let stopped = false;

  const keepUnknown = (arg) => (unknown ? unknown(arg) !== false : true);

  const put = (name, value, replace) => {
    if (name === '' || isForbidden(name)) return;
    const key = canonOf(name);
    const segs = key.split('.');
    let cur = result;
    for (let k = 0; k < segs.length - 1; k++) {
      if (!isObj(own(cur, segs[k]))) cur[segs[k]] = {};
      cur = cur[segs[k]];
    }
    const last = segs[segs.length - 1];
    const prev = own(cur, last);
    if (prev === undefined || replace || typeof prev === 'boolean') {
      cur[last] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      cur[last] = [prev, value];
    }
  };

  const looseIsText = isStr('_');
  const pushLoose = (word) => {
    if (keepUnknown(word)) loose.push(looseIsText ? word : toValue(word));
  };

  // Returns the index of the last argument consumed.
  const longOpt = (arg, i) => {
    const body = arg.slice(2);
    const eq = body.indexOf('=');

    if (eq >= 0) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      const keep = isKnown(name) || keepUnknown(arg);
      let value;
      if (boolSet.has(name)) value = raw !== 'false';
      else if (isStr(name)) value = raw;
      else value = toValue(raw);
      if (keep) put(name, value, isBool(name));
      return i;
    }

    if (body.startsWith('no-') && body.length > 3) {
      const name = body.slice(3);
      const keep = boolAll || isKnown(name) || keepUnknown(arg);
      if (keep) put(name, false, isBool(name));
      return i;
    }

    const name = body;
    const next = argv[i + 1];
    let value;
    let used = 0;

    if (isStr(name)) {
      if (!boolAll && validNext(next, true)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (isBool(name) || boolAll) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        used = 1;
      } else {
        value = true;
      }
    } else if (validNext(next, true)) {
      value = toValue(next);
      used = 1;
    } else {
      value = true;
    }

    const keep = boolAll || isKnown(name) || keepUnknown(arg);
    if (keep) put(name, value, isBool(name) || boolAll);
    return i + used;
  };

  // Returns the index of the last argument consumed.
  const shortOpt = (arg, i) => {
    const body = arg.slice(1);
    let used = 0;

    for (let j = 0; j < body.length; j++) {
      const ch = body[j];
      const rest = body.slice(j + 1);
      const known = isKnown(ch);

      if (LETTER.test(ch) && rest.length > 0 && (ATTACH_START.test(rest) || ATTACH_END.test(rest))) {
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        const value = isStr(ch) ? raw : toValue(raw);
        if (known || keepUnknown(arg)) put(ch, value, isBool(ch));
        break;
      }

      const replace = isBool(ch);

      if (j < body.length - 1) {
        if (known || keepUnknown(arg)) put(ch, isStr(ch) ? '' : true, replace);
        continue;
      }

      // Only the last letter in a group can take the next word.
      const next = argv[i + 1];
      let value;
      let take = false;
      if (isStr(ch)) {
        take = validNext(next, false);
        value = take ? next : '';
      } else if (isBool(ch)) {
        take = next === 'true' || next === 'false';
        value = take ? next === 'true' : true;
      } else {
        take = validNext(next, false);
        value = take ? toValue(next) : true;
      }
      if (take) used = 1;
      if (known || keepUnknown(arg)) put(ch, value, replace);
    }

    return i + used;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (afterDashes) {
      (collectDashes ? dashWords : loose).push(arg);
    } else if (stopped) {
      if (arg === '--') afterDashes = true;
      else loose.push(arg);
    } else if (arg === '--') {
      afterDashes = true;
    } else if (arg.startsWith('--')) {
      i = longOpt(arg, i);
    } else if (arg.length > 1 && arg[0] === '-') {
      i = shortOpt(arg, i);
    } else {
      pushLoose(arg);
      if (stopEarly) stopped = true;
    }
  }

  // Defaults fill only what was not typed.
  const defaults = o.default && typeof o.default === 'object' ? o.default : {};
  for (const [k, v] of Object.entries(defaults)) {
    if (isForbidden(k)) continue;
    const key = canonOf(k);
    if (getPath(result, key) === undefined) setPath(result, key, clone(v));
  }

  // Untyped booleans default to false.
  for (const b of boolSet) {
    if (isForbidden(b)) continue;
    const key = canonOf(b);
    if (getPath(result, key) === undefined) setPath(result, key, false);
  }

  // Mirror each value to the other names in its alias group.
  for (const name of groups.keys()) {
    if (isForbidden(name)) continue;
    const key = canonOf(name);
    if (key === name) continue;
    const value = getPath(result, key);
    if (value !== undefined) setPath(result, name, clone(value));
  }

  result._ = loose;
  if (collectDashes) result['--'] = dashWords;
  return result;
}
```