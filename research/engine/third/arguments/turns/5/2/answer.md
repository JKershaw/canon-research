```javascript
// parse.js — command-line argument parser (ES module, Node.js built-ins only)

const NUMBER_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0x[0-9a-fA-F]+)$/;
const OPTION_LIKE_RE = /^--?[^-]/;
const LETTER_RE = /^\p{L}$/u;
const WORD_CHAR_RE = /^[\p{L}\d_]$/u;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Normalise a name or list of names to an array of strings.
const toList = (x) => {
  if (x == null || typeof x === 'boolean') return [];
  return (Array.isArray(x) ? x : [x]).map(String);
};

const convert = (text) => (NUMBER_RE.test(text) ? Number(text) : text);

// Build alias groups (connected components of the alias graph).
// Returns a function mapping a name to every name in its group.
function buildGroups(aliasMap, names) {
  const parent = new Map();

  const find = (x) => {
    if (!parent.has(x)) parent.set(x, x);
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = x;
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

  names.forEach((n) => find(n));
  for (const [key, target] of Object.entries(aliasMap)) {
    find(key);
    toList(target).forEach((t) => union(key, t));
  }

  const members = new Map();
  for (const name of [...parent.keys()]) {
    const root = find(name);
    if (!members.has(root)) members.set(root, []);
    members.get(root).push(name);
  }

  return (name) => (parent.has(name) ? members.get(find(name)) : [name]);
}

export default function parse(args = [], opts = {}) {
  opts = opts || {};
  const input = (args || []).map(String);

  const boolTrue = opts.boolean === true;
  const stringNames = toList(opts.string);
  const boolNames = boolTrue ? [] : toList(opts.boolean);
  const aliasMap = opts.alias || {};
  const defaults = opts.default || {};
  const stopEarly = opts.stopEarly === true;
  const dashDash = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  const stringSet = new Set(stringNames);
  const boolSet = new Set(boolNames);
  const groupOf = buildGroups(aliasMap, [...stringNames, ...boolNames]);

  // Names that count as "named in string, boolean or alias".
  const knownNames = new Set([...stringNames, ...boolNames]);
  for (const [key, target] of Object.entries(aliasMap)) {
    knownNames.add(key);
    toList(target).forEach((t) => knownNames.add(t));
  }
  const isKnown = (name) => knownNames.has(name);

  const isStr = (name) => groupOf(name).some((n) => stringSet.has(n));
  const isBoolOpt = (name) => groupOf(name).some((n) => boolSet.has(n));
  const valueFor = (name, text) => (isStr(name) ? text : convert(text));

  const result = {};
  const positional = [];
  result._ = positional;
  if (dashDash) result['--'] = [];

  const hasPath = (name) => {
    let target = result;
    for (const p of name.split('.')) {
      if (target === null || typeof target !== 'object' || !hasOwn(target, p)) return false;
      target = target[p];
    }
    return true;
  };

  // True if the dotted name can be written without overwriting a non-object.
  const canSetPath = (name) => {
    const parts = name.split('.');
    if (parts.some((p) => UNSAFE_KEYS.has(p))) return false;
    let target = result;
    for (const p of parts.slice(0, -1)) {
      if (!hasOwn(target, p)) return true;
      if (target[p] === null || typeof target[p] !== 'object') return false;
      target = target[p];
    }
    return true;
  };

  const setPath = (name, value, bool) => {
    const parts = name.split('.');
    if (parts.some((p) => UNSAFE_KEYS.has(p))) return;
    let target = result;
    for (const p of parts.slice(0, -1)) {
      if (!hasOwn(target, p) || target[p] === null || typeof target[p] !== 'object') {
        target[p] = {};
      }
      target = target[p];
    }
    const key = parts[parts.length - 1];
    const current = hasOwn(target, key) ? target[key] : undefined;
    if (current === undefined || bool || current === true || current === false) {
      target[key] = value;
    } else if (Array.isArray(current)) {
      target[key] = [...current, value];
    } else {
      target[key] = [current, value];
    }
  };

  // Set an option under every name in its alias group.
  const assign = (name, value) => {
    const bool = isBoolOpt(name);
    for (const n of groupOf(name)) setPath(n, value, bool);
  };

  // Apply unknown() before setting; a false result drops the option.
  const emit = (word, name, value, known) => {
    if (!known && unknown && unknown(word) === false) return;
    assign(name, value);
  };

  // Boolean options start with their default (or false) before any words are read.
  for (const name of boolNames) {
    const value = hasOwn(defaults, name) ? defaults[name] : false;
    for (const n of groupOf(name)) setPath(n, value, true);
  }

  const parseLong = (word, index) => {
    const body = word.slice(2);

    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      const value = boolNames.includes(name) ? text !== 'false' : valueFor(name, text);
      emit(word, name, value, isKnown(name));
      return index;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      emit(word, name, false, boolTrue || isKnown(name));
      return index;
    }

    const name = body;
    const next = index + 1 < input.length ? input[index + 1] : undefined;
    const str = isStr(name);
    let value;
    let consumed = false;

    if (boolTrue || isBoolOpt(name)) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        consumed = true;
      } else {
        value = str ? '' : true;
      }
    } else if (next !== undefined && next !== '--' && !OPTION_LIKE_RE.test(next)) {
      value = valueFor(name, next);
      consumed = true;
    } else {
      value = str ? '' : true;
    }

    emit(word, name, value, boolTrue || isKnown(name));
    return consumed ? index + 1 : index;
  };

  const parseShort = (word, index) => {
    const group = word.slice(1);
    const last = group.length - 1;

    for (let j = 0; j <= last; j++) {
      const ch = group[j];
      const rest = group.slice(j + 1);

      if (j < last) {
        // A character that takes the rest of the group as its value ends the group.
        const attached =
          (LETTER_RE.test(ch) && rest[0] === '=') ? rest.slice(1) :
          (LETTER_RE.test(ch) && /\d\.?$/.test(rest)) ? rest :
          (rest === '-') ? rest :
          (j + 1 < last && !WORD_CHAR_RE.test(group[j + 1])) ? rest :
          null;

        if (attached !== null) {
          emit(word, ch, valueFor(ch, attached), isKnown(ch));
          return index;
        }

        // Earlier characters never take a value from the next word.
        emit(word, ch, isStr(ch) ? '' : true, isKnown(ch));
        continue;
      }

      // Last character: may take the next word.
      const next = index + 1 < input.length ? input[index + 1] : undefined;
      let value;
      let consumed = false;

      if (isBoolOpt(ch)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          consumed = true;
        } else {
          value = isStr(ch) ? '' : true;
        }
      } else if (next !== undefined && next !== '' && next !== '--' && !OPTION_LIKE_RE.test(next)) {
        value = valueFor(ch, next);
        consumed = true;
      } else {
        value = isStr(ch) ? '' : true;
      }

      emit(word, ch, value, isKnown(ch));
      return consumed ? index + 1 : index;
    }

    return index;
  };

  let terminated = false;
  let stopped = false;

  for (let i = 0; i < input.length; i++) {
    const word = input[i];

    if (!terminated && word === '--') {
      terminated = true;
      continue;
    }
    if (terminated) {
      (dashDash ? result['--'] : positional).push(word);
      continue;
    }
    if (stopped) {
      positional.push(word);
      continue;
    }
    if (word.startsWith('--')) {
      i = parseLong(word, i);
      continue;
    }
    if (word.length > 1 && word[0] === '-') {
      i = parseShort(word, i);
      continue;
    }

    // Plain word.
    if (!unknown || unknown(word) !== false) {
      positional.push(stringSet.has('_') ? word : convert(word));
    }
    if (stopEarly) stopped = true;
  }

  // Defaults fill in options that were not given (boolean options were handled above).
  for (const key of Object.keys(defaults)) {
    if (isBoolOpt(key) || !canSetPath(key)) continue;
    if (hasPath(key)) continue;
    for (const n of groupOf(key)) {
      if (!hasPath(n) && canSetPath(n)) setPath(n, defaults[key], false);
    }
  }

  return result;
}
```