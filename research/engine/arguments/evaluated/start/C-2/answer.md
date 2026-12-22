```javascript
// parse.js: turn command-line words into an options object.
//
// parse(args, opts?)
//   string     name | name[]            values are always kept as strings
//   boolean    name | name[] | true     flags; `true` makes every declared option a flag
//   alias      { name: name | name[] }  names that refer to the same option (symmetric)
//   default    { name: value }          used when an option never appears
//   stopEarly  boolean                  stop at the first positional; the rest go to `_` verbatim
//   '--'       boolean                  true: words after `--` go to result['--'];
//                                       false (default): they are appended to `_`
//   unknown    (token) => any           called for each undeclared option with its token
//                                       (e.g. "--foo" or "-x"); return false to drop it
//
// Behaviour choices:
//   --name=value, --name value, -n value, -n5, -n=5, -abc (cluster), --no-name => false
//   Repeated options collect into an array.
//   For non-string options, a value becomes a number only if it round-trips exactly
//   ("42" -> 42; "1.50", "007", "1e3" stay strings). `_` entries are always strings.
//   Booleans default to false unless a default is given.
//   A string option with no value becomes ''; any other option with no value becomes true.
//   A value is never taken from a flag-looking word ("-x", "--x"). Negative numbers
//   ("-5") are values, and a lone "-" is a positional.
//   Undeclared short flags are booleans, except the last letter of a cluster,
//   which may take the next word as its value.
//   If a name is declared both string and boolean, string wins.
//   Keys are defined as own data properties, so "__proto__" cannot pollute prototypes.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const define = (obj, key, value) =>
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });

// Accepts a name, an array of names, or junk; returns only the string names.
const names = (x) => (Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');

const isFlag = (s) => s.length > 1 && s[0] === '-' && !/^-\d/.test(s);
const isValue = (s) => s !== undefined && !isFlag(s);

const coerce = (s) => {
  const n = Number(s);
  return Number.isFinite(n) && String(n) === s ? n : s;
};

// Builds a map from each name to the shared Set of all names in its alias group.
function buildAliasGroups(aliasOpt) {
  const groups = new Map();
  const link = (a, b) => {
    const ga = groups.get(a) ?? new Set([a]);
    const gb = groups.get(b) ?? new Set([b]);
    if (ga === gb) return;
    const merged = new Set([...ga, ...gb]);
    for (const n of merged) groups.set(n, merged);
  };
  for (const [name, targets] of Object.entries(aliasOpt ?? {})) {
    for (const t of names(targets)) link(name, t);
  }
  return groups;
}

export default function parse(args, opts) {
  const o = opts ?? {};
  const argv = Array.from(args ?? [], String);

  const groups = buildAliasGroups(o.alias);
  const groupOf = (name) => groups.get(name) ?? new Set([name]);
  const expand = (list) => new Set(list.flatMap((n) => [...groupOf(n)]));

  const stringNames = expand(names(o.string));
  const boolAll = o.boolean === true;
  const boolNames = new Set(
    [...expand(boolAll ? [] : names(o.boolean))].filter((n) => !stringNames.has(n)),
  );
  const defaults = o.default ?? {};
  const stopEarly = o.stopEarly === true;
  const collectDashDash = o['--'] === true;
  const onUnknown = typeof o.unknown === 'function' ? o.unknown : null;

  const isString = (n) => stringNames.has(n);
  const isBool = (n) => !stringNames.has(n) && (boolAll || boolNames.has(n));
  const isKnown = (n) =>
    stringNames.has(n) || boolNames.has(n) || boolAll || groups.has(n) || hasOwn(defaults, n);

  const valueFor = (name, s) => {
    if (isBool(name)) return s !== 'false';
    if (isString(name)) return s;
    return coerce(s);
  };

  const out = {};

  const store = (name, value, token) => {
    if (!isKnown(name) && onUnknown && onUnknown(token) === false) return;
    const prev = hasOwn(out, name) ? out[name] : undefined;
    const next =
      prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
    for (const n of groupOf(name)) define(out, n, next);
  };

  let positional = [];
  let afterDashDash = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--') {
      afterDashDash = argv.slice(i + 1);
      break;
    }

    if (!isFlag(arg)) {
      if (stopEarly) {
        positional = positional.concat(argv.slice(i));
        break;
      }
      positional.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);
      const inline = eq === -1 ? undefined : body.slice(eq + 1);

      // --no-name sets name to false, unless "no-name" is itself declared.
      if (
        inline === undefined &&
        name.startsWith('no-') &&
        name.length > 3 &&
        !isKnown(name) &&
        !isString(name.slice(3))
      ) {
        store(name.slice(3), false, arg);
        continue;
      }

      const next = argv[i + 1];
      let value;
      if (inline !== undefined) {
        value = valueFor(name, inline);
      } else if (isBool(name)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (isValue(next)) {
        value = valueFor(name, next);
        i++;
      } else {
        value = isString(name) ? '' : true;
      }
      store(name, value, `--${name}`);
      continue;
    }

    // Single-dash cluster: -a, -abc, -n5, -n=5, -n 5
    const body = arg.slice(1);
    const eq = body.indexOf('=');
    const letters = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);

    for (let k = 0; k < letters.length; k++) {
      const ch = letters[k];
      const last = k === letters.length - 1;

      if (!last) {
        if (isKnown(ch) && !isBool(ch)) {
          // A declared non-boolean letter takes the rest of the cluster as its value.
          const rest = letters.slice(k + 1) + (inline === undefined ? '' : `=${inline}`);
          store(ch, valueFor(ch, rest), `-${ch}`);
          break;
        }
        store(ch, true, `-${ch}`);
        continue;
      }

      const next = argv[i + 1];
      let value;
      if (inline !== undefined) {
        value = valueFor(ch, inline);
      } else if (isBool(ch)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (isValue(next)) {
        value = valueFor(ch, next);
        i++;
      } else {
        value = isString(ch) ? '' : true;
      }
      store(ch, value, `-${ch}`);
    }
  }

  if (afterDashDash !== null) {
    if (collectDashDash) {
      define(out, '--', afterDashDash);
    } else {
      positional = positional.concat(afterDashDash);
    }
  } else if (collectDashDash) {
    define(out, '--', []);
  }

  for (const [key, val] of Object.entries(defaults)) {
    for (const n of groupOf(key)) {
      if (!hasOwn(out, n)) define(out, n, Array.isArray(val) ? [...val] : val);
    }
  }

  for (const n of boolNames) {
    for (const m of groupOf(n)) {
      if (!hasOwn(out, m)) define(out, m, false);
    }
  }

  define(out, '_', positional);
  return out;
}
```