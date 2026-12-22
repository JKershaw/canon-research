```javascript
// Command-line argument parser: an ES module with no dependencies beyond built-ins.

const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
// A word that reads as an option (one or two dashes, then a non-dash), so it is never taken as a value.
const OPTION_LIKE_RE = /^--?[^-]/;
const LETTER_RE = /^[A-Za-z]$/;
const WORD_CHAR_RE = /[A-Za-z0-9_]/;
const ENDS_IN_DIGIT_RE = /\d$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object';

function toList(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return [].concat(value).map(String);
}

function toNumber(text) {
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

function isSafeName(name) {
  if (name === '') return false;
  const segments = name.split('.');
  return segments[0] !== '_' && segments.every((s) => !UNSAFE_SEGMENTS.has(s));
}

function readPath(obj, name) {
  if (!isSafeName(name)) return undefined;
  let node = obj;
  for (const segment of name.split('.')) {
    if (!isObject(node) || !hasOwn(node, segment)) return undefined;
    node = node[segment];
  }
  return node;
}

function writePath(obj, name, value) {
  if (!isSafeName(name)) return;
  const segments = name.split('.');
  const leaf = segments.pop();
  let node = obj;
  for (const segment of segments) {
    const current = hasOwn(node, segment) ? node[segment] : undefined;
    if (!isObject(current) || Array.isArray(current)) node[segment] = {};
    node = node[segment];
  }
  node[leaf] = value;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const argv = Array.from(args ?? [], String);

  const booleanAll = options.boolean === true;
  const booleanNames = booleanAll ? [] : toList(options.boolean);
  const stringNames = toList(options.string);
  const booleanSet = new Set(booleanNames);
  const stringSet = new Set(stringNames);
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = options.stopEarly === true;
  const collectDashDash = options['--'] === true;

  // Alias groups: union-find over all alias pairs, so every name in a group is an alias of every other.
  const parent = new Map();
  const findRoot = (name) => {
    let r = name;
    while (parent.get(r) !== r) r = parent.get(r);
    return r;
  };
  const link = (a, b) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = findRoot(a);
    const rb = findRoot(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const aliasOpt = options.alias ?? {};
  for (const key of Object.keys(aliasOpt)) {
    for (const name of toList(aliasOpt[key])) link(key, name);
  }
  const membersByRoot = new Map();
  for (const name of parent.keys()) {
    const r = findRoot(name);
    if (!membersByRoot.has(r)) membersByRoot.set(r, []);
    membersByRoot.get(r).push(name);
  }
  const groupOf = (name) => (parent.has(name) ? membersByRoot.get(findRoot(name)) : [name]);
  const isNamed = (name) => booleanSet.has(name) || stringSet.has(name) || parent.has(name);
  const isBool = (name) => groupOf(name).some((m) => booleanSet.has(m));
  const isStr = (name) => groupOf(name).some((m) => stringSet.has(m));

  // Value conversion.
  // fromText: a value taken from a separate word or from a group's rest.
  // fromAttached: a value written as --name=value or attached in a single-dash group.
  const fromText = (name, text) => (isStr(name) ? text : toNumber(text));
  const fromAttached = (name, text) =>
    booleanSet.has(name) ? text !== 'false' : fromText(name, text);
  // The value of an option given with no value.
  const noValue = (name) => (isStr(name) && !isBool(name) ? '' : true);

  const result = { _: [] };
  if (collectDashDash) result['--'] = [];
  const tail = collectDashDash ? result['--'] : result._;
  const given = new Set();

  const accumulate = (name, value) => {
    const current = readPath(result, name);
    let next;
    if (current === undefined || typeof current === 'boolean') next = value;
    else if (Array.isArray(current)) next = [...current, value];
    else next = [current, value];
    for (const member of groupOf(name)) {
      writePath(result, member, next);
      given.add(member);
    }
  };

  // Stores an option value, after the unknown() check.
  // noEqDouble marks a double-dash option written without "=".
  const emit = (name, value, arg, noEqDouble = false) => {
    if (unknown && !isNamed(name) && !(noEqDouble && booleanAll) && unknown(arg) === false) return;
    accumulate(name, value);
  };

  // The last character of a single-dash group, which may take the next word.
  const takeNextForGroupChar = (name, arg, i) => {
    const next = argv[i + 1];
    if (isBool(name)) {
      if (next === 'true' || next === 'false') {
        emit(name, next === 'true', arg);
        return i + 1;
      }
      emit(name, true, arg);
      return i;
    }
    if (next !== undefined && next !== '' && !OPTION_LIKE_RE.test(next)) {
      emit(name, fromText(name, next), arg);
      return i + 1;
    }
    emit(name, noValue(name), arg);
    return i;
  };

  // Single-dash group such as -abc, -n5, -a=1, -a/b/c, -a-.
  const parseGroup = (arg, i) => {
    const s = arg.slice(1);
    const n = s.length;
    for (let j = 0; j < n; j++) {
      const c = s[j];
      const rest = s.slice(j + 1);
      const letter = LETTER_RE.test(c);

      // A letter directly followed by "=" takes what follows and ends the group.
      if (letter && s[j + 1] === '=') {
        emit(c, fromAttached(c, s.slice(j + 2)), arg);
        return i;
      }
      // A group ending in "-" gives the character before it the value "-".
      if (j === n - 2 && s[n - 1] === '-') {
        emit(c, fromAttached(c, '-'), arg);
        return i;
      }
      // A letter takes the rest of the group if the rest ends in a number.
      if (letter && rest.length > 0 && ENDS_IN_DIGIT_RE.test(rest)) {
        emit(c, fromAttached(c, rest), arg);
        return i;
      }
      // Any character takes the rest if the next character is not a word character and is not last.
      if (j < n - 2 && !WORD_CHAR_RE.test(s[j + 1])) {
        emit(c, fromAttached(c, rest), arg);
        return i;
      }
      if (j < n - 1) {
        emit(c, noValue(c), arg);
      } else {
        return takeNextForGroupChar(c, arg, i);
      }
    }
    return i;
  };

  // Double-dash option: --name, --name=value, --no-name.
  const parseLong = (arg, i) => {
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      const name = arg.slice(2, eq);
      emit(name, fromAttached(name, arg.slice(eq + 1)), arg);
      return i;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      emit(arg.slice(5), false, arg, true);
      return i;
    }
    const name = arg.slice(2);
    const next = argv[i + 1];
    // boolean: true applies to double-dash options that are not string options.
    if (isBool(name) || (booleanAll && !isStr(name))) {
      if (next === 'true' || next === 'false') {
        emit(name, next === 'true', arg, true);
        return i + 1;
      }
      emit(name, true, arg, true);
      return i;
    }
    if (next !== undefined && !OPTION_LIKE_RE.test(next)) {
      emit(name, fromText(name, next), arg, true);
      return i + 1;
    }
    emit(name, noValue(name), arg, true);
    return i;
  };

  // Main scan.
  let stopped = false;
  let ended = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (ended) {
      tail.push(arg);
      continue;
    }
    if (arg === '--') {
      ended = true;
      continue;
    }
    if (stopped) {
      result._.push(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      i = parseLong(arg, i);
    } else if (arg.length > 1 && arg[0] === '-') {
      i = parseGroup(arg, i);
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(isStr('_') ? arg : toNumber(arg));
      }
      if (stopEarly) stopped = true;
    }
  }

  // Defaults and boolean fill-ins, for groups that were not given.
  const seen = new Set();
  const candidates = [...booleanNames, ...stringNames, ...parent.keys(), ...Object.keys(defaults)];
  for (const name of candidates) {
    if (seen.has(name)) continue;
    const group = groupOf(name);
    group.forEach((m) => seen.add(m));
    if (group.some((m) => given.has(m))) continue;

    let apply = false;
    let value;
    if (group.some((m) => booleanSet.has(m))) {
      // A default under an alias of a listed boolean has no effect; otherwise the option is false.
      const listed = group.find((m) => booleanSet.has(m) && hasOwn(defaults, m));
      apply = true;
      value = listed !== undefined ? defaults[listed] : false;
    } else {
      const keyed = group.find((m) => hasOwn(defaults, m));
      if (keyed !== undefined) {
        apply = true;
        value = defaults[keyed];
      }
    }
    if (apply) {
      for (const member of group) writePath(result, member, value);
    }
  }

  return result;
}
```