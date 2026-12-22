```javascript
const NUM_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0[xX][0-9a-fA-F]+)$/;

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const define = (o, k, v) =>
  Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });

const toList = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

const looksNumeric = (x) =>
  typeof x === 'number' || (typeof x === 'string' && NUM_RE.test(x));

const numberify = (s) => (typeof s === 'string' && NUM_RE.test(s) ? Number(s) : s);

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  const input = Array.from(args, String);
  const strList = toList(opts.string);
  const boolAll = opts.boolean === true;
  const boolList = boolAll ? [] : toList(opts.boolean);
  const defaults = opts.default || {};
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const dashDash = opts['--'] === true;

  // Alias groups: each name belongs to the last alias entry that mentions it.
  const groupOf = new Map();
  const known = new Set([...strList, ...boolList]);
  const aliasDef = opts.alias || {};
  for (const key of Object.keys(aliasDef)) {
    const group = [key, ...toList(aliasDef[key])];
    for (const n of group) {
      known.add(n);
      groupOf.set(n, group);
    }
  }

  // Other names in a name's group; a self-listed name keeps one copy of itself.
  const aliasesOf = (name) => {
    const g = groupOf.get(name);
    if (!g) return [];
    const i = g.indexOf(name);
    return g.filter((_, j) => j !== i);
  };

  const expand = (list) => {
    const s = new Set(list);
    for (const n of list) for (const x of aliasesOf(n)) s.add(x);
    return s;
  };

  const boolNames = new Set(boolList); // literal names only
  const boolExp = expand(boolList);
  const strExp = expand(strList);
  const isBool = (n) => boolExp.has(n);
  const isStr = (n) => strExp.has(n);
  const noValue = (n) => (isStr(n) ? '' : true);
  const convert = (n, raw) => (isStr(n) ? raw : numberify(raw));

  const argv = { _: [] };

  function setKey(obj, name, value) {
    const keys = name.split('.');
    if (keys.length === 1 && name in Object.prototype) {
      throw new Error(`Refusing to set built-in name "${name}"`);
    }
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (k === '__proto__' || k === 'constructor') return;
      if (!hasOwn(o, k) || o[k] === undefined) {
        define(o, k, {});
      } else if (o[k] === null || typeof o[k] !== 'object') {
        throw new Error(`Cannot set "${name}": "${k}" already holds a non-object value`);
      }
      o = o[k];
    }
    const last = keys[keys.length - 1];
    if (last === '__proto__' || last === 'constructor') return;
    const cur = hasOwn(o, last) ? o[last] : undefined;
    if (cur === undefined || boolNames.has(last) || typeof cur === 'boolean') {
      define(o, last, value);
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      define(o, last, [cur, value]);
    }
  }

  const setArg = (name, value) => {
    setKey(argv, name, value);
    for (const alias of aliasesOf(name)) setKey(argv, alias, value);
  };

  // Starting value for a boolean option: its listed-name default, or false.
  const convStart = (k, v) => {
    if (isStr(k)) return v;
    if (Array.isArray(v) && v.length === 1 && looksNumeric(v[0])) return Number(v[0]);
    if (typeof v === 'string' && looksNumeric(v)) return Number(v);
    return v;
  };
  const startValue = (k) => convStart(k, hasOwn(defaults, k) ? defaults[k] : false);

  if (boolList.includes('_')) argv._ = startValue('_');
  for (const k of boolList) {
    if (k === '_') continue;
    setArg(k, startValue(k));
  }

  const pushWord = (v) => {
    if (!Array.isArray(argv._)) {
      throw new Error('Cannot add a word to "_" because "_" is set to a non-array value');
    }
    argv._.push(v);
  };

  // Whether an option is dropped by the unknown callback.
  const rejected = (name, token, exempt = false) =>
    !!unknown && !exempt && !known.has(name) && unknown(token) === false;

  // Takes the next word as a value if the rules allow it; returns null otherwise.
  const takeNext = (name, next, { allowEmpty, boolAllowed }) => {
    if (next === undefined || next === '--') return null;
    if (next === '' && !allowEmpty) return null;
    if (/^--?[^-]/.test(next)) return null;
    if (isStr(name)) return { value: next };
    if (boolAllowed || isBool(name)) {
      return next === 'true' || next === 'false' ? { value: next === 'true' } : null;
    }
    return { value: numberify(next) };
  };

  // Long option with no "=" attached (also used for "--=..." names).
  function plain(name, token, i) {
    const tk = takeNext(name, input[i + 1], { allowEmpty: true, boolAllowed: boolAll });
    const value = tk ? tk.value : noValue(name);
    const exempt = boolAll && !token.includes('=');
    if (!rejected(name, token, exempt)) setArg(name, value);
    return i + (tk ? 1 : 0);
  }

  function parseLong(a, i) {
    if (a.startsWith('--=')) {
      const body = a.slice(2);
      if (body.indexOf('=', 1) !== -1) {
        throw new Error(`Invalid option "${a}": more than one "=" sign`);
      }
      return plain(body, a, i);
    }
    const eq = a.indexOf('=');
    if (eq !== -1) {
      const name = a.slice(2, eq);
      const raw = a.slice(eq + 1);
      if (!rejected(name, a)) {
        let value;
        if (boolNames.has(name)) value = raw !== 'false';
        else value = convert(name, raw);
        setArg(name, value);
      }
      return i;
    }
    const body = a.slice(2);
    if (body.startsWith('no-') && body.length > 3) {
      const name = body.slice(3);
      if (!rejected(name, a)) setArg(name, false);
      return i;
    }
    return plain(body, a, i);
  }

  function parseShort(a, i) {
    const s = a.slice(1);
    let consumed = 0;
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      const r = s.slice(j + 1);
      const letter = /[A-Za-z]/.test(c);
      let value;
      let stop = false;
      if (r === '') {
        const tk = takeNext(c, input[i + 1], { allowEmpty: false, boolAllowed: false });
        value = tk ? tk.value : noValue(c);
        consumed = tk ? 1 : 0;
      } else if (letter && (r[0] === '=' || /\d\.?$/.test(r))) {
        value = convert(c, r[0] === '=' ? r.slice(1) : r);
        stop = true;
      } else if (r === '-' || (r.length > 1 && !/^[A-Za-z0-9_]/.test(r))) {
        value = convert(c, r);
        stop = true;
      } else {
        value = noValue(c);
      }
      if (!rejected(c, a)) setArg(c, value);
      if (stop) break;
    }
    return i + consumed;
  }

  const rest = [];
  let stopped = false;
  let seenDD = false;

  for (let i = 0; i < input.length; i++) {
    const a = input[i];
    if (seenDD) {
      rest.push(a);
      continue;
    }
    if (a === '--') {
      seenDD = true;
      continue;
    }
    if (stopped) {
      pushWord(a);
      continue;
    }
    if (a.startsWith('--')) {
      i = parseLong(a, i);
      continue;
    }
    if (a.length > 1 && a[0] === '-') {
      i = parseShort(a, i);
      continue;
    }
    const v = isStr('_') ? a : numberify(a);
    const keep = !unknown || unknown(v) !== false;
    if (keep) pushWord(v);
    if (stopEarly) stopped = true;
  }

  if (dashDash) {
    argv['--'] = rest;
  } else {
    for (const w of rest) pushWord(w);
  }

  // Whether the value under a dotted name already exists (own properties only).
  const pathOwn = (obj, name) => {
    let o = obj;
    for (const k of name.split('.')) {
      if (o === null || typeof o !== 'object') return false;
      if (!hasOwn(o, k)) return false;
      o = o[k];
    }
    return o !== undefined;
  };

  for (const name of Object.keys(defaults)) {
    if (!pathOwn(argv, name)) setArg(name, defaults[name]);
  }

  return argv;
}
```

I made three judgment calls where the spec was open:
- For a `string` + `boolean` option, `string` wins when taking the next word. A valueless occurrence still gives `''`.
- `unknown` receives the converted value for ordinary words (so a numeric word arrives as a number). For options it receives the token as typed.
- The `unknown` callback is skipped for `--name` tokens without `=` when `boolean: true`. Words after `--` never reach it.