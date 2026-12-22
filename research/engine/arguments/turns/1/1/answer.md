```javascript
// parse.js
// Turns command-line words into an object.
//
// Choices made where the spec leaves room:
// - `--name=value`, `--name value`, `-n5`, `-n 5`, `-n=5`, and clustered flags
//   such as `-abc` are all accepted. Repeated options collect into arrays.
// - Values for non-string options that look numeric become numbers. Values for
//   options declared as `string` stay strings. Positional `_` words stay strings.
// - A `boolean` option never consumes the following word. Without an inline
//   `=value`, it is set to true. `--no-x` sets `x` to false unless `no-x` is itself
//   a known option.
// - `boolean: true` makes every option boolean.
// - Alias groups are transitive and symmetric. Setting any member sets all of them.
// - Defaults apply to a whole alias group unless one of its members was given.
//   Declared boolean options that were never set become false.
// - `stopEarly: true` sends everything after the first positional word to `_`.
// - `'--': true` places words after a bare `--` in `result['--']`. Otherwise they
//   go into `_`.
// - `unknown(arg)` is called for each option that is not declared. If it returns
//   `false`, the option is dropped. Any other return value keeps it.
// - Keys such as `__proto__`, `constructor`, `prototype`, and `_` are never
//   assigned from options, which prevents prototype pollution and clobbering `_`.

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype', '_']);

function toList(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

// Builds a map from each name to the full array of names it is aliased with.
function buildAliasGroups(alias) {
  const edges = new Map();
  const addEdge = (a, b) => {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  };
  for (const [name, targets] of Object.entries(alias ?? {})) {
    for (const t of toList(targets)) {
      addEdge(name, t);
      addEdge(t, name);
    }
  }

  const groups = new Map();
  for (const start of edges.keys()) {
    if (groups.has(start)) continue;
    const members = [];
    const visited = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const n = stack.pop();
      members.push(n);
      for (const m of edges.get(n)) {
        if (!visited.has(m)) {
          visited.add(m);
          stack.push(m);
        }
      }
    }
    for (const n of members) groups.set(n, members);
  }
  return groups;
}

function coerce(s) {
  if (s.trim() === '') return s;
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
}

// A following word can be a value unless it is an option (but "-" and "-5" can be values).
const looksLikeValue = (s) =>
  s !== undefined && (!s.startsWith('-') || s === '-' || /^-\d/.test(s));

export default function parse(args, opts) {
  const list = Array.from(args ?? [], String);
  const o = opts ?? {};

  const groups = buildAliasGroups(o.alias);
  const expand = (names) => toList(names).flatMap((n) => groups.get(n) ?? [n]);

  const stringKeys = new Set(expand(o.string));
  const booleanAll = o.boolean === true;
  const booleanKeys = new Set(booleanAll ? [] : expand(o.boolean));
  const defaults = o.default ?? {};
  const defaultKeys = new Set(
    Object.keys(defaults).flatMap((n) => groups.get(n) ?? [n]),
  );
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const isBool = (k) => booleanAll || booleanKeys.has(k);
  const isString = (k) => stringKeys.has(k);
  const isKnown = (k) =>
    booleanAll ||
    booleanKeys.has(k) ||
    stringKeys.has(k) ||
    defaultKeys.has(k) ||
    groups.has(k);

  const result = { _: [] };
  const wantDoubleDash = o['--'] === true;
  if (wantDoubleDash) result['--'] = [];

  const seen = new Set();

  // Assigns a value to every member of the alias group. Repeats accumulate into arrays.
  const set = (name, value) => {
    for (const k of groups.get(name) ?? [name]) {
      if (UNSAFE_KEYS.has(k)) continue;
      const v = typeof value === 'string' && !isString(k) ? coerce(value) : value;
      if (seen.has(k)) {
        result[k] = [].concat(result[k], v);
      } else {
        seen.add(k);
        result[k] = v;
      }
    }
  };

  // Stores an option. Returns true if the next word was consumed as its value.
  const store = (name, inline, next) => {
    if (isBool(name)) {
      if (inline === undefined) {
        set(name, true);
      } else {
        set(name, !['false', '0', 'no'].includes(inline.toLowerCase()));
      }
      return false;
    }
    if (inline !== undefined) {
      set(name, inline);
      return false;
    }
    const takesNext = isString(name) ? next !== undefined : looksLikeValue(next);
    if (takesNext) {
      set(name, next);
      return true;
    }
    set(name, isString(name) ? '' : true);
    return false;
  };

  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    // Bare "--" ends option parsing.
    if (arg === '--') {
      const rest = list.slice(i + 1);
      if (wantDoubleDash) result['--'] = result['--'].concat(rest);
      else result._ = result._.concat(rest);
      break;
    }

    // Long option: --name, --name=value, --no-name
    if (arg.startsWith('--') && arg.length > 2 && arg[2] !== '=') {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);
      const inline = eq === -1 ? undefined : body.slice(eq + 1);

      if (eq === -1 && name.startsWith('no-') && name.length > 3 && !isKnown(name)) {
        set(name.slice(3), false);
        continue;
      }
      if (!isKnown(name) && unknown && unknown(arg) === false) continue;

      if (store(name, inline, list[i + 1])) i++;
      continue;
    }

    // Short option cluster: -a, -abc, -n5, -n=5, -n 5
    // A lone "-" and negative numbers such as "-5" are positional.
    if (arg.length > 1 && arg[0] === '-' && !/^-\d/.test(arg)) {
      const letters = arg.slice(1);
      let consumedNext = false;
      for (let j = 0; j < letters.length; j++) {
        const name = letters[j];
        const rest = letters.slice(j + 1);

        if (!isKnown(name) && unknown && unknown('-' + name) === false) continue;

        if (rest.startsWith('=')) {
          store(name, rest.slice(1), undefined);
          break;
        }
        if (rest.length > 0 && !isBool(name)) {
          store(name, rest, undefined);
          break;
        }
        if (rest.length > 0) {
          store(name, undefined, undefined);
          continue;
        }
        consumedNext = store(name, undefined, list[i + 1]);
      }
      if (consumedNext) i++;
      continue;
    }

    // Positional word
    result._.push(arg);
    if (o.stopEarly === true) {
      result._ = result._.concat(list.slice(i + 1));
      break;
    }
  }

  // Defaults fill in any alias group where no member was supplied.
  for (const [name, value] of Object.entries(defaults)) {
    const keys = (groups.get(name) ?? [name]).filter((k) => !UNSAFE_KEYS.has(k));
    if (keys.some((k) => Object.hasOwn(result, k))) continue;
    for (const k of keys) result[k] = value;
  }

  // Declared boolean options default to false.
  if (!booleanAll) {
    for (const k of booleanKeys) {
      if (!UNSAFE_KEYS.has(k) && !Object.hasOwn(result, k)) result[k] = false;
    }
  }

  return result;
}
```