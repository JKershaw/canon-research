```javascript
// argv.js: turn command-line words into an options object.

const DEC_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const BAD_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

const looksNumeric = (s) => DEC_RE.test(s) || HEX_RE.test(s);
const toNumber = (s) => (HEX_RE.test(s) ? parseInt(s.slice(2), 16) : Number(s));
const typedValue = (s) => (looksNumeric(s) ? toNumber(s) : s);
const isPunct = (ch) => !/[a-z0-9_]/.test(ch);
const isLetter = (ch) => /[A-Za-z]/.test(ch);
const isDigit = (ch) => /[0-9]/.test(ch);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cloneValue = (v) => (v !== null && typeof v === 'object' ? structuredClone(v) : v);
const toList = (v) => {
  if (v === undefined || v === null || typeof v === 'boolean') return [];
  return (Array.isArray(v) ? v : [v]).map(String);
};
const isBadName = (name) => name.split('.').some((s) => BAD_SEGMENTS.has(s));
// A word can be a value unless it is an option (dash, then more) and not a run of 3+ dashes.
const canTakeValue = (w, single) => {
  if (w === undefined) return false;
  if (single && w === '') return false;
  return !(w.length > 1 && w[0] === '-' && !w.startsWith('---'));
};

export default function parse(args, opts) {
  const list = Array.isArray(args) ? args : [];
  const o = opts && typeof opts === 'object' ? opts : {};
  const boolAll = o.boolean === true;
  const boolNames = boolAll ? [] : toList(o.boolean);
  const stringNames = toList(o.string);
  const defaults = isPlainObject(o.default) ? o.default : {};
  const stopEarly = o.stopEarly === true;
  const wantDashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const aliasMap = new Map();
  if (isPlainObject(o.alias)) {
    for (const key of Object.keys(o.alias)) aliasMap.set(key, toList(o.alias[key]));
  }

  const stringSet = new Set(stringNames);
  const boolSet = new Set(boolNames);
  const knownSet = new Set([...stringSet, ...boolSet]);
  for (const [key, names] of aliasMap) {
    knownSet.add(key);
    for (const n of names) knownSet.add(n);
  }

  // The set of names one typed name sets. A name with its own alias entry uses that
  // entry only. Otherwise the last entry that lists it decides. Aliases never chain.
  const groupCache = new Map();
  function groupOf(name) {
    let g = groupCache.get(name);
    if (g) return g;
    g = [name];
    const add = (n) => { if (!g.includes(n)) g.push(n); };
    if (aliasMap.has(name)) {
      aliasMap.get(name).forEach(add);
    } else {
      let owner = null;
      for (const [key, names] of aliasMap) if (names.includes(name)) owner = key;
      if (owner !== null) {
        add(owner);
        aliasMap.get(owner).forEach(add);
      }
    }
    groupCache.set(name, g);
    return g;
  }

  const isStr = (n) => groupOf(n).some((m) => stringSet.has(m));
  const isBoolOpt = (n) => groupOf(n).some((m) => boolSet.has(m));
  const isKnown = (n) => knownSet.has(n);
  const nextWord = (i) => (i + 1 < list.length ? String(list[i + 1]) : undefined);

  const out = {};
  const positional = [];
  const ddList = [];
  const typed = new Set();
  let stopped = false;
  let ddSeen = false;

  const isTyped = (m) => {
    for (const t of typed) {
      if (t === m || t.startsWith(m + '.') || m.startsWith(t + '.')) return true;
    }
    return false;
  };

  const hasPath = (path) => {
    let cur = out;
    for (const seg of path.split('.')) {
      if (!isPlainObject(cur) || !hasOwn(cur, seg)) return false;
      cur = cur[seg];
    }
    return true;
  };

  // Returns the object that will hold the last segment of path.
  // strict: throw on a conflict. Otherwise return null.
  function parentOf(path, strict) {
    const parts = path.split('.');
    let obj = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const seg = parts[k];
      if (!hasOwn(obj, seg)) {
        obj[seg] = {};
      } else if (!isPlainObject(obj[seg])) {
        if (strict) {
          throw new Error(
            `Cannot nest "${path}": "${parts.slice(0, k + 1).join('.')}" already has a value`
          );
        }
        return null;
      }
      obj = obj[seg];
    }
    return obj;
  }

  // Store a typed value, collecting repeats into an array.
  function collect(path, value, replace) {
    const parts = path.split('.');
    const obj = parentOf(path, true);
    const leaf = parts[parts.length - 1];
    if (!hasOwn(obj, leaf)) {
      obj[leaf] = value;
    } else {
      const cur = obj[leaf];
      if (replace || typeof cur === 'boolean') obj[leaf] = value;
      else if (Array.isArray(cur)) obj[leaf] = [...cur, value];
      else obj[leaf] = [cur, value];
    }
  }

  // Overwrite a value (used for defaults and boolean starting values).
  function assign(path, value) {
    const parts = path.split('.');
    const obj = parentOf(path, false);
    if (obj) obj[parts[parts.length - 1]] = value;
  }

  function setOpt(name, value) {
    const replace = isBoolOpt(name);
    for (const m of groupOf(name)) {
      if (isBadName(m)) continue;
      typed.add(m);
      if (m === '_') positional.push(value);
      else collect(m, value, replace);
    }
  }

  const looseValue = (w) => (isStr('_') ? w : typedValue(w));

  function longOpt(word, i) {
    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      const keep = isKnown(name) || !unknown || unknown(word) !== false;
      if (keep) {
        let value;
        if (isStr(name)) value = raw;
        else if (boolSet.has(name)) value = raw !== 'false';
        else value = typedValue(raw);
        setOpt(name, value);
      }
      return i;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      const keep = isKnown(name) || boolAll || !unknown || unknown(word) !== false;
      if (keep) setOpt(name, false);
      return i;
    }

    const name = body;
    const next = nextWord(i);
    const known = isKnown(name) || boolAll;
    const str = isStr(name);
    const bool = isBoolOpt(name) || boolAll;
    let value;
    let used = 0;

    if (bool) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        used = 1;
      } else {
        value = str ? '' : true;
      }
    } else if (str) {
      if (canTakeValue(next, false)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (canTakeValue(next, false)) {
      value = typedValue(next);
      used = 1;
    } else {
      value = true;
    }

    if (known || !unknown || unknown(word) !== false) setOpt(name, value);
    return i + used;
  }

  function shortOpt(word, i) {
    const rest = word.slice(1);
    const n = rest.length;
    const entries = [];
    let used = 0;

    for (let k = 0; k < n; k++) {
      const c = rest[k];
      const after = rest.slice(k + 1);
      const last = k === n - 1;
      const alnum = isLetter(c) || isDigit(c);

      // A single punctuation character at the very end is an option of its own.
      if (!last && k === n - 2 && alnum && isPunct(rest[n - 1])) {
        const ch = rest[n - 1];
        if (ch === '-') {
          entries.push({ name: c, value: '-' });
          break;
        }
        if (ch === '=') {
          entries.push({ name: c, value: '' });
          break;
        }
        entries.push({ name: c, value: isStr(c) ? '' : true });
        continue;
      }

      // A letter or digit takes the rest of the group as its value.
      if (!last && alnum) {
        const attach = isLetter(c)
          ? (isPunct(after[0]) || /\d\.?$/.test(after))
          : isPunct(after[0]);
        if (attach) {
          const v = isLetter(c) && after[0] === '=' ? after.slice(1) : after;
          entries.push({ name: c, value: isStr(c) ? v : typedValue(v) });
          break;
        }
      }

      if (!last) {
        entries.push({ name: c, value: isStr(c) ? '' : true });
        continue;
      }

      // Only the last letter can take the next word.
      const next = nextWord(i);
      const str = isStr(c);
      if (isBoolOpt(c)) {
        if (next === 'true' || next === 'false') {
          entries.push({ name: c, value: next === 'true' });
          used = 1;
        } else {
          entries.push({ name: c, value: str ? '' : true });
        }
      } else if (str) {
        if (canTakeValue(next, true)) {
          entries.push({ name: c, value: next });
          used = 1;
        } else {
          entries.push({ name: c, value: '' });
        }
      } else if (canTakeValue(next, true)) {
        entries.push({ name: c, value: typedValue(next) });
        used = 1;
      } else {
        entries.push({ name: c, value: true });
      }
    }

    for (const e of entries) {
      if (isKnown(e.name) || !unknown || unknown(word) !== false) {
        setOpt(e.name, e.value);
      }
    }
    return i + used;
  }

  // Main scan.
  for (let i = 0; i < list.length; i++) {
    const word = String(list[i]);

    if (ddSeen) {
      (wantDashDash ? ddList : positional).push(word);
      continue;
    }
    if (word === '--') {
      ddSeen = true;
      continue;
    }
    if (stopped) {
      positional.push(word);
      continue;
    }
    if (word.length > 2 && word.startsWith('--')) {
      i = longOpt(word, i);
      continue;
    }
    if (word.length > 1 && word[0] === '-') {
      i = shortOpt(word, i);
      continue;
    }

    if (!unknown || unknown(word) !== false) positional.push(looseValue(word));
    if (stopEarly) stopped = true;
  }

  // Starting values for boolean options. The last-listed name decides.
  for (const b of boolNames) {
    let start = false;
    if (hasOwn(defaults, b)) {
      const d = defaults[b];
      start = typeof d === 'string' && looksNumeric(d) ? toNumber(d) : d;
    }
    for (const m of groupOf(b)) {
      if (m === '_' || isBadName(m) || isTyped(m)) continue;
      assign(m, cloneValue(start));
    }
  }

  // Defaults for non-boolean options, filling every name in the group.
  for (const key of Object.keys(defaults)) {
    if (isBadName(key) || isBoolOpt(key)) continue;
    for (const m of groupOf(key)) {
      if (m === '_' || isBadName(m) || isTyped(m) || hasPath(m)) continue;
      assign(m, cloneValue(defaults[key]));
    }
  }

  if (wantDashDash) out['--'] = ddList;
  out._ = positional;
  return out;
}
```