```javascript
/**
 * Command-line argument parser.
 *
 *   parse(args, opts?) -> object
 *
 * Options (all optional):
 *   string      name or names whose values are never converted to numbers
 *   boolean     name or names that act as booleans, or `true` for every
 *               `--name` without `=` to act as a boolean
 *   alias       { name: name | [names] } linked names that set each other
 *   default     { name: value } fallback values
 *   stopEarly   stop option parsing at the first ordinary word
 *   '--'        collect words after `--` into an array under the key `--`
 *   unknown     fn(argText) -> false to drop the option or word
 */

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const OPTION_LIKE_RE = /^--?[^-]/;
const SHORT_VALUE_RE = /\d\.?$/;
const WORD_START_RE = /^[A-Za-z0-9_]/;
const LETTER_RE = /^[A-Za-z]$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const ownValue = (obj, key) => (hasOwn(obj, key) ? obj[key] : undefined);
const isContainer = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => (Array.isArray(v) ? [...v] : v);

function toList(x) {
  if (x === undefined || x === null || x === false) return [];
  return Array.isArray(x) ? x : [x];
}

function coerce(text, asString) {
  if (asString || typeof text !== 'string') return text;
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

function coerceDefault(value, asString) {
  if (!Array.isArray(value)) return coerce(value, asString);
  const items = value.map((v) => coerce(v, asString));
  return items.length === 1 ? items[0] : items;
}

export default function parse(args = [], opts = {}) {
  const words = (Array.isArray(args) ? args : []).map(String);
  const options = opts ?? {};

  const stringNames = new Set(toList(options.string).filter((s) => typeof s === 'string'));
  const boolAll = options.boolean === true;
  const boolNames = new Set(toList(options.boolean).filter((s) => typeof s === 'string'));
  const defaults = options.default ?? {};
  const stopEarly = options.stopEarly === true;
  const dashMode = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  // Alias groups. Each entry is [key, ...aliases]. A name's partners come
  // from the last entry that mentions it.
  const groups = Object.entries(options.alias ?? {}).map(([key, val]) =>
    [key, ...toList(val)].map(String),
  );
  const aliasOf = new Map();
  const aliasNames = new Set();
  for (const group of groups) {
    group.forEach((name, idx) => {
      aliasNames.add(name);
      aliasOf.set(name, group.filter((_, j) => j !== idx));
    });
  }

  // Every name in any entry that contains one of `names`.
  const expand = (names) => {
    const out = new Set(names);
    for (const group of groups) {
      if (group.some((n) => names.has(n))) group.forEach((n) => out.add(n));
    }
    return out;
  };
  const booleanSet = expand(boolNames);
  const stringSet = expand(stringNames);
  const knownNames = new Set([...stringNames, ...boolNames, ...aliasNames]);

  const isString = (name) => stringSet.has(name);
  const argv = {};
  argv._ = [];

  function place(name, value) {
    const parts = name.split('.');
    if (parts.length === 1) {
      if (name in Object.prototype) {
        throw new Error(`Refusing to set reserved option name "${name}"`);
      }
    } else if (parts.includes('__proto__') || parts.includes('constructor')) {
      return;
    }

    let target = argv;
    for (let k = 0; k < parts.length - 1; k++) {
      const part = parts[k];
      const existing = ownValue(target, part);
      if (existing === undefined) {
        target[part] = {};
      } else if (!isContainer(existing)) {
        throw new Error(
          `Cannot set "${name}": "${parts.slice(0, k + 1).join('.')}" already holds a value`,
        );
      }
      target = target[part];
    }

    const leaf = parts[parts.length - 1];
    const current = ownValue(target, leaf);
    if (current === undefined || boolNames.has(name) || current === true || current === false) {
      target[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[leaf] = [current, value];
    }
  }

  function addPositional(value) {
    if (!Array.isArray(argv._)) {
      throw new Error('Cannot add a positional argument: "_" does not hold an array');
    }
    argv._.push(value);
  }

  // Give a value to a name and to its aliases.
  function set(name, value) {
    if (name === '_') {
      addPositional(value);
      return;
    }
    place(name, value);
    for (const other of aliasOf.get(name) ?? []) {
      if (other === '_') addPositional(copy(value));
      else place(other, copy(value));
    }
  }

  function hasPath(name) {
    let node = argv;
    for (const part of name.split('.')) {
      if (!isContainer(node) || !hasOwn(node, part)) return false;
      node = node[part];
    }
    return node !== undefined;
  }

  // Boolean options start out false, or at their default.
  for (const name of boolNames) {
    if (name === '_') {
      argv._ = hasOwn(defaults, name) ? coerceDefault(defaults[name], isString(name)) : false;
      continue;
    }
    const start = hasOwn(defaults, name)
      ? coerceDefault(defaults[name], isString(name))
      : false;
    for (const member of expand(new Set([name]))) {
      if (member !== '_') place(member, copy(start));
    }
  }

  const takesNext = (word, short) =>
    word !== undefined &&
    word !== '--' &&
    !OPTION_LIKE_RE.test(word) &&
    !(short && word === '');

  // Store an option value unless `unknown` rejects it.
  function emit(name, value, text, checkUnknown) {
    if (checkUnknown && unknown && !knownNames.has(name) && unknown(text) === false) return;
    set(name, value);
  }

  function handleLong(index) {
    const arg = words[index];
    if (arg.startsWith('--=') && arg.indexOf('=', 3) !== -1) {
      throw new Error(`Malformed option: ${arg}`);
    }

    const body = arg.slice(2);
    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      const value = boolNames.has(name) ? text !== 'false' : coerce(text, isString(name));
      emit(name, value, arg, true);
      return index + 1;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      emit(body.slice(3), false, arg, !boolAll);
      return index + 1;
    }

    const name = body;
    const next = words[index + 1];
    let value;
    let consumed = 0;
    if (boolAll || booleanSet.has(name)) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        consumed = 1;
      } else {
        value = isString(name) ? '' : true;
      }
    } else if (isString(name)) {
      if (takesNext(next, false)) {
        value = next;
        consumed = 1;
      } else {
        value = '';
      }
    } else if (takesNext(next, false)) {
      value = coerce(next, false);
      consumed = 1;
    } else {
      value = true;
    }

    emit(name, value, arg, !boolAll);
    return index + 1 + consumed;
  }

  function handleShort(index) {
    const arg = words[index];
    const body = arg.slice(1);

    for (let k = 0; k < body.length; k++) {
      const ch = body[k];
      const rest = body.slice(k + 1);
      const letter = LETTER_RE.test(ch);
      const last = k === body.length - 1;

      if (letter && rest.startsWith('=')) {
        const text = rest.slice(1);
        const value = boolNames.has(ch) ? text !== 'false' : coerce(text, isString(ch));
        emit(ch, value, arg, true);
        return index + 1;
      }

      if (letter && SHORT_VALUE_RE.test(rest)) {
        emit(ch, coerce(rest, isString(ch)), arg, true);
        return index + 1;
      }

      if (rest === '-' || (rest.length > 1 && !WORD_START_RE.test(rest))) {
        emit(ch, coerce(rest, isString(ch)), arg, true);
        return index + 1;
      }

      if (!last) {
        emit(ch, isString(ch) ? '' : true, arg, true);
        continue;
      }

      // Only the last letter in a group may take the next word.
      const next = words[index + 1];
      let value;
      let consumed = 0;
      if (booleanSet.has(ch)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          consumed = 1;
        } else {
          value = isString(ch) ? '' : true;
        }
      } else if (isString(ch)) {
        if (takesNext(next, true)) {
          value = next;
          consumed = 1;
        } else {
          value = '';
        }
      } else if (takesNext(next, true)) {
        value = coerce(next, false);
        consumed = 1;
      } else {
        value = true;
      }
      emit(ch, value, arg, true);
      return index + 1 + consumed;
    }

    return index + 1;
  }

  // Main loop
  let index = 0;
  let stopped = false;
  let afterDash = false;
  const dashWords = [];

  while (index < words.length) {
    const word = words[index];

    if (stopped) {
      if (!afterDash && word === '--') afterDash = true;
      else if (afterDash) dashWords.push(word);
      else addPositional(word);
      index++;
      continue;
    }

    if (afterDash) {
      dashWords.push(word);
      index++;
      continue;
    }

    if (word === '--') {
      afterDash = true;
      index++;
      continue;
    }

    if (word.startsWith('--')) {
      index = handleLong(index);
      continue;
    }

    if (word.length > 1 && word[0] === '-') {
      index = handleShort(index);
      continue;
    }

    // Ordinary word
    const value = isString('_') ? word : coerce(word, false);
    if (!unknown || unknown(word) !== false) addPositional(value);
    index++;
    if (stopEarly) stopped = true;
  }

  if (dashMode) {
    argv['--'] = dashWords;
  } else {
    for (const word of dashWords) addPositional(word);
  }

  // Defaults fill in only where nothing is set yet.
  for (const name of Object.keys(defaults)) {
    if (name === '_' || booleanSet.has(name)) continue;
    if (hasPath(name)) continue;
    set(name, copy(defaults[name]));
  }

  return argv;
}
```