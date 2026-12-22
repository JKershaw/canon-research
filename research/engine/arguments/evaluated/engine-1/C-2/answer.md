```javascript
// Command-line argument parser. Single ES module, no dependencies.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const INDEX = /^(?:0|[1-9]\d*)$/;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const LETTER = /^[A-Za-z]$/;
const PLAIN = /^[A-Za-z0-9_]$/;
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_WORD = /^(?:-|--)[^-]/;
const LONG_NAME = /^--[^=]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
const isLetter = (ch) => LETTER.test(ch);
const isPunct = (ch) => !PLAIN.test(ch);
const isOptionWord = (word) => OPTION_WORD.test(word);

function names(value) {
  return []
    .concat(value ?? [])
    .filter((x) => x !== undefined && x !== null && x !== true && x !== false && x !== '')
    .map(String);
}

function nestError(path, depth) {
  return new TypeError(
    `Cannot nest "${path.join('.')}": "${path.slice(0, depth + 1).join('.')}" already holds a plain value`
  );
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const all = Array.from(args ?? []);
  const sep = all.indexOf('--');
  const words = sep === -1 ? all : all.slice(0, sep);
  const tail = sep === -1 ? [] : all.slice(sep + 1);

  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const keepDashDash = Boolean(options['--']);
  const allBools = options.boolean === true;
  const defaults = options.default ?? {};

  // Alias table: each name maps to the names it is tied to (one hop; later entries win).
  const aliasSpec = options.alias ?? {};
  const aliases = new Map();
  for (const key of Object.keys(aliasSpec)) {
    const list = [...new Set(names(aliasSpec[key]))].filter((x) => x !== key);
    aliases.set(key, list);
    for (const x of list) {
      aliases.set(x, [key, ...list.filter((y) => y !== x)]);
    }
  }

  const boolList = names(options.boolean);
  const bools = new Set(boolList);

  const strings = new Set();
  for (const name of names(options.string)) {
    strings.add(name);
    for (const x of aliases.get(name) ?? []) strings.add(x);
  }

  const result = { _: [] };

  // Store a value at a (possibly nested) path. Repeats collect into arrays,
  // except boolean options and values that are already true/false, which are replaced.
  function place(path, value, overwrite) {
    let cur = result;
    const last = path.length - 1;
    for (let k = 0; k < last; k++) {
      const seg = path[k];
      if (FORBIDDEN.has(seg)) return;
      if (Array.isArray(cur) && !INDEX.test(seg)) return;
      if (!hasOwn(cur, seg) || cur[seg] === undefined) cur[seg] = {};
      const next = cur[seg];
      if (next === null || typeof next !== 'object') throw nestError(path, k);
      cur = next;
    }
    const key = path[last];
    if (FORBIDDEN.has(key)) return;
    if (last === 0 && key === '_') {
      if (!overwrite) result._.push(value);
      return;
    }
    if (Array.isArray(cur) && !INDEX.test(key)) return;
    if (overwrite || !hasOwn(cur, key) || cur[key] === undefined) {
      cur[key] = value;
      return;
    }
    const existing = cur[key];
    if (bools.has(key) || typeof existing === 'boolean') cur[key] = value;
    else if (Array.isArray(existing)) existing.push(value);
    else cur[key] = [existing, value];
  }

  // Whether a path already holds a value (used when applying defaults).
  function hasPath(path) {
    let cur = result;
    const last = path.length - 1;
    for (let k = 0; k < last; k++) {
      const seg = path[k];
      if (FORBIDDEN.has(seg)) return true;
      if (Array.isArray(cur) && !INDEX.test(seg)) return false;
      if (!hasOwn(cur, seg) || cur[seg] === undefined) return false;
      cur = cur[seg];
      if (cur === null || typeof cur !== 'object') throw nestError(path, k);
    }
    const key = path[last];
    if (FORBIDDEN.has(key)) return true;
    if (Array.isArray(cur) && !INDEX.test(key)) return false;
    return hasOwn(cur, key) && cur[key] !== undefined;
  }

  // Text becomes a number when it looks like one, except for string options.
  const valueFor = (name, raw) =>
    typeof raw === 'string' && !strings.has(name) && isNumeric(raw) ? Number(raw) : raw;

  const looseValue = (word) => (strings.has('_') || !isNumeric(word) ? word : Number(word));

  // Value for an option typed without a value.
  const flagValue = (name) => (strings.has(name) ? '' : true);

  // Boolean options (and aliases of them) do not take the next word.
  const boolish = (name) =>
    bools.has(name) || (aliases.get(name) ?? []).some((x) => bools.has(x));

  const isKnown = (key, arg) =>
    (allBools && LONG_NAME.test(arg)) || strings.has(key) || bools.has(key) || aliases.has(key);

  // Set an option and all of its aliases. `arg` is the token as typed (for unknown()).
  function setArg(key, raw, arg) {
    if (unknownFn && !isKnown(key, arg) && unknownFn(arg) === false) return;
    const path = key.split('.');
    if (path.length === 1 && key in Object.prototype) {
      throw new Error(`Option "${arg}" cannot be used: "${key}" is a built-in property of every object`);
    }
    place(path, valueFor(key, raw), false);
    for (const x of aliases.get(key) ?? []) {
      place(x.split('.'), valueFor(x, raw), false);
    }
  }

  // Last option in a single-dash group (or a lone option): may take the next word.
  function takeNext(name, arg, i) {
    const next = words[i + 1];
    if (next && !isOptionWord(next) && !boolish(name)) {
      setArg(name, next, arg);
      return true;
    }
    if (next === 'true' || next === 'false') {
      setArg(name, next === 'true', arg);
      return true;
    }
    setArg(name, flagValue(name), arg);
    return false;
  }

  // Process a single-dash group such as -abc, -n5, -p/tmp, -k=v.
  // Returns true if the next word was consumed as a value.
  function shortGroup(arg, i) {
    const chars = Array.from(arg.slice(1));
    const n = chars.length;
    for (let p = 0; p < n; p++) {
      const c = chars[p];
      if (p === n - 1) return takeNext(c, arg, i);

      const restLen = n - p - 1;
      const rest = chars.slice(p + 1).join('');

      if (isLetter(c)) {
        if (isPunct(chars[p + 1])) {
          if (restLen === 1) {
            if (rest === '-') {
              setArg(c, '-', arg);
              return false;
            }
            if (rest === '=') {
              setArg(c, '', arg);
              return false;
            }
            // A lone trailing punctuation character is an option of its own.
            setArg(c, flagValue(c), arg);
            continue;
          }
          setArg(c, chars[p + 1] === '=' ? rest.slice(1) : rest, arg);
          return false;
        }
        if (ENDS_IN_NUMBER.test(rest)) {
          setArg(c, rest, arg);
          return false;
        }
        setArg(c, flagValue(c), arg);
        continue;
      }

      // Digits, underscore and other punctuation take the rest only when it is
      // two or more characters starting with punctuation.
      if (restLen >= 2 && isPunct(chars[p + 1])) {
        setArg(c, rest, arg);
        return false;
      }
      setArg(c, flagValue(c), arg);
    }
    return false;
  }

  // Booleans start at their default (or false) before anything is read.
  // Assignment (not collection) means the last-listed name decides.
  for (const name of boolList) {
    const given = hasOwn(defaults, name) ? defaults[name] : undefined;
    let value = given === undefined ? false : given;
    if (typeof value === 'string' && isNumeric(value)) value = Number(value);
    for (const n of [name, ...(aliases.get(name) ?? [])]) {
      place(n.split('.'), value, true);
    }
  }

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq > 0) {
        const key = body.slice(0, eq);
        const text = body.slice(eq + 1);
        setArg(key, bools.has(key) ? text !== 'false' : text, arg);
      } else if (body.length > 3 && body.startsWith('no-')) {
        setArg(body.slice(3), false, arg);
      } else {
        const next = words[i + 1];
        if (next !== undefined && !isOptionWord(next) && !boolish(body) && !allBools) {
          setArg(body, next, arg);
          i++;
        } else if (next === 'true' || next === 'false') {
          setArg(body, next === 'true', arg);
          i++;
        } else {
          setArg(body, flagValue(body), arg);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      if (shortGroup(arg, i)) i++;
    } else {
      // Loose word.
      if (!unknownFn || unknownFn(arg) !== false) result._.push(looseValue(arg));
      if (stopEarly) {
        for (let j = i + 1; j < words.length; j++) result._.push(words[j]);
        break;
      }
    }
  }

  if (keepDashDash) result['--'] = tail;
  else for (const w of tail) result._.push(w);

  // Defaults fill in only what is still missing, across all of an option's names.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined) continue;
    const path = key.split('.');
    if (hasPath(path)) continue;
    place(path, value, false);
    for (const x of aliases.get(key) ?? []) {
      place(x.split('.'), value, false);
    }
  }

  return result;
}
```