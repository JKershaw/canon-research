```javascript
/**
 * parse(args, opts): turn the words typed after a command into an object.
 *
 * Choices where the definition left room:
 *  - Names whose dotted segments include `__proto__` or `constructor` are ignored.
 *    The top-level keys `_` and `--` belong to the result, so options with those
 *    names are ignored too. An ignored option still consumes the value it would
 *    have taken, so that value is never mistaken for a loose word.
 *  - Dotted paths only follow own data properties. A scalar or array standing
 *    where a nested object is needed is replaced by an object (later input wins).
 *  - Defaults fill gaps only. They never overwrite a parsed value and never
 *    replace anything standing in a dotted path.
 *  - Options that were never typed are absent from the result.
 *  - `unknown` sees undeclared options and loose words. Words that pass through as
 *    untouched text (after a stopEarly stop, or after `--`) are not filtered.
 *  - Inside a single-dash group, a boolean letter takes an attached value only in
 *    the `-x=value` form, so `-vn5` sets v to true and n to 5.
 *  - "Ends in a number" means the token ends in a digit.
 *  - A repeated option collects its values in order. Aliases each get their own
 *    copy of the collected array.
 */

const RESERVED_KEYS = new Set(['_', '--']);
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor']);
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX = /^([-+]?)0x([0-9a-f]+)$/i;
const PUNCTUATION = /^[\p{P}\p{S}]$/u;
const ENDS_IN_DIGIT = /\d$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const define = (obj, key, value) =>
  Object.defineProperty(obj, key, { value, writable: true, enumerable: true, configurable: true });
const isOptionWord = (w) => w.length > 1 && w[0] === '-';

function isIgnoredName(name) {
  const segs = name.split('.');
  return RESERVED_KEYS.has(segs[0]) || segs.some((s) => FORBIDDEN_SEGMENTS.has(s));
}

function namesFrom(value) {
  const list = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];
  return list.filter((s) => typeof s === 'string' && s !== '' && !isIgnoredName(s));
}

function toNumberIfNumeric(text) {
  if (DECIMAL.test(text)) return Number(text);
  const hex = HEX.exec(text);
  if (hex) {
    const n = parseInt(hex[2], 16);
    return hex[1] === '-' ? -n : n;
  }
  return text;
}

function getPath(root, segs) {
  let cur = root;
  for (const seg of segs) {
    if (!isPlainObject(cur) || !hasOwn(cur, seg)) return undefined;
    cur = cur[seg];
  }
  return cur;
}

function setPath(root, segs, value) {
  let cur = root;
  for (let k = 0; k < segs.length - 1; k++) {
    const seg = segs[k];
    let next = hasOwn(cur, seg) ? cur[seg] : undefined;
    if (!isPlainObject(next)) {
      next = {};
      define(cur, seg, next);
    }
    cur = next;
  }
  define(cur, segs[segs.length - 1], value);
}

function canSetPath(root, segs) {
  let cur = root;
  for (let k = 0; k < segs.length - 1; k++) {
    const seg = segs[k];
    if (!hasOwn(cur, seg)) return true;
    if (!isPlainObject(cur[seg])) return false;
    cur = cur[seg];
  }
  return !hasOwn(cur, segs[segs.length - 1]);
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) throw new TypeError('parse: args must be an array');
  const o = typeof opts === 'object' && opts !== null ? opts : {};
  const argv = Array.from(args, (a) => String(a));

  const stopEarly = o.stopEarly === true;
  const keepDashDash = o['--'] === true;
  const boolAll = o.boolean === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const stringNames = new Set(namesFrom(o.string));
  const booleanNames = new Set(namesFrom(o.boolean));

  // Alias graph: bidirectional edges, with groups formed by transitive closure.
  const aliasGraph = new Map();
  const link = (a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!aliasGraph.has(x)) aliasGraph.set(x, new Set());
      aliasGraph.get(x).add(y);
    }
  };
  if (typeof o.alias === 'object' && o.alias !== null) {
    for (const [name, targets] of Object.entries(o.alias)) {
      if (name === '' || isIgnoredName(name)) continue;
      if (!aliasGraph.has(name)) aliasGraph.set(name, new Set());
      for (const target of namesFrom(targets)) link(name, target);
    }
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    let group = groupCache.get(name);
    if (group) return group;
    group = [name];
    const seen = new Set(group);
    for (let k = 0; k < group.length; k++) {
      for (const next of aliasGraph.get(group[k]) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
      }
    }
    groupCache.set(name, group);
    return group;
  };

  const kindOf = (name) => {
    const group = groupOf(name);
    if (group.some((n) => booleanNames.has(n))) return 'boolean';
    if (group.some((n) => stringNames.has(n))) return 'string';
    return 'plain';
  };

  const isKnown = (name) =>
    aliasGraph.has(name) || stringNames.has(name) || booleanNames.has(name);

  const out = { _: [] };
  const loose = out._;
  const afterDashDash = [];
  const touched = new Set();
  let stopped = false;
  let ended = false;

  // Write a value under a name and all of its aliases. Repeats collect into an
  // array. A boolean (or `replace`) value overwrites instead.
  const store = (name, value, replace) => {
    const prev = getPath(out, name.split('.'));
    let next = value;
    if (prev !== undefined && !replace && typeof prev !== 'boolean') {
      if (Array.isArray(prev)) {
        prev.push(value); // we created this array, so in-place append is safe
        next = prev;
      } else {
        next = [prev, value];
      }
    }
    for (const member of groupOf(name)) {
      setPath(out, member.split('.'), next);
      touched.add(member);
    }
  };

  // Central gate for every option. Ignored names never reach `unknown`.
  const emit = (name, value, token, replace) => {
    if (isIgnoredName(name)) return;
    if (!isKnown(name) && unknown !== null && unknown(token) === false) return;
    store(name, value, replace);
  };

  const addLoose = (arg) => {
    if (unknown === null || unknown(arg) !== false) loose.push(toNumberIfNumeric(arg));
    if (stopEarly) stopped = true;
  };

  // An option that has no attached value. Returns the index of the last word consumed.
  const takeNext = (name, token, index, onOffWord) => {
    let kind = kindOf(name);
    if (onOffWord && kind === 'plain') kind = 'boolean';
    const next = argv[index + 1];

    if (kind === 'boolean') {
      if (next === 'true' || next === 'false') {
        emit(name, next === 'true', token, true);
        return index + 1;
      }
      emit(name, true, token, true);
      return index;
    }
    if (next !== undefined && !isOptionWord(next)) {
      emit(name, kind === 'string' ? next : toNumberIfNumeric(next), token, false);
      return index + 1;
    }
    emit(name, kind === 'string' ? '' : true, token, false);
    return index;
  };

  // A token like -abc, -n5, -p/tmp, -k=v. Returns the index of the last word consumed.
  const shortGroup = (token, index) => {
    const endsInDigit = ENDS_IN_DIGIT.test(token);
    let p = 1;
    while (p < token.length) {
      const name = String.fromCodePoint(token.codePointAt(p));
      const after = p + name.length;
      if (after === token.length) return takeNext(name, token, index, false);

      const kind = kindOf(name);
      if (kind === 'boolean') {
        if (token[after] === '=') {
          emit(name, token.slice(after + 1) !== 'false', token, true);
          return index;
        }
      } else {
        const first = String.fromCodePoint(token.codePointAt(after));
        if (PUNCTUATION.test(first) || endsInDigit) {
          const text = token[after] === '=' ? token.slice(after + 1) : token.slice(after);
          emit(name, kind === 'string' ? text : toNumberIfNumeric(text), token, false);
          return index;
        }
      }
      emit(name, kind === 'string' ? '' : true, token, kind === 'boolean');
      p = after;
    }
    return index;
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];

    if (ended) {
      afterDashDash.push(arg);
      continue;
    }
    if (stopped) {
      if (arg === '--') ended = true;
      else loose.push(arg);
      continue;
    }
    if (arg === '--') {
      ended = true;
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);

      if (name === '') {
        addLoose(arg);
      } else if (eq !== -1) {
        const value = body.slice(eq + 1);
        const kind = kindOf(name);
        if (kind === 'boolean') emit(name, value !== 'false', arg, true);
        else emit(name, kind === 'string' ? value : toNumberIfNumeric(value), arg, false);
      } else if (name.length > 3 && name.startsWith('no-')) {
        emit(name.slice(3), false, arg, true);
      } else {
        index = takeNext(name, arg, index, boolAll);
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      index = shortGroup(arg, index);
    } else {
      addLoose(arg);
    }
  }

  // Give each alias its own copy of any collected array.
  for (const name of touched) {
    const segs = name.split('.');
    const value = getPath(out, segs);
    if (Array.isArray(value)) setPath(out, segs, value.slice());
  }

  // Defaults fill gaps only.
  if (typeof o.default === 'object' && o.default !== null) {
    for (const [name, value] of Object.entries(o.default)) {
      if (value === undefined || name === '' || isIgnoredName(name)) continue;
      const pathList = groupOf(name).map((m) => m.split('.'));
      if (pathList.some((segs) => getPath(out, segs) !== undefined)) continue;
      if (!pathList.every((segs) => canSetPath(out, segs))) continue;
      for (const segs of pathList) {
        setPath(out, segs, Array.isArray(value) ? value.slice() : value);
      }
    }
  }

  if (keepDashDash) {
    define(out, '--', afterDashDash);
  } else {
    for (const word of afterDashDash) loose.push(word);
  }
  return out;
}
```