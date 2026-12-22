```javascript
// Command-line argument parser. Turns the words typed after a command into an object.

const DASH_VALUE = /^--?[^-]/;
const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const LETTER = /^\p{L}$/u;
const WORD_START = /^[\p{L}\p{N}_]/u;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTraversable = (v) => v !== null && typeof v === 'object';
const toList = (v) =>
  v === undefined || v === null || typeof v === 'boolean' ? [] : [].concat(v).map(String);
const copyValue = (v) => (Array.isArray(v) ? v.slice() : v);
const isUnsafe = (parts) => parts.some((p) => p === '__proto__' || p === 'constructor');
const toNumber = (text) => (NUMBER.test(text) || HEX.test(text) ? Number(text) : text);
const takesNextLong = (w) => w !== undefined && w !== '--' && !DASH_VALUE.test(w);
const takesNextShort = (w) => w !== undefined && w !== '' && w !== '--' && !DASH_VALUE.test(w);

function hasPath(root, parts) {
  let o = root;
  for (const p of parts) {
    if (!isTraversable(o) || !hasOwn(o, p)) return false;
    o = o[p];
  }
  return true;
}

// Returns the object that holds the last part of a dotted path, creating
// intermediate objects as needed.
function parentOf(root, parts) {
  let o = root;
  for (let k = 0; k < parts.length - 1; k++) {
    const p = parts[k];
    if (!hasOwn(o, p) || !isTraversable(o[p])) o[p] = {};
    o = o[p];
  }
  return o;
}

// Sets a value under a (possibly dotted) name, collecting repeated values.
function collect(root, name, value, replace) {
  const parts = name.split('.');
  if (isUnsafe(parts)) return;
  const o = parentOf(root, parts);
  const last = parts[parts.length - 1];
  if (!hasOwn(o, last) || replace || typeof o[last] === 'boolean') o[last] = value;
  else if (Array.isArray(o[last])) o[last].push(value);
  else o[last] = [o[last], value];
}

// Sets a value under a (possibly dotted) name without collecting.
function fill(root, name, value) {
  const parts = name.split('.');
  if (isUnsafe(parts)) return;
  const o = parentOf(root, parts);
  o[parts[parts.length - 1]] = value;
}

export default function parse(args = [], opts = {}) {
  const options = opts ?? {};
  const defaults = isObject(options.default) ? options.default : {};
  const aliases = isObject(options.alias) ? options.alias : {};
  const stopEarly = Boolean(options.stopEarly);
  const collectDashDash = Boolean(options['--']);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const boolAll = options.boolean === true;
  const listedBool = toList(options.boolean);
  const listedString = toList(options.string);

  // Alias graph: names linked in either direction form one group.
  const adjacency = new Map();
  for (const key of Object.keys(aliases)) {
    for (const target of toList(aliases[key])) {
      if (target === key) continue;
      if (!adjacency.has(key)) adjacency.set(key, new Set());
      if (!adjacency.has(target)) adjacency.set(target, new Set());
      adjacency.get(key).add(target);
      adjacency.get(target).add(key);
    }
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length) {
      for (const next of adjacency.get(stack.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    const group = [...seen];
    for (const member of group) groupCache.set(member, group);
    return group;
  };

  const expand = (names) => {
    const set = new Set();
    for (const n of names) for (const m of groupOf(n)) set.add(m);
    return set;
  };

  const stringNames = expand(listedString);
  const booleanNames = expand(listedBool);
  const knownNames = new Set([
    ...listedString,
    ...listedBool,
    ...Object.keys(aliases),
    ...adjacency.keys(),
  ]);

  const out = {};
  const positional = [];
  const trailing = [];

  const setOption = (name, value) => {
    const replace = booleanNames.has(name);
    for (const member of groupOf(name)) collect(out, member, value, replace);
  };

  const convert = (name, text) => (stringNames.has(name) ? text : toNumber(text));

  // True when the option or word should be dropped because `unknown` rejected it.
  const rejected = (known, text) => !known && unknown !== null && unknown(text) === false;

  // Boolean options are set before any words are read.
  for (const name of listedBool) {
    setOption(name, hasOwn(defaults, name) ? copyValue(defaults[name]) : false);
  }

  // Handles `--name`, `--name=value` and `--no-name`. Returns words consumed.
  const handleLong = (arg, next) => {
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      const name = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      if (rejected(knownNames.has(name), arg)) return 0;
      let value;
      if (stringNames.has(name)) value = text;
      else if (listedBool.includes(name)) value = text !== 'false';
      else value = toNumber(text);
      setOption(name, value);
      return 0;
    }

    const negated = /^--no-(.+)$/.exec(arg);
    if (negated) {
      const name = negated[1];
      if (!rejected(boolAll || knownNames.has(name), arg)) setOption(name, false);
      return 0;
    }

    const name = arg.slice(2);
    const known = boolAll || knownNames.has(name);
    const isString = stringNames.has(name);
    let value;
    let consumed = 0;

    if (boolAll || booleanNames.has(name)) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        consumed = 1;
      } else {
        value = isString ? '' : true;
      }
    } else if (takesNextLong(next)) {
      value = convert(name, next);
      consumed = 1;
    } else {
      value = isString ? '' : true;
    }

    if (!rejected(known, arg)) setOption(name, value);
    return consumed;
  };

  // Handles a single-dash group such as `-abc`, `-n5`, `-a=1` or `-5`.
  // Returns words consumed.
  const handleShort = (arg, next) => {
    const s = arg.slice(1);

    for (let j = 0; j < s.length; j++) {
      const ch = s[j];
      const after = s.slice(j + 1);
      const known = knownNames.has(ch);
      const isLast = j === s.length - 1;

      let value;
      let takesRest = false;

      if (LETTER.test(ch) && after.startsWith('=')) {
        value = convert(ch, after.slice(1));
        takesRest = true;
      } else if (LETTER.test(ch) && /\d\.?$/.test(after)) {
        value = convert(ch, after);
        takesRest = true;
      } else if (after === '-') {
        value = convert(ch, after);
        takesRest = true;
      } else if (after.length > 1 && !WORD_START.test(after)) {
        value = convert(ch, after);
        takesRest = true;
      }

      if (takesRest) {
        if (!rejected(known, '-' + s.slice(j))) setOption(ch, value);
        return 0;
      }

      const typed = '-' + ch;

      if (isLast) {
        let consumed = 0;
        if (booleanNames.has(ch)) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            consumed = 1;
          } else {
            value = stringNames.has(ch) ? '' : true;
          }
        } else if (takesNextShort(next)) {
          value = convert(ch, next);
          consumed = 1;
        } else {
          value = stringNames.has(ch) ? '' : true;
        }
        if (!rejected(known, typed)) setOption(ch, value);
        return consumed;
      }

      value = stringNames.has(ch) ? '' : true;
      if (!rejected(known, typed)) setOption(ch, value);
    }

    return 0;
  };

  let afterDashDash = false;
  let stopped = false;

  for (let i = 0; i < args.length; i++) {
    const arg = String(args[i]);
    const next = i + 1 < args.length ? String(args[i + 1]) : undefined;

    if (afterDashDash) {
      trailing.push(arg);
      continue;
    }

    if (stopped) {
      if (arg === '--') afterDashDash = true;
      else positional.push(arg);
      continue;
    }

    if (arg === '--') {
      afterDashDash = true;
      continue;
    }

    let consumed;
    if (arg.startsWith('--')) {
      consumed = handleLong(arg, next);
    } else if (arg.length > 1 && arg[0] === '-') {
      consumed = handleShort(arg, next);
    } else {
      // Plain word.
      if (!unknown || unknown(arg) !== false) positional.push(convert('_', arg));
      if (stopEarly) stopped = true;
      continue;
    }
    i += consumed;
  }

  // Defaults fill options that were not given, under all their names.
  // Names in `boolean` were already handled before parsing.
  for (const key of Object.keys(defaults)) {
    if (booleanNames.has(key)) continue;
    for (const member of groupOf(key)) {
      const parts = member.split('.');
      if (isUnsafe(parts) || hasPath(out, parts)) continue;
      fill(out, member, copyValue(defaults[key]));
    }
  }

  if (collectDashDash) {
    out['--'] = trailing;
    out._ = positional;
  } else {
    out._ = positional.concat(trailing);
  }

  return out;
}
```