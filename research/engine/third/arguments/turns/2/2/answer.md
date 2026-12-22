```javascript
// argv.js: turns the words typed after a command into an options object.
//
// Choices made where the spec left room:
// - Under boolean: true, names listed in `string` still take text. Only the
//   other long options take true/false.
// - `--no-x` is read as "not x" unless `no-x` is itself a configured name.
// - Numbers that overflow to Infinity stay as text.
// - Option names that would touch the prototype chain, or that are empty
//   dotted segments, are ignored. So are option names `_` and `--`, which
//   belong to the output structure.
// - Non-string elements in `args` throw a TypeError.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const NOT_A_VALUE_RE = /^--?[^-]/; // "-x", "--x", "-5": cannot be a value
const LETTER_RE = /^[A-Za-z]$/;
const WORD_CHAR_RE = /^[A-Za-z0-9_]$/;
const ENDS_IN_DIGIT_RE = /\d\.?$/;
const POISON = new Set(['__proto__', 'constructor']);
const RESERVED_TOP = new Set(['_', '--']);

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const define = (o, k, v) =>
  Object.defineProperty(o, k, { value: v, writable: true, enumerable: true, configurable: true });
const isPlainObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const strList = (x) =>
  (x === undefined || x === null ? [] : Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');

function toNumber(text) {
  if (NUMBER_RE.test(text) || HEX_RE.test(text)) {
    const n = Number(text);
    if (Number.isFinite(n)) return n;
  }
  return text;
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) throw new TypeError('parse: args must be an array of strings');
  for (const a of args) {
    if (typeof a !== 'string') throw new TypeError('parse: every argument must be a string');
  }
  opts = opts && typeof opts === 'object' ? opts : {};

  const boolAll = opts.boolean === true;
  const stringSet = new Set(strList(opts.string));
  const boolSet = new Set(boolAll ? [] : strList(opts.boolean));
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const dashSetting = opts['--'] === true;
  const aliasIn = isPlainObj(opts.alias) ? opts.alias : {};
  const defaults = isPlainObj(opts.default) ? opts.default : {};

  // Alias graph -> every name maps to the shared array of its whole group.
  const links = new Map();
  const link = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  const known = new Set([...stringSet, ...boolSet]);
  for (const key of Object.keys(aliasIn)) {
    known.add(key);
    for (const target of strList(aliasIn[key])) {
      known.add(target);
      link(key, target);
    }
  }

  const groups = new Map();
  const groupOf = (name) => {
    if (groups.has(name)) return groups.get(name);
    const members = [name];
    const seen = new Set(members);
    for (let i = 0; i < members.length; i++) {
      for (const next of links.get(members[i]) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          members.push(next);
        }
      }
    }
    for (const m of members) groups.set(m, members);
    return members;
  };
  const isStr = (name) => groupOf(name).some((n) => stringSet.has(n));
  const isBool = (name) => groupOf(name).some((n) => boolSet.has(n));
  const textValue = (name, text) => (isStr(name) ? text : toNumber(text));
  const rejects = (arg, knownFlag) => !knownFlag && unknown !== null && unknown(arg) === false;

  const out = {};
  const positional = [];
  const afterDash = [];
  const given = new Set(); // alias groups set from the command line
  define(out, '_', positional);

  function setPath(name, value, replace) {
    const parts = name.split('.');
    if (parts.some((p) => p === '' || POISON.has(p)) || RESERVED_TOP.has(parts[0])) return;
    let cur = out;
    for (const p of parts.slice(0, -1)) {
      if (!hasOwn(cur, p) || !isPlainObj(cur[p])) define(cur, p, {});
      cur = cur[p];
    }
    const leaf = parts[parts.length - 1];
    if (!hasOwn(cur, leaf)) define(cur, leaf, value);
    else if (replace || typeof cur[leaf] === 'boolean') define(cur, leaf, value);
    else if (Array.isArray(cur[leaf])) cur[leaf].push(value);
    else define(cur, leaf, [cur[leaf], value]);
  }

  function setOption(name, value) {
    const group = groupOf(name);
    const replace = isBool(name);
    for (const n of group) setPath(n, value, replace);
    given.add(group);
  }

  function fill(group, value) {
    if (given.has(group)) return;
    for (const n of group) setPath(n, value, true);
  }

  // Works out what an option takes from the following word.
  function resolveNext(name, next, single) {
    if (isBool(name) || (!single && boolAll && !isStr(name))) {
      if (next === 'true' || next === 'false') return { value: next === 'true', take: true };
      return { value: true, take: false };
    }
    const takes =
      next !== undefined && next !== '--' && !NOT_A_VALUE_RE.test(next) && !(single && next === '');
    if (takes) return { value: textValue(name, next), take: true };
    return { value: isStr(name) ? '' : true, take: false };
  }

  // Returns the index of the last word consumed.
  function longArg(arg, i) {
    const body = arg.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      if (rejects(arg, known.has(name))) return i;
      const value = boolSet.has(name) ? text !== 'false' : textValue(name, text);
      setOption(name, value);
      return i;
    }

    let name = body;
    let negate = false;
    if (!known.has(body) && body.length > 3 && body.startsWith('no-')) {
      name = body.slice(3);
      negate = true;
    }
    const knownFlag = boolAll || known.has(name);

    if (negate) {
      if (rejects(arg, knownFlag)) return i;
      setOption(name, false);
      return i;
    }

    const r = resolveNext(name, args[i + 1], false);
    if (rejects(arg, knownFlag)) return r.take ? i + 1 : i;
    setOption(name, r.value);
    return r.take ? i + 1 : i;
  }

  // Returns the index of the last word consumed.
  function shortArg(arg, i) {
    const body = arg.slice(1);
    const last = body.length - 1;

    for (let j = 0; j <= last; j++) {
      const c = body[j];

      if (j === last) {
        const r = resolveNext(c, args[i + 1], true);
        if (rejects(arg, known.has(c))) return r.take ? i + 1 : i;
        setOption(c, r.value);
        return r.take ? i + 1 : i;
      }

      const rest = body.slice(j + 1);
      const letter = LETTER_RE.test(c);
      let value;
      if (letter && rest[0] === '=') value = textValue(c, rest.slice(1));
      else if (letter && ENDS_IN_DIGIT_RE.test(rest)) value = textValue(c, rest);
      else if (rest === '-') value = textValue(c, rest);
      else if (rest.length >= 2 && !WORD_CHAR_RE.test(rest[0])) value = textValue(c, rest);

      if (value !== undefined) {
        if (!rejects(arg, known.has(c))) setOption(c, value);
        return i; // the rest of the group was this character's value
      }

      // Characters before the last never take a value.
      if (!rejects(arg, known.has(c))) setOption(c, isStr(c) ? '' : true);
    }
    return i;
  }

  let dashSeen = false;
  let stopped = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (dashSeen) {
      afterDash.push(arg);
      continue;
    }
    if (arg === '--') {
      dashSeen = true;
      continue;
    }
    if (stopped) {
      positional.push(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      i = longArg(arg, i);
      continue;
    }
    if (arg.length > 1 && arg[0] === '-') {
      i = shortArg(arg, i);
      continue;
    }

    // Plain word.
    if (stopEarly) stopped = true;
    if (unknown === null || unknown(arg) !== false) {
      positional.push(stringSet.has('_') ? arg : toNumber(arg));
    }
  }

  if (dashSetting) {
    define(out, '--', afterDash);
  } else {
    for (const a of afterDash) positional.push(a);
  }

  // Boolean options default to false unless their listed name has a default.
  for (const b of boolSet) {
    if (!hasOwn(defaults, b)) fill(groupOf(b), false);
  }
  // Other defaults fill in whole alias groups. Defaults under unlisted
  // aliases of boolean options are ignored.
  for (const k of Object.keys(defaults)) {
    if (isBool(k)) {
      if (boolSet.has(k)) fill(groupOf(k), defaults[k]);
    } else {
      fill(groupOf(k), defaults[k]);
    }
  }

  return out;
}
```