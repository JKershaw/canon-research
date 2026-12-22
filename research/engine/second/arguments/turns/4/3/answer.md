```javascript
// Command-line argument parser (minimist-style), ES module, Node.js built-ins only.
//
// Choices the spec leaves open:
// - `unknown` receives the raw word or option text as typed, never the converted value.
// - A `string` option that is also `boolean` takes the next word as a string, not as a boolean.
// - Options listed in `boolean` take the next word only when it is exactly "true" or "false".
// - Aliases are followed one step: setting a name also sets the other names in the last
//   alias entry that mentions it (entries are not merged into larger groups).
// - Boolean names and their aliases are never filled from `default` after parsing; their
//   starting value comes from `default` during setup.

const DECIMAL = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const LETTER = /[A-Za-z]/;
const WORD_CHAR = /[A-Za-z0-9_]/;
const DASH_OPTION_LIKE = /^--?[^-]/;
const ENDS_IN_DIGIT = /\d\.?$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export default function parse(args, opts) {
  const options = isPlainObject(opts) ? opts : {};

  const toList = (v) =>
    v === undefined || v === null || typeof v === 'boolean'
      ? []
      : (Array.isArray(v) ? v : [v]).map(String);

  const stringNames = toList(options.string);
  const booleanAll = options.boolean === true;
  const booleanNames = booleanAll ? [] : toList(options.boolean);
  const defaults = isPlainObject(options.default) ? options.default : {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = options.stopEarly === true;
  const dashDash = options['--'] === true;

  // ---------- alias graph ----------
  const aliasSource = isPlainObject(options.alias) ? options.alias : {};
  const aliasGroups = Object.entries(aliasSource).map(([key, targets]) => [
    String(key),
    ...toList(targets),
  ]);

  const aliasOthers = new Map(); // name -> names it sets (from the last entry mentioning it)
  const neighbours = new Map(); // undirected links, used for type propagation
  const knownNames = new Set([...stringNames, ...booleanNames]);

  for (const group of aliasGroups) {
    group.forEach((name, idx) => {
      knownNames.add(name);
      aliasOthers.set(name, group.filter((_, j) => j !== idx));
      if (!neighbours.has(name)) neighbours.set(name, new Set());
      for (const other of group) {
        if (other !== name) neighbours.get(name).add(other);
      }
    });
  }

  const closureOf = (names) => {
    const seen = new Set();
    const stack = [...names];
    while (stack.length) {
      const name = stack.pop();
      if (seen.has(name)) continue;
      seen.add(name);
      for (const n of neighbours.get(name) ?? []) stack.push(n);
    }
    return seen;
  };

  const stringSet = closureOf(stringNames);
  const booleanSet = closureOf(booleanNames);
  const exactBoolean = new Set(booleanNames);

  const isString = (name) => stringSet.has(name);

  // Turns text into a number when it looks like one (unless the name is a string option).
  const typed = (text, name) => {
    if (isString(name)) return text;
    if (HEX.test(text)) return parseInt(text.slice(2), 16);
    if (DECIMAL.test(text)) return Number(text);
    return text;
  };

  // Value for `--name=text` and for `-n=text`.
  const valueFromEquals = (name, text) => {
    if (isString(name)) return text;
    if (exactBoolean.has(name)) return text !== 'false';
    return typed(text, name);
  };

  // ---------- result storage ----------
  const result = { _: [] };

  const pushWord = (value) => {
    if (!Array.isArray(result._)) {
      throw new TypeError('Cannot add a word to "_": it holds a non-array value');
    }
    result._.push(value);
  };

  // Stores one value under one exact (possibly dotted) name.
  const setOne = (key, value) => {
    if (key === '_') {
      pushWord(value);
      return;
    }

    const parts = key.split('.');
    if (parts.length > 1) {
      if (parts.some((p) => p === '__proto__' || p === 'constructor')) return;
    } else if (key in Object.prototype) {
      throw new TypeError(`Option name "${key}" is a built-in property name`);
    }

    let target = result;
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      if (!hasOwn(target, part) || target[part] === undefined) {
        target[part] = {};
      } else if (!isPlainObject(target[part])) {
        throw new TypeError(
          `Cannot set "${key}": "${parts.slice(0, i + 1).join('.')}" already holds a non-object value`,
        );
      }
      target = target[part];
    }

    const leaf = parts[parts.length - 1];
    if (!hasOwn(target, leaf) || target[leaf] === undefined) {
      target[leaf] = value;
    } else if (exactBoolean.has(key) || typeof target[leaf] === 'boolean') {
      target[leaf] = value;
    } else if (Array.isArray(target[leaf])) {
      target[leaf].push(value);
    } else {
      target[leaf] = [target[leaf], value];
    }
  };

  // Stores a value under a name and under the names it is aliased to.
  const setAll = (name, value) => {
    setOne(name, value);
    for (const other of aliasOthers.get(name) ?? []) {
      setOne(other, Array.isArray(value) ? value.slice() : value);
    }
  };

  // Calls `unknown` when needed. Returns false when the caller should drop the item.
  const allowed = (arg, name, exempt) => {
    if (exempt || knownNames.has(name) || !unknown) return true;
    return unknown(arg) !== false;
  };

  const canTakeLong = (word) =>
    word !== undefined && word !== '--' && !DASH_OPTION_LIKE.test(word);
  const canTakeShort = (word) => canTakeLong(word) && word !== '';

  // ---------- starting values for boolean options ----------
  for (const name of booleanNames) {
    const hasDefault = hasOwn(defaults, name);
    let value = hasDefault ? defaults[name] : undefined;

    if (name === '_') {
      if (hasDefault) {
        result._ = Array.isArray(value) ? value.slice() : value;
      } else {
        result._ = false;
      }
      continue;
    }

    let start = false;
    if (hasDefault) {
      if (Array.isArray(value) && value.length === 1) value = value[0];
      start = typeof value === 'string' ? typed(value, name) : value;
    }

    for (const member of closureOf([name])) {
      if (member === '_') continue;
      setOne(member, Array.isArray(start) ? start.slice() : start);
    }
  }

  // ---------- parsing ----------
  const words = Array.from(args ?? [], String);
  const dashWords = [];
  let afterDash = false;
  let stopped = false;

  const longOption = (arg, index) => {
    const eq = arg.indexOf('=');

    if (eq !== -1) {
      if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
        throw new SyntaxError(`Malformed option "${arg}"`);
      }
      const name = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      if (allowed(arg, name, false)) setAll(name, valueFromEquals(name, text));
      return 0;
    }

    if (arg.startsWith('--no-')) {
      const name = arg.slice(5);
      if (allowed(arg, name, booleanAll)) setAll(name, false);
      return 0;
    }

    const name = arg.slice(2);
    const next = words[index + 1];
    const str = isString(name);
    const bool = !str && (booleanSet.has(name) || booleanAll);

    let value;
    let used = 0;

    if (str) {
      if (canTakeLong(next)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (bool) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        used = 1;
      } else {
        value = true;
      }
    } else if (canTakeLong(next)) {
      value = typed(next, name);
      used = 1;
    } else {
      value = true;
    }

    if (allowed(arg, name, booleanAll)) setAll(name, value);
    return used;
  };

  const shortOptions = (arg, index) => {
    const group = arg.slice(1);

    for (let j = 0; j < group.length; j++) {
      const ch = group[j];
      const rest = group.slice(j + 1);
      const last = j === group.length - 1;
      const isLetter = LETTER.test(ch);

      // A rest-of-group value ends the group.
      let text = null;
      let equalsForm = false;
      if (rest.length > 0) {
        if (isLetter && rest[0] === '=') {
          text = rest.slice(1);
          equalsForm = true;
        } else if (isLetter && ENDS_IN_DIGIT.test(rest)) {
          text = rest;
        } else if (rest === '-' || (rest.length > 1 && !WORD_CHAR.test(rest[0]))) {
          text = rest;
        }
      }

      if (text !== null) {
        const value = equalsForm
          ? valueFromEquals(ch, text)
          : isString(ch)
            ? text
            : typed(text, ch);
        if (allowed(arg, ch, false)) setAll(ch, value);
        return 0;
      }

      if (last) {
        const next = words[index + 1];
        let value;
        let used = 0;

        if (isString(ch)) {
          if (canTakeShort(next)) {
            value = next;
            used = 1;
          } else {
            value = '';
          }
        } else if (booleanSet.has(ch)) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            used = 1;
          } else {
            value = true;
          }
        } else if (canTakeShort(next)) {
          value = typed(next, ch);
          used = 1;
        } else {
          value = true;
        }

        if (allowed(arg, ch, false)) setAll(ch, value);
        return used;
      }

      const value = isString(ch) ? '' : true;
      if (allowed(arg, ch, false)) setAll(ch, value);
    }

    return 0;
  };

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (afterDash) {
      dashWords.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDash = true;
      continue;
    }
    if (stopped) {
      pushWord(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      i += longOption(arg, i);
    } else if (arg.length > 1 && arg.startsWith('-')) {
      i += shortOptions(arg, i);
    } else {
      if (!unknown || unknown(arg) !== false) pushWord(typed(arg, '_'));
      if (stopEarly) stopped = true;
    }
  }

  if (dashDash) {
    result['--'] = dashWords;
  } else {
    for (const word of dashWords) pushWord(word);
  }

  // ---------- defaults ----------
  const getPath = (key) => {
    let current = result;
    for (const part of key.split('.')) {
      if (current === null || typeof current !== 'object' || !hasOwn(current, part)) {
        return undefined;
      }
      current = current[part];
    }
    return current;
  };

  for (const key of Object.keys(defaults)) {
    if (booleanSet.has(key)) continue; // handled at setup
    if (getPath(key) !== undefined) continue;
    const value = defaults[key];
    setAll(key, Array.isArray(value) ? value.slice() : value);
  }

  return result;
}
```