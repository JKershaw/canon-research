```javascript
// argv.js: turns command-line words into an options object.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const NUMBER_RE = /^-?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const LETTER_RE = /^\p{L}$/u;
const PUNCT_RE = /^[\p{P}\p{S}]$/u;

const toList = (v) => (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string');
const isOpt = (w) => typeof w === 'string' && w.length > 1 && w[0] === '-';
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function toNumber(text) {
  if (NUMBER_RE.test(text) || HEX_RE.test(text)) {
    const n = Number(text);
    if (Number.isFinite(n)) return n;
  }
  return text;
}

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  args = Array.isArray(args) ? args : [];

  const stopEarly = Boolean(opts.stopEarly);
  const wantDD = opts['--'] === true;
  const boolAll = opts.boolean === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const passes = (raw) => unknown === null || unknown(raw) !== false;

  // Alias groups: every name linked to another forms one group.
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const [name, targets] of Object.entries(opts.alias || {})) {
    for (const t of toList(targets)) link(name, t);
  }
  const groups = new Map();
  const group = (name) => {
    if (groups.has(name)) return groups.get(name);
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      for (const m of adj.get(queue.shift()) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          queue.push(m);
        }
      }
    }
    const members = [...seen];
    for (const m of members) groups.set(m, members);
    return members;
  };

  // Declared kinds, expanded over alias groups.
  const isStr = new Set();
  const isBool = new Set();
  for (const n of toList(opts.string)) for (const m of group(n)) isStr.add(m);
  for (const n of toList(opts.boolean)) for (const m of group(n)) isBool.add(m);
  // Only names written directly in `boolean` count for the --name=value rule.
  const boolDirect = new Set(toList(opts.boolean));

  const known = (name) => isStr.has(name) || isBool.has(name) || group(name).length > 1;
  const bad = (name) => name.split('.').some((s) => FORBIDDEN.has(s));
  const looseAsText = isStr.has('_');

  const result = {};

  const getAt = (name) => {
    let cur = result;
    for (const part of name.split('.')) {
      if (!isPlainObject(cur) || !hasOwn(cur, part)) return undefined;
      cur = cur[part];
    }
    return cur;
  };

  // assign(name, value, collect): plain set, or collect repeats into an array.
  const assign = (name, value, collect) => {
    const parts = name.split('.');
    let cur = result;
    for (let p = 0; p < parts.length - 1; p++) {
      if (!hasOwn(cur, parts[p]) || !isPlainObject(cur[parts[p]])) cur[parts[p]] = {};
      cur = cur[parts[p]];
    }
    const leaf = parts[parts.length - 1];
    const prev = hasOwn(cur, leaf) ? cur[leaf] : undefined;
    if (!collect || prev === undefined || isBool.has(name) || prev === true || prev === false) {
      cur[leaf] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      cur[leaf] = [prev, value];
    }
  };

  const put = (name, value) => {
    for (const n of group(name)) if (!bad(n)) assign(n, value, true);
  };

  const loose = [];
  const dd = [];
  let afterDD = false;
  let stopped = false;

  const peek = (i) => (i + 1 < args.length ? String(args[i + 1]) : undefined);
  // A word can be a value unless it is an option-like word; single-dash
  // options also refuse an empty word.
  const takes = (word, single) =>
    word !== undefined && !isOpt(word) && !(single && word === '');

  function doLong(arg, i) {
    const body = arg.slice(2);

    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      if (!name) return i;
      if (!known(name) && !passes(arg)) return i;
      let value;
      if (boolDirect.has(name) && !isStr.has(name)) value = text !== 'false';
      else value = isStr.has(name) ? text : toNumber(text);
      put(name, value);
      return i;
    }

    // --no-name: always false, never takes the next word.
    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      if (!known(name) && !passes(arg)) return i;
      put(name, false);
      return i;
    }

    const name = body;
    const nxt = peek(i);
    let value;
    let j = i;

    if (isStr.has(name)) {
      if (boolAll) {
        value = '';
      } else if (takes(nxt, false)) {
        value = nxt;
        j = i + 1;
      } else {
        value = '';
      }
    } else if (isBool.has(name) || boolAll) {
      value = true;
      if (nxt === 'true' || nxt === 'false') {
        value = nxt === 'true';
        j = i + 1;
      }
    } else if (takes(nxt, false)) {
      value = toNumber(nxt);
      j = i + 1;
    } else {
      value = true;
    }

    if (boolAll || known(name) || passes(arg)) put(name, value);
    return j;
  }

  function doShort(arg, i) {
    const chars = Array.from(arg.slice(1));
    const nxt = peek(i);
    let j = i;

    for (let k = 0; k < chars.length; k++) {
      const c = chars[k];
      const restChars = chars.slice(k + 1);
      const rest = restChars.join('');

      // A letter takes the rest of the group when it starts with punctuation
      // or ends in a digit.
      if (LETTER_RE.test(c) && rest && (PUNCT_RE.test(restChars[0]) || /\d$/.test(rest))) {
        const text = restChars[0] === '=' ? rest.slice(1) : rest;
        const value = isStr.has(c) ? text : toNumber(text);
        if (known(c) || passes(arg)) put(c, value);
        break;
      }

      if (k === chars.length - 1) {
        let value;
        if (isStr.has(c)) {
          if (takes(nxt, true)) {
            value = nxt;
            j = i + 1;
          } else {
            value = '';
          }
        } else if (isBool.has(c)) {
          value = true;
          if (nxt === 'true' || nxt === 'false') {
            value = nxt === 'true';
            j = i + 1;
          }
        } else if (takes(nxt, true)) {
          value = toNumber(nxt);
          j = i + 1;
        } else {
          value = true;
        }
        if (known(c) || passes(arg)) put(c, value);
      } else if (known(c) || passes(arg)) {
        put(c, isStr.has(c) ? '' : true);
      }
    }
    return j;
  }

  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);

    if (afterDD) {
      (wantDD ? dd : loose).push(arg);
      continue;
    }
    if (arg === '--') {
      afterDD = true;
      continue;
    }
    if (stopped) {
      loose.push(arg);
      continue;
    }
    if (!isOpt(arg)) {
      if (passes(arg)) loose.push(looseAsText ? arg : toNumber(arg));
      if (stopEarly) stopped = true;
      continue;
    }
    i = arg.startsWith('--') ? doLong(arg, i) : doShort(arg, i);
  }

  // Defaults fill only what was not typed.
  for (const [key, value] of Object.entries(opts.default || {})) {
    for (const n of group(key)) {
      if (!bad(n) && getAt(n) === undefined) assign(n, value, false);
    }
  }

  // Declared booleans that never appeared are false.
  for (const n of isBool) {
    if (!isStr.has(n) && !bad(n) && getAt(n) === undefined) assign(n, false, false);
  }

  result._ = loose;
  if (wantDD) result['--'] = dd;
  return result;
}
```

Where the spec left things open, I chose the following:
- `--no-x=value` is treated as a literal option named `no-x`. The negation form only applies without an equals sign.
- `--name=` with a `boolean` name gives `true`, since only the exact word `false` makes it false.
- A `string` option under `boolean: true` never takes the next word, even `true` or `false`.
- Digits can be the last letter of a group and take the next word, as in `-5 foo`.
- A name that is `--` followed by nothing but `=` (such as `--=x`) is ignored.