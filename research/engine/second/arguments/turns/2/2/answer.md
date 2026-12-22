```javascript
/**
 * Minimist-style command-line argument parser.
 *
 * parse(args, opts?) -> object
 *
 * Choices made where the definition left room:
 *  - Option names are tracked in Maps and Sets, never in plain objects, so a
 *    name like "constructor" cannot reach Object.prototype through lookups.
 *  - Writes into the result use own-property checks only. "__proto__" and
 *    "constructor" are dropped when they appear inside a dotted name, and a
 *    whole name that is a built-in property (e.g. "toString") throws.
 *  - "--no-x" means "x = false" unless "no-x" is itself declared in opts.
 *  - A name listed in both `string` and `boolean` is treated as a string.
 *  - A boolean letter in a single-dash group reads its value text with the
 *    same rule as "--x=text" (false only for the text "false").
 *  - Arguments are validated up front, so misuse fails loudly.
 */

const BUILTIN_NAMES = new Set(Object.getOwnPropertyNames(Object.prototype));
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const NOT_TAKEN_RE = /^--?[^-]/; // a word that cannot be a value
const DIGIT_END_RE = /\d\.?$/;
const WORD_START_RE = /^[A-Za-z0-9_]/;
const LETTER_RE = /^[A-Za-z]$/;

function toValue(text) {
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

function toList(x) {
  if (x === undefined || x === null || typeof x === 'boolean') return [];
  return [].concat(x).map(String);
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) {
    throw new TypeError('parse: args must be an array of strings');
  }
  for (const a of args) {
    if (typeof a !== 'string') {
      throw new TypeError('parse: args must be an array of strings');
    }
  }

  const o = opts ?? {};
  const stringList = toList(o.string);
  const boolTrue = o.boolean === true;
  const boolList = boolTrue ? [] : toList(o.boolean);
  const aliasMap = o.alias ?? {};
  const defaults = o.default ?? {};
  const stopEarly = o.stopEarly === true;
  const keepDashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  // ---- Alias groups: union-find over option names ----------------------
  const parent = new Map();
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    let root = name;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = name;
    while (cur !== root) {
      const next = parent.get(cur);
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  // Names mentioned in string, boolean or alias (defaults do not count).
  const named = new Set();
  for (const key of Object.keys(aliasMap)) {
    named.add(key);
    find(key);
    for (const target of toList(aliasMap[key])) {
      named.add(target);
      union(key, target);
    }
  }
  for (const n of [...stringList, ...boolList]) {
    named.add(n);
    find(n);
  }
  const defaultKeys = Object.keys(defaults);
  for (const d of defaultKeys) find(d);

  const groups = new Map();
  for (const name of [...parent.keys()]) {
    const root = find(name);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(name);
  }
  const membersOf = (name) => groups.get(find(name)) ?? [name];

  const stringRoots = new Set(stringList.map((n) => find(n)));
  const boolRoots = new Set(boolList.map((n) => find(n)));
  const boolExact = new Set(boolList);

  const isString = (name) => stringRoots.has(find(name));

  // Kind of an option: 'string', 'boolean' or 'other'.
  // boolean: true affects only "--name" forms, never single-dash letters.
  const kindOf = (name, longForm) => {
    if (isString(name)) return 'string';
    if (boolRoots.has(find(name)) || (longForm && boolTrue)) return 'boolean';
    return 'other';
  };

  // ---- Result state -----------------------------------------------------
  const result = {};
  const positional = [];
  const resolved = new Set(); // group roots already given or filled

  // Store one (possibly dotted) name. `replace` forces overwrite (defaults).
  const store = (name, value, replace) => {
    if (name === '_') {
      positional.push(value);
      return;
    }
    const parts = name.split('.');
    if (parts.length === 1) {
      if (BUILTIN_NAMES.has(name)) {
        throw new Error(`parse: option name "${name}" is reserved`);
      }
    } else if (parts.includes('__proto__') || parts.includes('constructor')) {
      return; // silently ignored
    }

    let target = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!hasOwn(target, part)) {
        target[part] = {};
      } else {
        const existing = target[part];
        if (existing === null || typeof existing !== 'object' || Array.isArray(existing)) {
          throw new Error(
            `parse: cannot set "${name}", "${parts.slice(0, i + 1).join('.')}" already holds a non-object value`
          );
        }
      }
      target = target[part];
    }

    const leaf = parts[parts.length - 1];
    if (!hasOwn(target, leaf) || replace || typeof target[leaf] === 'boolean' || boolRoots.has(find(name))) {
      target[leaf] = value;
    } else if (Array.isArray(target[leaf])) {
      target[leaf].push(value);
    } else {
      target[leaf] = [target[leaf], value];
    }
  };

  // Set a parsed value on an option and all of its aliases.
  const assign = (name, value) => {
    for (const m of membersOf(name)) store(m, value, false);
    resolved.add(find(name));
  };

  // Fill a default value on an option and all of its aliases.
  const fill = (name, value) => {
    for (const m of membersOf(name)) {
      if (m !== '_' && m !== '--') store(m, value, true);
    }
    resolved.add(find(name));
  };

  // Decide whether an option is kept. Returns false only if `unknown` says so.
  const allowed = (name, arg, plainForm) => {
    if (!unknown || named.has(name)) return true;
    if (plainForm && boolTrue) return true;
    return unknown(arg) !== false;
  };

  // Value from "=text" or the rest of a single-dash group.
  const fromText = (name, text) => {
    if (isString(name)) return text;
    if (boolExact.has(name)) return text !== 'false';
    return toValue(text);
  };

  // Can this word be taken as the value of a "--name"?
  const takesNext = (word) =>
    word !== undefined && word !== '--' && !NOT_TAKEN_RE.test(word);

  // ---- Parsing ----------------------------------------------------------
  const parseLong = (arg, index) => {
    if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
      throw new Error(`parse: malformed option "${arg}"`);
    }
    const body = arg.slice(2);

    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      if (name !== '' && allowed(name, arg, false)) {
        assign(name, fromText(name, body.slice(eq + 1)));
      }
      return index;
    }

    if (body.length > 3 && body.startsWith('no-') && !named.has(body)) {
      const name = body.slice(3);
      if (allowed(name, arg, true)) assign(name, false);
      return index;
    }

    let i = index;
    const next = args[i + 1];
    const kind = kindOf(body, true);
    let value;
    if (kind === 'boolean') {
      value = true;
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        i++;
      }
    } else if (takesNext(next)) {
      value = kind === 'string' ? next : toValue(next);
      i++;
    } else {
      value = kind === 'string' ? '' : true;
    }

    if (allowed(body, arg, true)) assign(body, value);
    return i;
  };

  const parseShort = (arg, index) => {
    const group = arg.slice(1);
    let i = index;

    for (let k = 0; k < group.length; k++) {
      const ch = group[k];
      const rest = group.slice(k + 1);
      const isLetter = LETTER_RE.test(ch);

      // A character takes the rest of the group as its value.
      let raw = null;
      if (rest.length > 0) {
        if (isLetter && rest[0] === '=') {
          raw = rest.slice(1);
        } else if (isLetter && DIGIT_END_RE.test(rest)) {
          raw = rest;
        } else if (rest === '-' || (rest.length > 1 && !WORD_START_RE.test(rest))) {
          raw = rest;
        }
      }
      if (raw !== null) {
        if (allowed(ch, arg, false)) assign(ch, fromText(ch, raw));
        return i;
      }

      const kind = kindOf(ch, false);

      if (rest.length > 0) {
        if (allowed(ch, arg, false)) assign(ch, kind === 'string' ? '' : true);
        continue;
      }

      // Last character: may take the next word.
      const next = args[i + 1];
      let value = kind === 'string' ? '' : true;
      if (kind === 'boolean') {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          i++;
        }
      } else if (next !== '' && takesNext(next)) {
        value = kind === 'string' ? next : toValue(next);
        i++;
      }
      if (allowed(ch, arg, false)) assign(ch, value);
      return i;
    }
    return i;
  };

  const isStringOrUnderscore = isString('_');
  const ddWords = [];
  let afterDashDash = false;
  let stopped = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (afterDashDash) {
      ddWords.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDashDash = true;
      continue;
    }
    if (stopped) {
      positional.push(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      i = parseLong(arg, i);
      continue;
    }
    if (arg.length > 1 && arg[0] === '-') {
      i = parseShort(arg, i);
      continue;
    }
    if (stopEarly) {
      stopped = true;
      positional.push(arg);
      continue;
    }
    if (!unknown || unknown(arg) !== false) {
      positional.push(isStringOrUnderscore ? arg : toValue(arg));
    }
  }

  // ---- Booleans default to false; then other defaults ------------------
  for (const b of boolList) {
    if (b === '_' || b === '--' || resolved.has(find(b))) continue;
    fill(b, hasOwn(defaults, b) ? defaults[b] : false);
  }
  for (const d of defaultKeys) {
    if (d === '_' || d === '--' || resolved.has(find(d))) continue;
    fill(d, defaults[d]);
  }

  // ---- Words after "--" ------------------------------------------------
  if (keepDashDash) {
    result['--'] = ddWords;
  } else {
    for (const w of ddWords) positional.push(w);
  }
  result._ = positional;

  return result;
}
```