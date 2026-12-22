```javascript
// Command-line argument parser (minimist-style).
// Turns argv-like words into an object. Only Node.js built-ins are used (none are needed).

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][\da-fA-F]+$/;
// One or two dashes followed by a character that is not a dash, e.g. "-5", "-x", "--x".
const OPTION_LIKE = /^--?[^-]/;

/** Converts text to a number when it looks like one, unless the name is a string option. */
function toValue(text, keepString) {
  if (keepString) return text;
  return DECIMAL.test(text) || HEX.test(text) ? Number(text) : text;
}

export default function parse(args = [], opts = {}) {
  const words = Array.from(args ?? [], String);
  opts = opts ?? {};

  const stopEarly = opts.stopEarly === true;
  const dashDashKey = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const defaults = opts.default ?? {};

  const listOf = (v) => [].concat(v ?? []).filter(Boolean).map(String);

  // ---- alias table -------------------------------------------------------
  // Each entry joins its names. A name shared by several entries keeps only
  // the group from the last entry that mentions it.
  const aliasMap = new Map();
  for (const [key, names] of Object.entries(opts.alias ?? {})) {
    const group = [key, ...listOf(names)];
    group.forEach((name, i) => {
      aliasMap.set(name, group.filter((_v, j) => j !== i));
    });
  }
  const aliasesOf = (name) => aliasMap.get(name) ?? [];

  // ---- option classes ----------------------------------------------------
  const allBools = opts.boolean === true;
  const boolSet = new Set(allBools ? [] : listOf(opts.boolean));
  const strSet = new Set(listOf(opts.string));

  const expand = (set) => {
    const names = new Set();
    for (const n of set) {
      names.add(n);
      for (const a of aliasesOf(n)) names.add(a);
    }
    return names;
  };
  const boolNames = expand(boolSet);
  const strNames = expand(strSet);

  const known = (name) => strNames.has(name) || boolNames.has(name) || aliasMap.has(name);
  const isStr = (name) => strNames.has(name);
  const stringWords = strSet.has('_');

  const out = { _: [] };

  // ---- writing values ----------------------------------------------------
  function getPath(name) {
    let o = out;
    for (const k of name.split('.')) {
      if (o === null || typeof o !== 'object' || !hasOwn(o, k)) return undefined;
      o = o[k];
    }
    return o;
  }

  /** Finds the container and final key for a dotted name, creating intermediate objects. */
  function locate(name) {
    const keys = name.split('.');
    if (keys.length === 1 && name in Object.prototype) {
      throw new TypeError(`Option name "${name}" is reserved`);
    }
    if (keys.length > 1 && keys.some((k) => k === '__proto__' || k === 'constructor')) {
      return null;
    }
    let o = out;
    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      const cur = hasOwn(o, k) ? o[k] : undefined;
      if (cur === undefined) {
        o[k] = {};
      } else if (cur === null || typeof cur !== 'object') {
        throw new Error(
          `Cannot set "${name}": "${keys.slice(0, i + 1).join('.')}" already holds a non-object value`
        );
      }
      o = o[k];
    }
    return { o, last: keys[keys.length - 1] };
  }

  /** Stores a parsed value, collecting repeats into an array. */
  function assign(name, value) {
    const loc = locate(name);
    if (!loc) return;
    const { o, last } = loc;
    const cur = hasOwn(o, last) ? o[last] : undefined;
    if (cur === undefined || typeof cur === 'boolean' || boolNames.has(name)) {
      o[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      o[last] = [cur, value];
    }
  }

  /** Stores a default only where nothing exists yet. */
  function fillDefault(name, value) {
    if (getPath(name) !== undefined) return;
    const loc = locate(name);
    if (loc) loc.o[loc.last] = value;
  }

  function setArg(name, value) {
    assign(name, value);
    for (const alias of aliasesOf(name)) assign(alias, value);
  }

  /** Records one option, first passing it through `unknown` when it is not declared. */
  function option(name, value, arg, isKnown) {
    if (!isKnown && unknown && unknown(arg) === false) return;
    if (name === '_') {
      out._.push(value);
      return;
    }
    setArg(name, value);
  }

  // ---- parsing -----------------------------------------------------------
  const tail = [];
  let dashDash = false;
  let stopped = false;
  let pos = 0;

  while (pos < words.length) {
    const arg = words[pos++];

    if (dashDash) {
      tail.push(arg);
      continue;
    }
    if (stopped) {
      if (arg === '--') dashDash = true;
      else out._.push(arg);
      continue;
    }
    if (arg === '--') {
      dashDash = true;
      continue;
    }

    // Long options: --name, --name=value, --no-name
    if (arg.startsWith('--')) {
      if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
        throw new Error(`Malformed option "${arg}"`);
      }
      const eq = arg.indexOf('=');

      if (eq > 2) {
        const name = arg.slice(2, eq);
        const text = arg.slice(eq + 1);
        const value = boolSet.has(name) ? text !== 'false' : toValue(text, isStr(name));
        option(name, value, arg, known(name));
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        option(name, false, arg, allBools || known(name));
      } else {
        const name = arg.slice(2);
        const next = words[pos];
        if (boolNames.has(name) || allBools) {
          let value = true;
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            pos++;
          }
          option(name, value, arg, allBools || known(name));
        } else {
          let value = isStr(name) ? '' : true;
          if (next !== undefined && next !== '--' && !OPTION_LIKE.test(next)) {
            value = toValue(next, isStr(name));
            pos++;
          }
          option(name, value, arg, known(name));
        }
      }
      continue;
    }

    // Short option groups: -abc, -n5, -a=x, -a/b
    if (arg.startsWith('-') && arg.length > 1) {
      const group = arg.slice(1);
      for (let j = 0; j < group.length; j++) {
        const ch = group[j];
        const rest = group.slice(j + 1);
        const isKnown = known(ch);

        // A letter takes the rest of the group when the rest starts with "=" or ends in a digit.
        if (/[A-Za-z]/.test(ch) && rest && (rest[0] === '=' || /\d\.?$/.test(rest))) {
          const text = rest[0] === '=' ? rest.slice(1) : rest;
          option(ch, toValue(text, isStr(ch)), arg, isKnown);
          break;
        }
        // Any character takes the rest when it is "-" or starts with a non-word character.
        if (rest === '-' || (rest.length > 1 && !/\w/.test(rest[0]))) {
          option(ch, toValue(rest, isStr(ch)), arg, isKnown);
          break;
        }
        // Only the last character of the group may take the next word.
        if (j < group.length - 1) {
          option(ch, isStr(ch) ? '' : true, arg, isKnown);
          continue;
        }
        let value = isStr(ch) ? '' : true;
        const next = words[pos];
        if (boolNames.has(ch)) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            pos++;
          } else {
            value = true;
          }
        } else if (next !== undefined && next !== '' && next !== '--' && !OPTION_LIKE.test(next)) {
          value = toValue(next, isStr(ch));
          pos++;
        }
        option(ch, value, arg, isKnown);
      }
      continue;
    }

    // Ordinary word (includes a lone "-")
    const value = toValue(arg, stringWords);
    if (!unknown || unknown(arg) !== false) out._.push(value);
    if (stopEarly) stopped = true;
  }

  // ---- trailing words after "--" -----------------------------------------
  if (dashDashKey) {
    out['--'] = tail;
  } else {
    out._.push(...tail);
  }

  // ---- defaults and unset booleans ---------------------------------------
  // Booleans are false when not given, unless a default exists under their own name.
  for (const b of boolSet) {
    if (hasOwn(defaults, b) && defaults[b] !== undefined) continue;
    for (const n of [b, ...aliasesOf(b)]) fillDefault(n, false);
  }
  for (const [k, v] of Object.entries(defaults)) {
    for (const n of [k, ...aliasesOf(k)]) fillDefault(n, v);
  }

  return out;
}
```