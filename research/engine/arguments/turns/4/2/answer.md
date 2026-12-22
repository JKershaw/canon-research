```javascript
// argv.js: parse command-line words into an object. No dependencies.
//
// Design choices where the spec left room:
// - `_` always holds loose words. An option named `_` (as in `-a_b`) is parsed
//   as its own option, but its value is not stored, so it can't overwrite the array.
// - `--` and `_` are reserved top-level keys, so options with those names are ignored.
// - Options whose dotted path contains `__proto__` or `constructor` are ignored.
// - An alias link is one-way and one level deep: setting `a` also sets the names
//   listed under `a`, but not the names that point at `a`.
// - Giving a key both a plain value and a nested value throws, in either order.
// - Defaults and "false" for unset booleans are applied only after parsing,
//   so they never count as earlier values.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const toList = (value) => [].concat(value ?? []).filter((item) => typeof item === 'string');
const unique = (items) => [...new Set(items)];
const pushAll = (target, items) => {
  for (const item of items) target.push(item);
};

const BLOCKED = new Set(['__proto__', 'constructor']);
const RESERVED = new Set(['_', '--']);

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const DIGIT = /[0-9]/;
const ENDS_IN_DIGIT = /[0-9]$/;

const isPunct = (char) => !WORD_CHAR.test(char);

// Turns text into a number when it looks like one, unless the option is a string option.
function coerce(text, asString) {
  if (asString) return text;
  return NUMBER.test(text) || HEX.test(text) ? Number(text) : text;
}

// Whether a word may be taken as the value of the option before it.
// `dbl` is true when that option was written with two dashes.
function takesValue(word, dbl) {
  if (word.startsWith('---')) return true; // the one exception to "dashed words are options"
  if (word.startsWith('-') && word.length > 1) return false;
  if (word === '') return dbl; // empty text only for double-dash options
  return true;
}

export default function parse(args, opts) {
  opts = opts ?? {};
  const list = Array.from(args ?? [], String);
  const stopEarly = Boolean(opts.stopEarly);
  const dashdash = Boolean(opts['--']);
  const allBools = opts.boolean === true;
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;

  // ---- option metadata -------------------------------------------------------
  const bools = new Set(allBools ? [] : toList(opts.boolean));
  const strs = new Set(toList(opts.string));
  const aliases = new Map(); // name -> names that are set along with it (one-way)
  const known = new Set([...strs, ...bools]);

  if (isObject(opts.alias)) {
    for (const key of Object.keys(opts.alias)) {
      const targets = toList(opts.alias[key]).filter((t) => t !== key);
      aliases.set(key, unique([...(aliases.get(key) ?? []), ...targets]));
      known.add(key);
      targets.forEach((t) => known.add(t));
    }
  }

  // Names linked to `name` in either direction. Used for types, defaults and
  // the false values of unset booleans, never for setting values.
  const related = (name) => {
    const found = new Set(aliases.get(name) ?? []);
    for (const [key, targets] of aliases) {
      if (targets.includes(name)) found.add(key);
    }
    found.delete(name);
    return [...found];
  };
  const isBool = (name) => bools.has(name) || related(name).some((n) => bools.has(n));
  const isStr = (name) => strs.has(name) || related(name).some((n) => strs.has(n));

  // ---- result storage --------------------------------------------------------
  const out = { _: [] };
  if (dashdash) out['--'] = [];

  const store = (obj, key, value, replace) => {
    if (!hasOwn(obj, key)) obj[key] = value;
    else if (isObject(obj[key])) {
      throw new Error(`Option "${key}" has both a plain value and a nested value`);
    } else if (replace || typeof obj[key] === 'boolean') obj[key] = value;
    else if (Array.isArray(obj[key])) obj[key].push(value);
    else obj[key] = [obj[key], value];
  };

  const assign = (name, value, replace) => {
    const path = name.split('.');
    if (RESERVED.has(path[0]) || path.some((p) => BLOCKED.has(p))) return;
    let obj = out;
    for (const part of path.slice(0, -1)) {
      if (!hasOwn(obj, part)) obj[part] = {};
      else if (!isObject(obj[part])) {
        throw new Error(`Option "${name}" conflicts with a plain value at "${part}"`);
      }
      obj = obj[part];
    }
    store(obj, path[path.length - 1], value, replace || isBool(name));
  };

  // Sets an option and the names listed as its aliases.
  const set = (name, value, replace = false) => {
    for (const target of unique([name, ...(aliases.get(name) ?? [])])) {
      assign(target, value, replace);
    }
  };

  // True when the option is undeclared and `unknown` rejects it.
  const rejected = (arg, name, plainDouble) => {
    if (known.has(name) || (allBools && plainDouble)) return false;
    return unknownFn !== null && unknownFn(arg) === false;
  };

  // Works out the value of an option written without an attached value.
  // `next` is the following word. `used` says whether it was consumed.
  const readValue = (name, dbl, next) => {
    const asString = isStr(name);
    if ((dbl && allBools) || isBool(name)) {
      if (next === 'true' || next === 'false') return { value: next === 'true', used: true };
      return { value: asString ? '' : true, used: false };
    }
    if (next !== undefined && takesValue(next, dbl)) {
      return { value: coerce(next, asString), used: true };
    }
    return { value: asString ? '' : true, used: false };
  };

  // ---- main scan -------------------------------------------------------------
  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    if (arg === '--') {
      pushAll(dashdash ? out['--'] : out._, list.slice(i + 1));
      break;
    }

    // Double-dash options
    if (arg.startsWith('--') && arg.length > 2 && arg.indexOf('=') !== 2) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        const value = bools.has(name) ? raw !== 'false' : coerce(raw, isStr(name));
        if (!rejected(arg, name, false)) set(name, value);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        if (!rejected(arg, name, true)) set(name, false, allBools);
      } else {
        const name = arg.slice(2);
        const read = readValue(name, true, list[i + 1]);
        if (read.used) i++;
        if (!rejected(arg, name, true)) set(name, read.value, allBools);
      }
      continue;
    }

    // Single-dash groups
    if (arg.startsWith('-') && arg.length > 1 && !arg.startsWith('--')) {
      const group = arg.slice(1);
      const ops = [];
      for (let j = 0; j < group.length; j++) {
        const ch = group[j];
        const rest = group.slice(j + 1);
        if (rest === '') {
          ops.push({ name: ch, next: true }); // the last letter may take the next word
          break;
        }
        const trailingPunct = rest.length === 1 && isPunct(rest) && rest !== '-' && rest !== '=';
        if (!trailingPunct && (isPunct(rest[0]) || (!DIGIT.test(ch) && ENDS_IN_DIGIT.test(rest)))) {
          const raw = rest[0] === '=' ? rest.slice(1) : rest;
          ops.push({ name: ch, value: coerce(raw, isStr(ch)) });
          break;
        }
        ops.push({ name: ch, value: isStr(ch) ? '' : true });
      }

      for (const op of ops) {
        let value = op.value;
        if (op.next) {
          const read = readValue(op.name, false, list[i + 1]);
          value = read.value;
          if (read.used) i++;
        }
        if (!rejected(arg, op.name, false)) set(op.name, value);
      }
      continue;
    }

    // Loose word
    const keep = !(unknownFn !== null && unknownFn(arg) === false);
    if (keep) out._.push(coerce(arg, strs.has('_')));

    if (stopEarly) {
      // Everything after the first loose word is taken as text. Only the first `--` is special.
      const dd = list.indexOf('--', i + 1);
      pushAll(out._, list.slice(i + 1, dd === -1 ? list.length : dd));
      if (dd !== -1) pushAll(dashdash ? out['--'] : out._, list.slice(dd + 1));
      break;
    }
  }

  // ---- defaults and unset booleans -------------------------------------------
  const applyDefault = (name, value) => {
    const path = name.split('.');
    if (RESERVED.has(path[0]) || path.some((p) => BLOCKED.has(p))) return;
    let obj = out;
    for (const part of path.slice(0, -1)) {
      if (!hasOwn(obj, part)) obj[part] = {};
      else if (!isObject(obj[part])) return;
      obj = obj[part];
    }
    const last = path[path.length - 1];
    if (!hasOwn(obj, last)) obj[last] = value;
  };

  if (isObject(opts.default)) {
    for (const key of Object.keys(opts.default)) {
      // A default given only under an alias of a boolean option is ignored
      if (!bools.has(key) && isBool(key)) continue;
      for (const name of unique([key, ...related(key)])) {
        applyDefault(name, opts.default[key]);
      }
    }
  }

  for (const name of bools) {
    for (const n of unique([name, ...related(name)])) applyDefault(n, false);
  }

  return out;
}
```