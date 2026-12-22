```javascript
// argv.js: turns the words typed after a command into an object.

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const UNSAFE_PARTS = new Set(['__proto__', 'constructor', 'prototype']);

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isOption = (w) => w.length > 1 && w[0] === '-';
const toNames = (x) =>
  (x == null ? [] : Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');
const clone = (v) => (v !== null && typeof v === 'object' ? structuredClone(v) : v);

// Numbers: decimal, leading zeros, lowercase exponent, or 0x hex without a sign.
function coerce(s) {
  if (HEX.test(s)) return parseInt(s.slice(2), 16);
  if (NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

// Names that could alter prototypes or clobber the result's reserved keys are ignored.
function safeName(name) {
  if (typeof name !== 'string' || name === '') return false;
  const parts = name.split('.');
  return (
    parts[0] !== '_' &&
    parts[0] !== '--' &&
    parts.every((p) => p !== '' && !UNSAFE_PARTS.has(p))
  );
}

export default function parse(args = [], opts = {}) {
  args = args ?? [];
  opts = opts ?? {};

  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const wantDashDash = opts['--'] === true;
  const allBool = opts.boolean === true;

  // Alias groups: every name in a group shares one value and one type.
  const groups = new Map();
  const groupOf = (n) => groups.get(n) ?? new Set([n]);
  const link = (a, b) => {
    const sa = groupOf(a);
    const sb = groupOf(b);
    if (sa === sb) return;
    for (const n of sb) {
      sa.add(n);
      groups.set(n, sa);
    }
    groups.set(a, sa);
  };
  if (isObj(opts.alias)) {
    for (const [key, val] of Object.entries(opts.alias)) {
      for (const t of toNames(val)) link(key, t);
    }
  }

  const expand = (list) => {
    const set = new Set();
    for (const n of list) for (const m of groupOf(n)) set.add(m);
    return set;
  };

  const strNames = expand(toNames(opts.string));
  const boolDeclared = toNames(opts.boolean);
  const boolNames = expand(boolDeclared);
  const directBool = new Set(boolDeclared);
  const known = new Set([...strNames, ...boolNames, ...groups.keys()]);
  const keepLoose = strNames.has('_');
  const defaults = isObj(opts.default) ? opts.default : {};

  const out = { _: [] };
  const dd = [];

  // Nested paths: "a.b" -> out.a.b
  const getPath = (name) => {
    let o = out;
    for (const k of name.split('.')) {
      if (!isObj(o) || !hasOwn(o, k)) return undefined;
      o = o[k];
    }
    return o;
  };
  const setPath = (name, value) => {
    const ks = name.split('.');
    let o = out;
    for (let j = 0; j < ks.length - 1; j++) {
      if (!hasOwn(o, ks[j]) || !isObj(o[ks[j]])) o[ks[j]] = {};
      o = o[ks[j]];
    }
    o[ks[ks.length - 1]] = value;
  };

  // Repeats collect into an array, except boolean options and true/false values,
  // which are replaced by the latest value.
  const put = (name, value, isBool) => {
    const prev = getPath(name);
    let next;
    if (prev === undefined || isBool || prev === true || prev === false) next = value;
    else if (Array.isArray(prev)) next = [...prev, value];
    else next = [prev, value];
    for (const n of groupOf(name)) {
      if (safeName(n)) setPath(n, Array.isArray(next) ? [...next] : next);
    }
  };

  const commit = (name, value, isBool, isKnown, token) => {
    if (!safeName(name)) return;
    if (!isKnown && unknown && unknown(token) === false) return;
    put(name, value, isBool);
  };

  // Returns the index of the last argument consumed.
  const parseLong = (token, i) => {
    const body = token.slice(2);

    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      let value;
      if (strNames.has(name)) value = raw;
      else if (directBool.has(name)) value = raw !== 'false';
      else value = coerce(raw);
      commit(name, value, boolNames.has(name), known.has(name), token);
      return i;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      if (safeName(name)) put(name, false, boolNames.has(name));
      return i;
    }

    const name = body;
    const isBool = boolNames.has(name) || allBool;
    const isStr = strNames.has(name);
    const next = i + 1 < args.length ? String(args[i + 1]) : undefined;
    let value;
    let used = 0;

    if (isStr) {
      if (allBool) {
        value = '';
      } else if (next !== undefined && !isOption(next)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (isBool) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        used = 1;
      } else {
        value = true;
      }
    } else if (next !== undefined && !isOption(next)) {
      value = coerce(next);
      used = 1;
    } else {
      value = true;
    }

    commit(name, value, isBool, known.has(name) || allBool, token);
    return i + used;
  };

  // Returns the index of the last argument consumed.
  const parseShort = (token, i) => {
    const chars = Array.from(token.slice(1));

    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      const tail = chars.slice(k + 1).join('');
      const isBool = boolNames.has(ch);
      const isKnown = known.has(ch);

      // A letter takes the rest of the group when the rest starts with punctuation
      // or ends in a digit. A leading "=" is dropped.
      if (tail !== '' && /\p{L}/u.test(ch) && (/^[\p{P}\p{S}]/u.test(tail) || /\d$/.test(tail))) {
        const raw = tail.startsWith('=') ? tail.slice(1) : tail;
        commit(ch, strNames.has(ch) ? raw : coerce(raw), isBool, isKnown, token);
        return i;
      }

      // Any other letter in the middle of the group is a flag.
      if (tail !== '') {
        commit(ch, strNames.has(ch) ? '' : true, isBool, isKnown, token);
        continue;
      }

      // The last letter may take the next word.
      const next = i + 1 < args.length ? String(args[i + 1]) : undefined;
      let value;
      let used = 0;

      if (strNames.has(ch)) {
        if (next !== undefined && next !== '' && !isOption(next)) {
          value = next;
          used = 1;
        } else {
          value = '';
        }
      } else if (isBool) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          used = 1;
        } else {
          value = true;
        }
      } else if (next !== undefined && next !== '' && !isOption(next)) {
        value = coerce(next);
        used = 1;
      } else {
        value = true;
      }

      commit(ch, value, isBool, isKnown, token);
      return i + used;
    }

    return i;
  };

  // Main loop
  let ddSeen = false;
  let stopped = false;

  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);

    if (ddSeen) {
      (wantDashDash ? dd : out._).push(arg);
      continue;
    }
    if (arg === '--') {
      ddSeen = true;
      continue;
    }
    if (stopped) {
      out._.push(arg);
      continue;
    }

    if (!isOption(arg)) {
      if (stopEarly) stopped = true;
      if (!unknown || unknown(arg) !== false) {
        out._.push(keepLoose ? arg : coerce(arg));
      }
      continue;
    }

    i = arg.startsWith('--') ? parseLong(arg, i) : parseShort(arg, i);
  }

  // Defaults fill in only what was not typed.
  for (const [key, value] of Object.entries(defaults)) {
    if (!safeName(key)) continue;
    const group = [...groupOf(key)].filter(safeName);
    if (group.some((n) => getPath(n) !== undefined)) continue;
    for (const n of group) setPath(n, clone(value));
  }

  // Declared booleans that were never set become false.
  for (const name of boolDeclared) {
    const group = [...groupOf(name)].filter(safeName);
    if (group.some((n) => getPath(n) !== undefined)) continue;
    for (const n of group) setPath(n, false);
  }

  if (wantDashDash) out['--'] = dd;
  return out;
}
```

Choices I made where the spec left room:

- **Prototype safety:** `prototype` is rejected along with `__proto__` and `constructor`. Empty dot segments and the names `_` and `--` are also ignored.
- **`--no-name`:** it never calls `unknown`, since the spec says it sets the value for any option.
- **Ignored options:** an option with an unsafe name still consumes its value, so the value does not leak into `_`.
- **Numbers:** a value that matches the number rules but overflows to Infinity stays as text.
- **Untyped strings:** a string option that is never typed and has no default is left absent, not set to empty text.
- **Digits in short groups:** a digit in the last position can take the next word, as the spec's "only the last one" rule implies. Only letters take attached values.