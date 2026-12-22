```javascript
// parse-args.js
// Turns command-line words into an object. Zero dependencies.

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX = /^0x[0-9a-f]+$/i;

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isOpt = (w) => w.length > 1 && w[0] === '-';
const toList = (x) =>
  (x == null ? [] : Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');

const forbidden = (name) =>
  name.split('.').some((seg) => seg === '__proto__' || seg === 'constructor');

// Names that may never be written: prototype-polluting names, the
// empty name, and the reserved output keys `_` and `--`.
const allowed = (name) =>
  name !== '' && name !== '_' && name !== '--' && !forbidden(name);

function toValue(s) {
  return HEX.test(s) || NUMBER.test(s) ? Number(s) : s;
}

export default function parse(args, opts) {
  opts = opts || {};
  const argv = (args || []).map(String);

  const stringSet = new Set(toList(opts.string));
  const boolAll = opts.boolean === true;
  const boolSet = new Set(boolAll ? [] : toList(opts.boolean));
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const ddOn = opts['--'] === true;

  // Alias graph: links are symmetric, and a group is the transitive closure.
  const adj = new Map();
  const link = (a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!adj.has(x)) adj.set(x, new Set());
      adj.get(x).add(y);
    }
  };
  for (const [key, list] of Object.entries(opts.alias || {})) {
    for (const a of toList(list)) if (a !== key) link(key, a);
  }

  const cache = new Map();
  const group = (name) => {
    if (cache.has(name)) return cache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length) {
      const cur = stack.pop();
      for (const m of adj.get(cur) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          stack.push(m);
        }
      }
    }
    const g = [...seen];
    cache.set(name, g);
    return g;
  };

  const isStr = (n) => group(n).some((m) => stringSet.has(m));
  const isBool = (n) => group(n).some((m) => boolSet.has(m));
  const known = (n) => group(n).length > 1 || stringSet.has(n) || boolSet.has(n);

  const out = { _: [] };
  if (ddOn) out['--'] = [];
  const dd = ddOn ? out['--'] : null;

  function getPath(name) {
    let obj = out;
    for (const s of name.split('.')) {
      if (!isObj(obj) || !hasOwn(obj, s)) return undefined;
      obj = obj[s];
    }
    return obj;
  }

  // Writes one value at a (possibly dotted) name, collecting repeats.
  function store(name, value, replace) {
    const segs = name.split('.');
    let obj = out;
    for (let s = 0; s < segs.length - 1; s++) {
      const k = segs[s];
      if (!hasOwn(obj, k) || !isObj(obj[k])) obj[k] = {};
      obj = obj[k];
    }
    const leaf = segs[segs.length - 1];
    const cur = hasOwn(obj, leaf) ? obj[leaf] : undefined;
    if (
      cur === undefined ||
      replace ||
      isObj(cur) ||
      cur === true ||
      cur === false ||
      cur === 'true' ||
      cur === 'false'
    ) {
      obj[leaf] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      obj[leaf] = [cur, value];
    }
  }

  // Stores a value under a name and all its aliases, honouring `unknown`.
  function emit(name, value, replace, token) {
    if (!allowed(name)) return;
    if (unknown && !known(name) && unknown(token) === false) return;
    for (const n of group(name)) {
      if (allowed(n)) store(n, value, replace);
    }
  }

  // Handles an option whose name is settled and that may take the next word.
  // Returns the index of the last word consumed.
  function finish(name, i, token, dbl) {
    const hasNx = i + 1 < argv.length;
    const nx = argv[i + 1];

    if (isStr(name)) {
      if (hasNx && !isOpt(nx)) {
        emit(name, nx, false, token);
        return i + 1;
      }
      emit(name, '', false, token);
      return i;
    }

    if (isBool(name) || (dbl && boolAll)) {
      if (hasNx && (nx === 'true' || nx === 'false')) {
        emit(name, nx === 'true', true, token);
        return i + 1;
      }
      emit(name, true, true, token);
      return i;
    }

    if (hasNx && !isOpt(nx)) {
      emit(name, toValue(nx), false, token);
      return i + 1;
    }
    emit(name, true, false, token);
    return i;
  }

  function longOpt(i) {
    const t = argv[i];
    const body = t.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      let value;
      if (isBool(name)) value = raw !== 'false';
      else if (isStr(name)) value = raw;
      else value = toValue(raw);
      emit(name, value, isBool(name), t);
      return i;
    }

    if (body.startsWith('no-') && body.length > 3) {
      emit(body.slice(3), false, true, t);
      return i;
    }

    return finish(body, i, t, true);
  }

  function shortOpt(i) {
    const t = argv[i];
    const body = t.slice(1);

    for (let k = 0; k < body.length; k++) {
      const name = body[k];
      const rest = body.slice(k + 1);

      // The last letter of a group may take the next word.
      if (rest === '') return finish(name, i, '-' + name, false);

      // A letter takes the rest of the token as its value when the rest
      // starts with punctuation or ends in a digit.
      const valueForm = /^[^A-Za-z0-9]/.test(rest) || /\d$/.test(rest);
      if (valueForm) {
        const raw = rest[0] === '=' ? rest.slice(1) : rest;
        let value;
        if (isBool(name)) value = raw !== 'false';
        else if (isStr(name)) value = raw;
        else value = toValue(raw);
        emit(name, value, isBool(name), '-' + body.slice(k));
        return i;
      }

      // Plain flag letter in the middle of a group.
      if (isStr(name)) emit(name, '', false, '-' + name);
      else emit(name, true, isBool(name), '-' + name);
    }
    return i;
  }

  const loose = (w) => {
    if (unknown && unknown(w) === false) return;
    out._.push(toValue(w));
  };

  let afterDD = false; // the first `--` has been seen
  let stopped = false; // stopEarly has tripped on a loose word

  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];

    if (afterDD) {
      if (ddOn) dd.push(t);
      else if (stopEarly) out._.push(t);
      else loose(t);
      continue;
    }

    if (stopped) {
      if (t === '--') afterDD = true;
      else out._.push(t);
      continue;
    }

    if (t === '--') {
      afterDD = true;
      continue;
    }

    if (t === '-' || !t.startsWith('-')) {
      loose(t);
      if (stopEarly) stopped = true;
      continue;
    }

    i = t.startsWith('--') ? longOpt(i) : shortOpt(i);
  }

  // Defaults fill only what the arguments left unset, across aliases too.
  for (const [key, val] of Object.entries(opts.default || {})) {
    if (!allowed(key)) continue;
    for (const n of group(key)) {
      if (!allowed(n) || getPath(n) !== undefined) continue;
      store(n, Array.isArray(val) ? [...val] : val, true);
    }
  }

  return out;
}
```

I chose a few behaviours the spec left open:
- `unknown` receives the option as typed (`--name`, `--name=value`, or `-x` for each letter in a group, with any attached value included). If it returns `false`, the option and any value it would have taken are dropped.
- Alias groups are closed transitively, and any declared `boolean` or `string` member makes the whole group behave that way.
- After a `--` with `--` on, the words are collected as text. With `stopEarly` and `--` off, they go to `_` as text. Otherwise they are parsed as loose words.
- A `--` option named by `--` or `_` is ignored, since those keys are reserved for the output.
- A repeated value that is `true`, `false`, `'true'`, or `'false'` is replaced rather than collected, which I read as the "value so far is just true or false" rule.