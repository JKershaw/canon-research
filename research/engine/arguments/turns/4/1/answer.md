```javascript
// argv.js: turn the words typed after a command into an object.
// Uses only ECMAScript built-ins; no Node-specific APIs.

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const toList = (v) => (v == null ? [] : [].concat(v)).filter((x) => typeof x === 'string');

const isLetterChar = (c) => /\p{L}/u.test(c);
const isDigitChar = (c) => /^[0-9]$/.test(c);
const isPunctChar = (c) => !/[\p{L}\p{N}_]/u.test(c);

// A rest consisting of exactly one punctuation character (other than '-' or '=')
// is an option of its own rather than a value.
function isOwnPunct(rest) {
  const chars = Array.from(rest);
  return chars.length === 1 && isPunctChar(chars[0]) && chars[0] !== '-' && chars[0] !== '=';
}

// Whether a single-dash letter takes the rest of its group as its value.
function takesRest(ch, rest) {
  if (rest === '' || isOwnPunct(rest)) return false;
  const first = Array.from(rest)[0];
  if (isLetterChar(ch)) return isPunctChar(first) || /[0-9]$/.test(rest);
  if (isDigitChar(ch)) return isPunctChar(first);
  return false;
}

const NUMBER_RE = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;

function asNumber(text) {
  if (HEX_RE.test(text)) return parseInt(text.slice(2), 16);
  if (NUMBER_RE.test(text)) return Number(text);
  return undefined;
}

const keepNumber = (text) => {
  const n = asNumber(text);
  return n === undefined ? text : n;
};

// Whether a following word may be consumed as the value of the option before it.
function canTakeValue(word, single) {
  if (word === undefined) return false;
  if (single && word === '') return false;
  if (word.startsWith('---')) return true;
  if (word.startsWith('-')) return word === '-';
  return true;
}

export default function parse(args, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const words = Array.isArray(args) ? args.map(String) : [];

  const allBools = options.boolean === true;
  const bools = new Set(allBools ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = isObject(options.default) ? options.default : {};

  // Aliases are directional: setting a name also sets the names it lists.
  // `rev` is only used to decide whether a neighbouring name is boolean.
  const fwd = new Map();
  const rev = new Map();
  const aliasNames = new Set();
  if (isObject(options.alias)) {
    for (const [name, targets] of Object.entries(options.alias)) {
      const list = toList(targets);
      fwd.set(name, [...(fwd.get(name) || []), ...list]);
      aliasNames.add(name);
      for (const t of list) {
        aliasNames.add(t);
        rev.set(t, [...(rev.get(t) || []), name]);
      }
    }
  }
  const fwdOf = (n) => fwd.get(n) || [];
  const oneHop = (n) => [...fwdOf(n), ...(rev.get(n) || [])];
  const aliasOfBool = (n) => oneHop(n).some((x) => bools.has(x));

  // Aliases of string options are string options too.
  for (const s of [...strings]) for (const x of oneHop(s)) strings.add(x);

  const isKnown = (n) => bools.has(n) || strings.has(n) || aliasNames.has(n);
  const isStr = (n) => strings.has(n);
  const toValue = (name, raw) => (isStr(name) ? raw : keepNumber(raw));

  const out = { _: [] };

  function hasPath(path) {
    let node = out;
    for (const seg of path.split('.')) {
      if (!isObject(node) || !hasOwn(node, seg)) return false;
      node = node[seg];
    }
    return true;
  }

  // Writes one name. With collect=true, repeats gather into arrays,
  // and booleans are replaced. Throws on a plain/nested conflict.
  function assign(path, value, collect) {
    const segs = path.split('.');
    if (segs[0] === '_' || segs.some((s) => FORBIDDEN.has(s))) return;

    let node = out;
    for (let k = 0; k < segs.length - 1; k++) {
      const seg = segs[k];
      if (!hasOwn(node, seg)) {
        node[seg] = {};
      } else if (!isObject(node[seg])) {
        throw new Error(
          `option "${path}" conflicts with a value already set at "${segs.slice(0, k + 1).join('.')}"`,
        );
      }
      node = node[seg];
    }

    const leaf = segs[segs.length - 1];
    if (!hasOwn(node, leaf)) {
      node[leaf] = value;
      return;
    }
    const prev = node[leaf];
    if (isObject(prev)) {
      throw new Error(`option "${path}" conflicts with a nested option of the same name`);
    }
    if (!collect || bools.has(path) || typeof prev === 'boolean') {
      node[leaf] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      node[leaf] = [prev, value];
    }
  }

  const setOption = (name, value) => {
    for (const n of [name, ...fwdOf(name)]) assign(n, value, true);
  };

  // Booleans start false (or their own default) under their names and aliases.
  for (const b of bools) {
    const value = hasOwn(defaults, b) && defaults[b] !== undefined ? defaults[b] : false;
    for (const n of [b, ...oneHop(b)]) {
      if (n !== b && bools.has(n)) continue; // a boolean names itself
      try {
        assign(n, value, false);
      } catch {
        // conflicting configuration; leave it unset
      }
    }
  }

  // Words after the first "--" are text and never reach unknown.
  const sep = words.indexOf('--');
  const body = sep === -1 ? words : words.slice(0, sep);
  const notFlags = sep === -1 ? [] : words.slice(sep + 1);

  for (let i = 0; i < body.length; i++) {
    const arg = body[i];

    // Loose word: a lone "-" or anything without a leading dash.
    if (!arg.startsWith('-') || arg === '-') {
      if (!unknown || unknown(arg) !== false) {
        out._.push(strings.has('_') ? arg : keepNumber(arg));
      }
      if (options.stopEarly) {
        out._.push(...body.slice(i + 1));
        break;
      }
      continue;
    }

    // Double-dash option.
    if (arg.startsWith('--')) {
      const text = arg.slice(2);
      const eq = text.indexOf('=');

      if (eq === 0) continue; // "--=..." names nothing

      if (eq > 0) {
        const name = text.slice(0, eq);
        if (!isKnown(name) && unknown && unknown(arg) === false) continue;
        const raw = text.slice(eq + 1);
        setOption(name, bools.has(name) ? raw !== 'false' : toValue(name, raw));
        continue;
      }

      if (text.length > 3 && text.startsWith('no-')) {
        setOption(text.slice(3), false);
        continue;
      }

      const name = text;
      const next = body[i + 1];
      const boolish = bools.has(name) || allBools || aliasOfBool(name);
      let value;
      let took = false;

      if (!boolish && canTakeValue(next, false)) {
        value = toValue(name, next);
        took = true;
      } else if (boolish && (next === 'true' || next === 'false')) {
        value = next === 'true';
        took = true;
      } else {
        value = isStr(name) ? '' : true;
      }
      if (took) i++;

      const known = allBools || isKnown(name);
      if (!known && unknown && unknown(arg) === false) continue;
      setOption(name, value);
      continue;
    }

    // Single-dash group: each letter is its own option.
    const chars = Array.from(arg.slice(1));
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      const rest = chars.slice(k + 1).join('');

      if (k === chars.length - 1) {
        // Final character: a trailing "-" is dropped and never an option.
        if (ch === '-') break;

        const next = body[i + 1];
        const boolish = bools.has(ch) || aliasOfBool(ch);
        let value;
        let took = false;

        if (!boolish && canTakeValue(next, true)) {
          value = toValue(ch, next);
          took = true;
        } else if (boolish && (next === 'true' || next === 'false')) {
          value = next === 'true';
          took = true;
        } else {
          value = isStr(ch) ? '' : true;
        }
        if (took) i++;

        if (!isKnown(ch) && unknown && unknown(arg) === false) break;
        setOption(ch, value);
        break;
      }

      if (takesRest(ch, rest)) {
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        if (!isKnown(ch) && unknown && unknown(arg) === false) break;
        setOption(ch, toValue(ch, raw));
        break;
      }

      if (isKnown(ch) || !unknown || unknown(arg) !== false) {
        setOption(ch, isStr(ch) ? '' : true);
      }
    }
  }

  // Defaults fill in only what was not typed. Boolean defaults are handled above.
  for (const [key, value] of Object.entries(defaults)) {
    if (bools.has(key)) continue;
    for (const n of [key, ...oneHop(key)]) {
      if (bools.has(n) || hasPath(n)) continue;
      try {
        assign(n, value, false);
      } catch {
        // conflicting default; skip
      }
    }
  }

  if (options['--']) {
    out['--'] = notFlags;
  } else {
    out._.push(...notFlags);
  }

  return out;
}
```

I haven't run this, so it's untested. A few choices where the definition was open or contradictory:

- **Option named `_`:** `-a_b` still parses `_` as an option for the `unknown` and next-word rules, but its value is not stored. Storing it would overwrite the loose-word array.
- **`--no-name`:** `unknown` is not called for it, matching the rule that it applies to any option.
- **Aliases:** setting a name also sets the names it lists, but not the reverse. This is what the "do not chain" rule requires. Boolean detection looks one hop in both directions.
- **Conflicts:** a plain value and a nested option with the same path throw in either order, so no value is silently lost.
- **Blocked names:** `prototype` is ignored along with `__proto__` and `constructor`.