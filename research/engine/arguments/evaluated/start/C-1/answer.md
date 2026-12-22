```javascript
/**
 * Parse command-line words into an options object (minimist-style).
 *
 *   parse(args, opts) -> { _: [...], [name]: value, ... }
 *
 * opts (all optional):
 *   string     Name or names that always take a string value.
 *   boolean    Name or names that are flags. `true` makes every option a flag.
 *   alias      { name: other | [others] }. Aliased names share one value.
 *   default    { name: value }. Used when an option never appears.
 *   stopEarly  true: stop parsing options at the first positional word and
 *              pass every later word, unparsed, into `_`.
 *   '--'       true: words after a bare `--` go into result['--'].
 *              false (default): they are appended to `_`.
 *   unknown    function(token). Called for each option that is not declared
 *              anywhere. Returning false drops that option, and the following
 *              word is not taken as its value.
 *
 * Value rules:
 *   --name value, --name=value, -n value, -nvalue, -n=value
 *   -abc           sets a, b and c to true when they are flags
 *   --no-name      sets name to false when name is a boolean
 *   --name         with no value: true (for booleans and untyped options)
 *   string options always take a string ('' when no value follows)
 *   untyped        numeric-looking values become numbers
 *   repeats        a non-boolean option given several times becomes an array
 *   booleans       default to false when absent (unless a default is given)
 *   strings        stay absent when absent (unless a default is given)
 *   positionals    always strings, never converted
 */

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const LONG_RE = /^--[^=]/;
const SHORT_RE = /^-[^-=]/;
const FALSY = new Set(['', '0', 'false']);

const isNumeric = (t) => NUMBER_RE.test(t);
const looksLikeOption = (t) =>
  t === '--' || ((LONG_RE.test(t) || SHORT_RE.test(t)) && !isNumeric(t));
const coerce = (t) => (isNumeric(t) ? Number(t) : t);
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const toList = (x) =>
  x === undefined || x === null || typeof x === 'boolean'
    ? []
    : (Array.isArray(x) ? x : [x]).map(String);

export default function parse(args = [], opts = {}) {
  const o = opts ?? {};
  const argv = (args ?? []).map(String);
  const allBooleans = o.boolean === true;
  const strings = toList(o.string);
  const bools = allBooleans ? [] : toList(o.boolean);
  const defaults = o.default ?? {};
  const stopEarly = o.stopEarly === true;
  const keepDashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  // ---- Alias groups (union-find) -----------------------------------------
  const parent = new Map();
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    let root = name;
    while (parent.get(root) !== root) root = parent.get(root);
    for (let cur = name; cur !== root; ) {
      const next = parent.get(cur);
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  for (const [name, targets] of Object.entries(o.alias ?? {})) {
    for (const target of toList(targets)) {
      const a = find(name);
      const b = find(target);
      if (a !== b) parent.set(b, a);
    }
  }

  const canon = (name) => (parent.has(name) ? find(name) : name);
  const members = new Map();
  for (const name of [...parent.keys()]) {
    const root = find(name);
    if (!members.has(root)) members.set(root, []);
    members.get(root).push(name);
  }
  const namesFor = (key) => members.get(key) ?? [key];

  // ---- Option type helpers -----------------------------------------------
  const stringRoots = new Set(strings.map((n) => canon(n)));
  const boolRoots = new Set(bools.map((n) => canon(n)));
  const isString = (n) => stringRoots.has(canon(n));
  const isBool = (n) =>
    !isString(n) && (allBooleans || boolRoots.has(canon(n)));
  const known = (n) =>
    allBooleans ||
    parent.has(n) ||
    strings.includes(n) ||
    bools.includes(n) ||
    hasOwn(defaults, n);
  const dropUnknown = (name, token) =>
    !known(name) && unknown !== null && unknown(token) === false;

  // ---- Storage -----------------------------------------------------------
  const values = new Map(); // canonical key -> value
  const put = (name, value) => {
    const key = canon(name);
    if (key === '__proto__') return;
    if (isBool(name) || !values.has(key)) {
      values.set(key, value);
      return;
    }
    const prev = values.get(key);
    if (Array.isArray(prev)) prev.push(value);
    else values.set(key, [prev, value]);
  };

  // Stores one option's value. Returns 1 if `next` was consumed, else 0.
  const assign = (name, inline, next) => {
    if (isBool(name)) {
      if (inline !== undefined) {
        put(name, !FALSY.has(inline));
        return 0;
      }
      if (next === 'true' || next === 'false') {
        put(name, next === 'true');
        return 1;
      }
      put(name, true);
      return 0;
    }

    if (isString(name)) {
      if (inline !== undefined) {
        put(name, inline);
        return 0;
      }
      if (next !== undefined && next !== '--') {
        put(name, next);
        return 1;
      }
      put(name, '');
      return 0;
    }

    // Untyped option.
    if (inline !== undefined) {
      put(name, coerce(inline));
      return 0;
    }
    if (next !== undefined && !looksLikeOption(next)) {
      put(name, coerce(next));
      return 1;
    }
    put(name, true);
    return 0;
  };

  // ---- Token handlers ----------------------------------------------------
  const handleLong = (token, next) => {
    const body = token.slice(2);
    const eq = body.indexOf('=');
    const name = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);

    if (inline === undefined && name.startsWith('no-') && isBool(name.slice(3))) {
      put(name.slice(3), false);
      return 0;
    }
    if (dropUnknown(name, token)) return 0;
    return assign(name, inline, next);
  };

  const handleShort = (token, next) => {
    const s = token.slice(1);
    for (let j = 0; j < s.length; j++) {
      const ch = s[j];
      const tail = s.slice(j + 1);

      if (dropUnknown(ch, `-${ch}`)) continue;

      if (tail === '') return assign(ch, undefined, next);

      if (tail[0] === '=') {
        assign(ch, tail.slice(1), undefined);
        return 0;
      }

      // A flag in the middle of a group is set and the group continues.
      // A value-taking option takes the rest of the group as its value.
      // An unknown letter takes the rest only when it looks like a number.
      if (isBool(ch) || (!known(ch) && !isNumeric(tail))) {
        assign(ch, undefined, undefined);
        continue;
      }
      assign(ch, tail, undefined);
      return 0;
    }
    return 0;
  };

  // ---- Main loop ---------------------------------------------------------
  const positionals = [];
  let afterDashDash = [];

  for (let i = 0; i < argv.length; ) {
    const token = argv[i];

    if (token === '--') {
      afterDashDash = argv.slice(i + 1);
      break;
    }

    const next = argv[i + 1];
    let used = 0;

    if (LONG_RE.test(token)) {
      used = handleLong(token, next);
    } else if (SHORT_RE.test(token) && !isNumeric(token)) {
      used = handleShort(token, next);
    } else {
      positionals.push(token);
      if (stopEarly) {
        for (let k = i + 1; k < argv.length; k++) positionals.push(argv[k]);
        break;
      }
    }

    i += 1 + used;
  }

  // ---- Defaults and boolean fallbacks ------------------------------------
  for (const name of Object.keys(defaults)) {
    const key = canon(name);
    if (!values.has(key)) {
      const v = defaults[name];
      values.set(key, Array.isArray(v) ? [...v] : v);
    }
  }
  for (const name of bools) {
    if (!isString(name) && !values.has(canon(name))) {
      values.set(canon(name), false);
    }
  }

  // ---- Build the result --------------------------------------------------
  const out = {};
  for (const [key, value] of values) {
    for (const name of namesFor(key)) {
      if (name === '__proto__') continue;
      out[name] = Array.isArray(value) ? [...value] : value;
    }
  }

  if (keepDashDash) {
    out['--'] = afterDashDash;
  } else {
    for (const t of afterDashDash) positionals.push(t);
  }
  out._ = positionals;

  return out;
}
```