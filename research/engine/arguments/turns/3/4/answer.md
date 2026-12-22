```javascript
// Command-line argument parser (minimist-style). Node.js built-ins only.

const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-f]+$/i;
const TRAILING_NUMBER_RE = /-?\d+(?:\.\d*)?(?:e-?\d+)?$/;
const LETTER_RE = /^[A-Za-z]$/;
const PUNCTUATION_START_RE = /^[^A-Za-z0-9]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const toList = (x) => (Array.isArray(x) ? x.map(String) : typeof x === 'string' ? [x] : []);

// Text that looks like a number becomes one; anything else stays as typed.
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const convert = (s) => (isNumeric(s) ? Number(s) : s);

// Copies plain objects and arrays so that parsing never mutates caller defaults.
const clone = (v) => {
  if (Array.isArray(v)) return v.map(clone);
  if (isPlainObject(v) && Object.getPrototypeOf(v) === Object.prototype) {
    const copy = {};
    for (const k of Object.keys(v)) copy[k] = clone(v[k]);
    return copy;
  }
  return v;
};

export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const options = opts ?? {};

  const stopEarly = options.stopEarly === true;
  const dashOption = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;
  const defaults = options.default ?? {};

  const declaredStrings = toList(options.string);
  const declaredBooleans = allBooleans ? [] : toList(options.boolean);
  // Naming "_" in `string` keeps every loose word as text.
  const looseAsText = declaredStrings.includes('_');

  // Alias graph: names linked by `alias` form one group, so setting one sets all.
  const links = new Map();
  const link = (a, b) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!links.has(from)) links.set(from, new Set());
      links.get(from).add(to);
    }
  };
  for (const [name, targets] of Object.entries(options.alias ?? {})) {
    for (const target of toList(targets)) link(name, target);
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (!groupCache.has(name)) {
      const members = [name];
      for (let k = 0; k < members.length; k++) {
        for (const next of links.get(members[k]) ?? []) {
          if (!members.includes(next)) members.push(next);
        }
      }
      for (const m of members) groupCache.set(m, members);
    }
    return groupCache.get(name);
  };

  // Expanded sets: every alias of a declared option counts as that option.
  const strings = new Set();
  for (const name of declaredStrings) {
    if (name === '_') continue;
    for (const m of groupOf(name)) strings.add(m);
  }
  const booleans = new Set();
  for (const name of declaredBooleans) {
    for (const m of groupOf(name)) booleans.add(m);
  }
  // Only names typed directly in `boolean` get the true/false rule for --name=value.
  const directBooleans = new Set(declaredBooleans);

  const isKnown = (name) => strings.has(name) || booleans.has(name) || groupOf(name).length > 1;
  const pathOf = (name) => (name.length > 1 && name.includes('.') ? name.split('.') : [name]);
  const isUnsafePath = (path) =>
    path[0] === '_' || path.some((s) => s === '' || s === '__proto__' || s === 'constructor');

  // A string option keeps its text; everything else is converted when it looks numeric.
  const attach = (name, raw) => (strings.has(name) ? raw : convert(raw));
  const peek = (i) => (i + 1 < words.length ? words[i + 1] : undefined);
  // A word can be a value unless it looks like an option. Only a double-dash
  // option may take an empty word.
  const takesValue = (word, allowEmpty) =>
    word !== undefined &&
    !(word.length > 1 && word[0] === '-') &&
    (allowEmpty || word !== '');

  const out = { _: [] };
  if (dashOption) out['--'] = [];
  const afterDash = dashOption ? out['--'] : out._;

  const hasPath = (path) => {
    let node = out;
    for (const key of path) {
      if (!isPlainObject(node) || !hasOwn(node, key)) return false;
      node = node[key];
    }
    return node !== undefined;
  };

  // Sets a value at a (possibly nested) path. Repeats collect into an array,
  // unless the option is boolean or its current value is a boolean.
  const assign = (path, value, replace) => {
    if (isUnsafePath(path)) return;
    let node = out;
    for (let k = 0; k < path.length - 1; k++) {
      const key = path[k];
      if (!hasOwn(node, key) || !isPlainObject(node[key])) node[key] = {};
      node = node[key];
    }
    const last = path[path.length - 1];
    const prev = hasOwn(node, last) ? node[last] : undefined;
    if (prev === undefined) node[last] = value;
    else if (replace || typeof prev === 'boolean') node[last] = value;
    else if (Array.isArray(prev)) prev.push(value);
    else node[last] = [prev, value];
  };

  // Writes an option and all its aliases. An undeclared option is first offered
  // to `unknown`; if that returns false, the option is dropped.
  const emit = (name, value, arg, undeclared, replaceAll) => {
    if (undeclared && unknown && unknown(arg) === false) return;
    for (const member of groupOf(name)) {
      assign(pathOf(member), value, replaceAll || booleans.has(member));
    }
  };

  const addLoose = (word) => {
    if (unknown && unknown(word) === false) return;
    out._.push(looseAsText ? word : convert(word));
  };

  // Boolean options start out false (or their default), under all their aliases.
  const initialised = new Set();
  for (const name of declaredBooleans) {
    const members = groupOf(name);
    const source = members.find((m) => hasOwn(defaults, m) && defaults[m] !== undefined);
    const value = source === undefined ? false : defaults[source];
    for (const m of members) {
      if (initialised.has(m)) continue;
      initialised.add(m);
      assign(pathOf(m), clone(value), true);
    }
  }

  // Handles "--name", "--name=value" and "--no-name". Returns the new index.
  const parseLong = (arg, i) => {
    const body = arg.slice(2);

    const eq = body.indexOf('=');
    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      const value = directBooleans.has(name) ? raw !== 'false' : attach(name, raw);
      emit(name, value, arg, !isKnown(name), false);
      return i;
    }

    // --no-name sets false and never takes the next word.
    const negated = /^no-(.+)$/.exec(body);
    if (negated) {
      const name = negated[1];
      emit(name, false, arg, !(allBooleans || isKnown(name)), allBooleans);
      return i;
    }

    const next = peek(i);
    const isBool = allBooleans || booleans.has(body);
    const isString = strings.has(body);
    let value;
    let consumed = false;
    if (!isBool && takesValue(next, true)) {
      value = attach(body, next);
      consumed = true;
    } else if (isBool && !isString && (next === 'true' || next === 'false')) {
      value = next === 'true';
      consumed = true;
    } else {
      value = isString ? '' : true;
    }
    if (consumed) i += 1;
    emit(body, value, arg, !(allBooleans || isKnown(body)), allBooleans);
    return i;
  };

  // Handles "-abc", "-n5", "-p/tmp", "-k=v". Returns the new index.
  const parseShort = (arg, i) => {
    const group = arg.slice(1);
    const lastIndex = group.length - 1;

    // Every letter except the last. A letter may take the rest of the group
    // as its value when that rest starts with punctuation, starts with "=",
    // or ends in a number.
    for (let j = 0; j < lastIndex; j++) {
      const letter = group[j];
      const rest = group.slice(j + 1);
      const undeclared = !isKnown(letter);
      if (LETTER_RE.test(letter)) {
        if (rest[0] === '=') {
          emit(letter, attach(letter, rest.slice(1)), arg, undeclared, false);
          return i;
        }
        if (PUNCTUATION_START_RE.test(rest) || TRAILING_NUMBER_RE.test(rest)) {
          emit(letter, attach(letter, rest), arg, undeclared, false);
          return i;
        }
      }
      emit(letter, strings.has(letter) ? '' : true, arg, undeclared, false);
    }

    // The last letter is the only one that can take the next word.
    const lastKey = group[lastIndex];
    const next = peek(i);
    const isBool = booleans.has(lastKey);
    const isString = strings.has(lastKey);
    let value;
    let consumed = false;
    if (!isBool && takesValue(next, false)) {
      value = attach(lastKey, next);
      consumed = true;
    } else if (isBool && !isString && (next === 'true' || next === 'false')) {
      value = next === 'true';
      consumed = true;
    } else {
      value = isString ? '' : true;
    }
    if (consumed) i += 1;
    emit(lastKey, value, arg, !isKnown(lastKey), false);
    return i;
  };

  let dashSeen = false;
  let stopped = false;
  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    // Everything after the first "--" stays as text and is never passed to unknown.
    if (dashSeen) {
      afterDash.push(arg);
      continue;
    }
    if (arg === '--') {
      dashSeen = true;
      continue;
    }
    // With stopEarly, everything after the first loose word is kept as text.
    if (stopped) {
      out._.push(arg);
      continue;
    }

    if (arg.startsWith('--') && arg.length > 2) {
      i = parseLong(arg, i);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i = parseShort(arg, i);
    } else {
      addLoose(arg);
      if (stopEarly) stopped = true;
    }
  }

  // Defaults fill in whatever was not set (boolean defaults were applied above).
  for (const name of Object.keys(defaults)) {
    if (defaults[name] === undefined) continue;
    const members = groupOf(name);
    if (members.some((m) => hasPath(pathOf(m)))) continue;
    for (const m of members) assign(pathOf(m), clone(defaults[name]), false);
  }

  return out;
}
```