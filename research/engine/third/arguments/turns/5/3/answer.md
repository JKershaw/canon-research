```javascript
// argv.js: parse command-line words into an options object.
// Pure ES module with no imports.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObj = (v) => typeof v === 'object' && v !== null;
const isNode = (v) => isObj(v) && !Array.isArray(v);

const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const OPTION_LIKE_RE = /^--?[^-]/; // one or two dashes, then a non-dash

const looksNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const hasUnsafePart = (parts) => parts.some((p) => UNSAFE_PARTS.has(p));
// A word that a --name (or the last letter of a single-dash group) may take as its value.
const canTakeValue = (w) => w !== undefined && w !== '--' && !OPTION_LIKE_RE.test(w);

function nameList(v) {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string');
  return [];
}

// Copy arrays and plain objects so later pushes never mutate the caller's defaults.
function clone(v) {
  if (Array.isArray(v)) return v.map(clone);
  if (isObj(v) && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {};
    for (const k of Object.keys(v)) if (k !== '__proto__') out[k] = clone(v[k]);
    return out;
  }
  return v;
}

function hasPath(root, parts) {
  let node = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!hasOwn(node, parts[i]) || !isNode(node[parts[i]])) return false;
    node = node[parts[i]];
  }
  return hasOwn(node, parts[parts.length - 1]);
}

// True if writing parts would only create missing containers and never overwrite a value.
function canFill(root, parts) {
  let node = root;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!hasOwn(node, parts[i])) return true;
    if (!isNode(node[parts[i]])) return false;
    node = node[parts[i]];
  }
  return true;
}

export default function parse(args, opts) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const o = isObj(opts) ? opts : {};
  const defaults = isObj(o.default) ? o.default : {};
  const allBools = o.boolean === true;
  const stringNames = nameList(o.string);
  const booleanNames = nameList(o.boolean);
  const stopEarly = o.stopEarly === true;
  const dashKey = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  // Alias groups: every name is tied to every name it is aliased with, directly or not.
  const links = new Map();
  const tie = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  if (isObj(o.alias)) {
    for (const [name, targets] of Object.entries(o.alias)) {
      for (const t of nameList(targets)) tie(name, t);
    }
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const next of links.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    const group = [...seen];
    for (const n of group) groupCache.set(n, group);
    return group;
  };

  const closure = (names) => new Set(names.flatMap((n) => groupOf(n)));
  const stringSet = closure(stringNames);
  const boolSet = closure(booleanNames); // listed booleans plus their aliases
  const listedBool = new Set(booleanNames); // only the names actually listed
  const knownSet = new Set([...stringNames, ...booleanNames, ...links.keys()]);

  const convert = (name, text) =>
    !stringSet.has(name) && looksNumeric(text) ? Number(text) : text;

  const result = {};
  const positional = [];
  const afterDash = [];

  // Sets one dotted name. Existing values are collected into an array unless the
  // option is boolean or its current value is a boolean.
  const setKey = (name, value) => {
    const parts = name.split('.');
    if (hasUnsafePart(parts)) return;
    let node = result;
    for (const part of parts.slice(0, -1)) {
      if (!hasOwn(node, part) || !isNode(node[part])) node[part] = {};
      node = node[part];
    }
    const leaf = parts[parts.length - 1];
    const current = hasOwn(node, leaf) ? node[leaf] : undefined;
    if (current === undefined || typeof current === 'boolean' || boolSet.has(name)) {
      node[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[leaf] = [current, value];
    }
  };

  // Sets an option under every one of its names.
  const setGroup = (name, value) => {
    for (const n of groupOf(name)) setKey(n, clone(value));
  };

  // Unknown options and words are reported through `unknown`; false drops them.
  const keep = (arg, name) => {
    if (!unknown || knownSet.has(name)) return true;
    if (allBools && /^--[^=]+$/.test(arg)) return true;
    return unknown(arg) !== false;
  };

  // Boolean options are set to their default (or false) before any word is read.
  for (const name of booleanNames) {
    const given = hasOwn(defaults, name) && defaults[name] !== undefined;
    setGroup(name, given ? defaults[name] : false);
  }

  let stopped = false;
  let dashed = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (dashed) {
      afterDash.push(arg);
      continue;
    }
    if (arg === '--') {
      dashed = true;
      continue;
    }
    if (stopped) {
      positional.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        if (keep(arg, name)) {
          setGroup(name, listedBool.has(name) ? raw !== 'false' : convert(name, raw));
        }
        continue;
      }

      if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        if (keep(arg, name)) setGroup(name, false);
        continue;
      }

      const name = arg.slice(2);
      const next = argv[i + 1];
      const boolLike = allBools || boolSet.has(name);
      let value;
      let taken = 0;
      if (!boolLike && canTakeValue(next)) {
        value = convert(name, next);
        taken = 1;
      } else if (boolLike && (next === 'true' || next === 'false')) {
        value = next === 'true';
        taken = 1;
      } else {
        value = stringSet.has(name) ? '' : true;
      }
      if (keep(arg, name)) setGroup(name, value);
      i += taken; // a dropped option also drops the word it took
      continue;
    }

    if (/^-[^-]/.test(arg)) {
      const group = arg.slice(1);
      const n = group.length;
      let ended = false;

      for (let j = 0; j < n - 1; j++) {
        const c = group[j];
        const rest = group.slice(j + 1);
        const letter = /[A-Za-z]/.test(c);
        const eqForm = letter && rest[0] === '=';
        const takesRest =
          eqForm ||
          (letter && /\d\.?$/.test(rest)) ||
          rest === '-' ||
          (!/[A-Za-z0-9_]/.test(group[j + 1]) && j + 1 < n - 1);
        if (takesRest) {
          if (keep(arg, c)) setGroup(c, convert(c, eqForm ? rest.slice(1) : rest));
          ended = true;
          break;
        }
        if (keep(arg, c)) setGroup(c, stringSet.has(c) ? '' : true);
      }

      if (!ended) {
        const key = group[n - 1];
        const next = argv[i + 1];
        const boolLike = boolSet.has(key); // boolean: true has no effect here
        let value;
        let taken = 0;
        if (!boolLike && next !== '' && canTakeValue(next)) {
          value = convert(key, next);
          taken = 1;
        } else if (boolLike && (next === 'true' || next === 'false')) {
          value = next === 'true';
          taken = 1;
        } else {
          value = stringSet.has(key) ? '' : true;
        }
        if (keep(arg, key)) setGroup(key, value);
        i += taken;
      }
      continue;
    }

    // Plain word. unknown sees it; a rejected word is dropped, but stopEarly still applies.
    if (!unknown || unknown(arg) !== false) {
      positional.push(!stringSet.has('_') && looksNumeric(arg) ? Number(arg) : arg);
    }
    if (stopEarly) stopped = true;
  }

  // Remaining defaults fill options that were not given. Aliases of booleans are skipped.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined || boolSet.has(key)) continue;
    const parts = key.split('.');
    if (hasUnsafePart(parts) || hasPath(result, parts) || !canFill(result, parts)) continue;
    setGroup(key, value);
  }

  if (dashKey) {
    result['--'] = afterDash;
  } else {
    for (const word of afterDash) positional.push(word);
  }
  result._ = positional;
  return result;
}
```

Choices where the spec was open:

- **Dotted names over a non-object:** if `--a 1` is followed by `--a.b 2`, the scalar `a` is replaced by `{ b: 2 }`. The alternative was a silent no-op or a crash. Arrays are not descended into, which avoids writing to `length`.
- **Defaults never clobber input:** a dotted default is skipped if writing it would overwrite a scalar the user supplied. Default arrays and objects are copied, so the caller's data is not mutated.
- **`unknown` per character:** for `-abc`, `unknown` is called with `'-abc'` once for each of `a`, `b` and `c`, because the argument is passed as typed.
- **`--=value`:** an empty name is allowed in the `--name=value` form, so `--=x` sets the `''` key.
- **Option named `_`:** the `_` array is assigned at the end, so an option named `_` cannot clobber positional words during parsing.