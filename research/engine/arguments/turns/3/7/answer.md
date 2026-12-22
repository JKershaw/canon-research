```javascript
// parse.mjs
// Command-line argument parser. Turns argv words into an object.
//
// Choices made where the spec was open:
// - Option names that go through `__proto__` or `constructor`, or that contain
//   an empty segment (e.g. `--a..b`), are ignored. Any value they would take is
//   still consumed so that the remaining words keep their meaning.
// - Assigning through a dotted name replaces a non-object intermediate value
//   (e.g. `--a 1 --a.b 2` gives `{a: {b: 2}}`).
// - Each alias of an option receives the same value, with the repeat rules
//   applied independently per name.
// - A string option that is left without a value becomes `''`, and string
//   options that are never typed are not added to the result.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const UNSAFE = new Set(['__proto__', 'constructor']);

function toValue(text) {
  if (HEX_RE.test(text)) return parseInt(text.slice(2), 16);
  if (NUMBER_RE.test(text)) {
    const n = Number(text);
    if (Number.isFinite(n)) return n;
  }
  return text;
}

const isOptionWord = (w) => w.length > 1 && w[0] === '-';
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const unsafePath = (path) => path.some((p) => p === '' || UNSAFE.has(p));

function hasPath(obj, path) {
  let cur = obj;
  for (const p of path) {
    if (!isPlainObject(cur) || !hasOwn(cur, p)) return false;
    cur = cur[p];
  }
  return true;
}

function ensureParent(obj, path) {
  let cur = obj;
  for (let i = 0; i < path.length - 1; i++) {
    if (!isPlainObject(cur[path[i]])) cur[path[i]] = {};
    cur = cur[path[i]];
  }
  return cur;
}

function assign(obj, path, value) {
  const parent = ensureParent(obj, path);
  parent[path[path.length - 1]] = value;
}

// Repeat rule: first value sets; a boolean (declared, or existing true/false)
// is replaced; otherwise values collect into an array in order.
function collect(obj, path, value, replace) {
  const parent = ensureParent(obj, path);
  const leaf = path[path.length - 1];
  if (!hasOwn(parent, leaf)) {
    parent[leaf] = value;
    return;
  }
  const prev = parent[leaf];
  if (replace || typeof prev === 'boolean') parent[leaf] = value;
  else if (Array.isArray(prev)) prev.push(value);
  else parent[leaf] = [prev, value];
}

export default function parse(args = [], opts = {}) {
  opts = opts ?? {};
  const argv = Array.from(args, String);

  const list = (v) => {
    if (v === undefined || v === null || typeof v === 'boolean') return [];
    return (Array.isArray(v) ? v : [v]).map(String);
  };

  const boolOpt = opts.boolean;
  const boolAll = boolOpt === true;
  const boolDecl = new Set(typeof boolOpt === 'boolean' ? [] : list(boolOpt));
  const strDecl = new Set(list(opts.string));
  const stopEarly = !!opts.stopEarly;
  const dashDash = !!opts['--'];
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const reject = (arg) => unknown !== null && unknown(arg) === false;

  // Alias groups: every name in a group shares the same set object.
  const groups = new Map();
  const link = (a, b) => {
    const ga = groups.get(a) ?? new Set([a]);
    const gb = groups.get(b) ?? new Set([b]);
    if (ga === gb) return;
    for (const n of gb) {
      ga.add(n);
      groups.set(n, ga);
    }
    groups.set(a, ga);
  };
  for (const [k, v] of Object.entries(opts.alias ?? {})) {
    for (const a of list(v)) link(k, a);
  }

  const group = (n) => [...(groups.get(n) ?? [n])];
  const expandAll = (names) => {
    const s = new Set();
    for (const n of names) for (const m of group(n)) s.add(m);
    return s;
  };
  const strSet = expandAll(strDecl);
  const boolSet = expandAll(boolDecl);
  const strAll = strSet.has('_');
  const isKnown = (n) => strSet.has(n) || boolSet.has(n) || groups.has(n);
  const cast = (name, text) => (strSet.has(name) ? text : toValue(text));

  const out = { _: [] };
  if (dashDash) out['--'] = [];

  const setOpt = (name, value, replace) => {
    for (const n of group(name)) {
      const p = n.split('.');
      if (unsafePath(p)) continue;
      collect(out, p, value, replace);
    }
  };

  const separate = (from) => {
    const tail = argv.slice(from);
    (dashDash ? out['--'] : out._).push(...tail);
  };

  // Returns the index of the last argument consumed.
  const longOpt = (i) => {
    const arg = argv[i];
    const eq = arg.indexOf('=');

    if (eq !== -1) {
      const name = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      if (!isKnown(name) && reject(arg)) return i;
      // Exact name check: an alias does not make --alias=value boolean.
      const value = boolDecl.has(name) ? text !== 'false' : cast(name, text);
      setOpt(name, value, boolSet.has(name));
      return i;
    }

    if (arg.startsWith('--no-') && arg.length > 5) {
      const name = arg.slice(5);
      if (!(isKnown(name) || boolAll) && reject(arg)) return i;
      setOpt(name, false, boolSet.has(name) || boolAll);
      return i;
    }

    const name = arg.slice(2);
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    const cand = next !== undefined && !isOptionWord(next);
    const isStr = strSet.has(name);
    const isBool = boolSet.has(name) || boolAll;
    let take = false;
    let value;

    if (isStr) {
      take = cand && !boolAll;
      value = take ? next : '';
    } else if (isBool) {
      take = next === 'true' || next === 'false';
      value = take ? next === 'true' : true;
    } else {
      take = cand;
      value = take ? toValue(next) : true;
    }

    const end = take ? i + 1 : i;
    const known = isKnown(name) || boolAll;
    if (!known && reject(arg)) return end;
    setOpt(name, value, isBool);
    return end;
  };

  // Returns the index of the last argument consumed.
  const shortOpt = (i) => {
    const arg = argv[i];
    const body = arg.slice(1);
    let end = i;

    for (let j = 0; j < body.length; j++) {
      const ch = body[j];
      const rest = body.slice(j + 1);
      const isLast = rest === '';
      const known = isKnown(ch);

      // A letter takes the rest of the group as its value when the rest
      // starts with punctuation (a leading '=' is dropped) or ends in a digit.
      if (!isLast && /[A-Za-z]/.test(ch) && (/^[^A-Za-z0-9]/.test(rest) || /\d$/.test(rest))) {
        const text = rest[0] === '=' ? rest.slice(1) : rest;
        if (!known && reject(arg)) return end;
        setOpt(ch, cast(ch, text), boolSet.has(ch));
        return end;
      }

      let take = false;
      let value;
      if (isLast) {
        const next = i + 1 < argv.length ? argv[i + 1] : undefined;
        // A single-dash option does not take an empty word.
        const cand = next !== undefined && next !== '' && !isOptionWord(next);
        if (strSet.has(ch)) {
          take = cand;
          value = take ? next : '';
        } else if (boolSet.has(ch)) {
          take = next === 'true' || next === 'false';
          value = take ? next === 'true' : true;
        } else {
          take = cand;
          value = take ? toValue(next) : true;
        }
      } else {
        value = strSet.has(ch) ? '' : true;
      }

      if (take) end = i + 1;
      if (!known && reject(arg)) continue;
      setOpt(ch, value, boolSet.has(ch));
    }
    return end;
  };

  let stopped = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (stopped) {
      if (arg === '--') {
        separate(i + 1);
        break;
      }
      out._.push(arg);
      continue;
    }

    if (arg === '--') {
      separate(i + 1);
      break;
    }
    if (arg.startsWith('--')) {
      i = longOpt(i);
      continue;
    }
    if (isOptionWord(arg)) {
      i = shortOpt(i);
      continue;
    }

    // Loose word.
    if (!reject(arg)) out._.push(strAll ? arg : toValue(arg));
    if (stopEarly) stopped = true;
  }

  // Defaults apply only when no name in the alias group is present.
  for (const [key, value] of Object.entries(opts.default ?? {})) {
    const names = group(key);
    if (names.some((n) => hasPath(out, n.split('.')))) continue;
    for (const n of names) {
      const p = n.split('.');
      if (unsafePath(p)) continue;
      assign(out, p, Array.isArray(value) ? [...value] : value);
    }
  }

  // Declared booleans that were not typed and have no default become false.
  for (const n of boolSet) {
    const p = n.split('.');
    if (unsafePath(p) || hasPath(out, p)) continue;
    assign(out, p, false);
  }

  return out;
}
```