```javascript
// argv.js — parse command-line arguments into an object.
//
// parse(args, opts) -> { _: [...], ...options }
//
// Supported forms:
//   --name=value    --name value    --name          (true, or '' for string options)
//   --no-name       sets name to false
//   -abc            short flags a, b, c
//   -n5  -n=5  -n 5 short option with a value
//   --              ends option parsing (see opts['--'])
//   -               a lone dash is a positional argument
//   -5, -2.5        negative numbers are values, not flags
//
// Options:
//   string:     name or names that always receive a string value
//   boolean:    name or names that are flags (true/false). `true` makes every option a flag.
//   alias:      { name: alias | [aliases] }; aliases share values in both directions
//   default:    { name: value }; applied when the option is absent (and to its aliases)
//   stopEarly:  when true, the first positional argument ends option parsing
//   '--':       when true, arguments after `--` go to out['--'] instead of out._
//   unknown:    fn(token) called for undeclared options; returning false drops the token
//
// Behaviour notes:
//   - Repeated options collect into arrays.
//   - Undeclared options that look numeric are converted to numbers.
//   - Declared boolean options default to false unless a default is given.
//   - Positional arguments are returned as strings.
//   - __proto__, constructor and prototype are ignored as option names.

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const NUMERIC = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

const toList = (v) => (v == null || v === false ? [] : Array.isArray(v) ? v.slice() : [v]);
const isNegativeNumber = (s) => /^-\d/.test(s) && NUMERIC.test(s);

export default function parse(args = [], opts = {}) {
  const o = opts ?? {};
  const allBool = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const dashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  // Build alias graph: every name maps to the set of names it is linked to.
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const [name, aliases] of Object.entries(o.alias ?? {})) {
    for (const a of toList(aliases)) link(name, a);
    if (!adj.has(name)) adj.set(name, new Set());
  }

  // All names in the alias group of `name`, including itself.
  const groupCache = new Map();
  const namesOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      const cur = queue.shift();
      for (const n of adj.get(cur) ?? []) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    const result = [...seen];
    groupCache.set(name, result);
    return result;
  };

  const expand = (list) => new Set(list.flatMap((n) => namesOf(n)));
  const stringSet = expand(toList(o.string));
  const boolSet = allBool ? new Set() : expand(toList(o.boolean));
  const defaults = o.default ?? {};

  const isBool = (name) => allBool || boolSet.has(name);
  const isStr = (name) => stringSet.has(name);
  const declared = (name) =>
    allBool || stringSet.has(name) || boolSet.has(name) || adj.has(name) || name in defaults;

  const out = { _: [] };
  if (dashDash) out['--'] = [];
  const assigned = new Set();

  // Store a value under a name and all of its aliases. Repeats become arrays.
  const add = (name, value) => {
    for (const n of namesOf(name)) {
      if (FORBIDDEN.has(n)) continue;
      if (!assigned.has(n)) {
        out[n] = value;
        assigned.add(n);
      } else {
        out[n] = [].concat(out[n], value);
      }
    }
  };

  const coerce = (name, raw) => {
    if (isBool(name)) return raw !== 'false';
    if (isStr(name)) return String(raw);
    if (typeof raw === 'string' && NUMERIC.test(raw)) return Number(raw);
    return raw;
  };

  // A token can be consumed as the value of a preceding option.
  const isValueToken = (t) =>
    typeof t === 'string' && (!t.startsWith('-') || t === '-' || isNegativeNumber(t));

  let i = 0;
  for (; i < args.length; i++) {
    const arg = String(args[i]);

    // End of options.
    if (arg === '--') {
      const remaining = args.slice(i + 1).map(String);
      if (dashDash) out['--'].push(...remaining);
      else out._.push(...remaining);
      i = args.length;
      break;
    }

    // Long option: --name, --name=value, --no-name
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      let name = eq >= 0 ? body.slice(0, eq) : body;
      const hasValue = eq >= 0;
      const value = hasValue ? body.slice(eq + 1) : undefined;

      if (!hasValue && name.length > 3 && name.startsWith('no-') && !declared(name)) {
        const base = name.slice(3);
        if (!(unknown && !declared(base) && unknown(arg) === false)) add(base, false);
        continue;
      }

      if (!declared(name) && unknown && unknown(arg) === false) continue;

      if (hasValue) {
        add(name, coerce(name, value));
        continue;
      }

      if (isBool(name)) {
        const next = args[i + 1];
        if (next === 'true' || next === 'false') {
          add(name, next === 'true');
          i++;
        } else {
          add(name, true);
        }
        continue;
      }

      const next = args[i + 1];
      if (isValueToken(next)) {
        add(name, coerce(name, String(next)));
        i++;
      } else {
        add(name, isStr(name) ? '' : true);
      }
      continue;
    }

    // Short option group: -abc, -n5, -n=5, -n 5
    if (arg.startsWith('-') && arg.length > 1 && !isNegativeNumber(arg)) {
      const chars = arg.slice(1);
      for (let j = 0; j < chars.length; j++) {
        const c = chars[j];
        if (c === '=') break;

        if (!declared(c) && unknown && unknown('-' + c) === false) continue;

        if (isBool(c)) {
          add(c, true);
          continue;
        }

        // Non-boolean short option: rest of group is the value, or the next token.
        const rest = chars.slice(j + 1);
        if (rest.length) {
          const val = rest.startsWith('=') ? rest.slice(1) : rest;
          add(c, coerce(c, val));
        } else {
          const next = args[i + 1];
          if (isValueToken(next)) {
            add(c, coerce(c, String(next)));
            i++;
          } else {
            add(c, isStr(c) ? '' : true);
          }
        }
        break;
      }
      continue;
    }

    // Positional argument.
    if (stopEarly) {
      out._.push(...args.slice(i).map(String));
      i = args.length;
      break;
    }
    out._.push(arg);
  }

  // Defaults, applied to the option and all of its aliases when absent.
  for (const [name, value] of Object.entries(defaults)) {
    for (const n of namesOf(name)) {
      if (FORBIDDEN.has(n)) continue;
      if (out[n] === undefined) out[n] = Array.isArray(value) ? value.slice() : value;
    }
  }

  // Declared booleans default to false.
  for (const name of boolSet) {
    if (FORBIDDEN.has(name)) continue;
    if (out[name] === undefined) out[name] = false;
  }

  return out;
}
```