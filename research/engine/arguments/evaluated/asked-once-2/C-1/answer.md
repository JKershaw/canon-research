```js
// argv.js - command-line argument parser (ES module, Node.js built-ins only).
//
// Usage: parse(args, { string, boolean, alias, default, stopEarly, '--', unknown })
//
// Design choices where the definition left room:
//  - Option names `_`, `__proto__` and `constructor` (as any dot-separated segment) are ignored.
//    `_` is reserved for positional words.
//  - Aliases are treated as an equivalence group, so alias chains work transitively.
//  - When a dotted path runs into a non-object value, that value is replaced by an object.
//  - Numeric conversion uses Number(), so very large integers lose precision as usual.

const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const LETTER_RE = /^\p{L}$/u;
const WORD_CHAR_RE = /^[\p{L}\p{Nd}_]$/u;
const DIGIT_TAIL_RE = /\p{Nd}\.?$/u;
// A following word that starts with one or two dashes and then a non-dash
// cannot be taken as a value. A lone "-" can be taken.
const VALUE_BLOCKER_RE = /^--?[^-]/;
const LONG_WITHOUT_EQ_RE = /^--[^=]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const toList = (x) =>
  x === undefined || x === null || x === false ? [] : Array.isArray(x) ? x : [x];

const toNames = (x) =>
  toList(x)
    .filter((v) => v !== undefined && v !== null && v !== '')
    .map(String);

const isNumeric = (x) => {
  if (typeof x === 'number') return true;
  return typeof x === 'string' && (HEX_RE.test(x) || NUMBER_RE.test(x));
};

const isGuarded = (keys) =>
  keys[0] === '_' || keys.some((k) => k === '__proto__' || k === 'constructor');

// Builds a map from each alias-related name to the other names in its group.
function buildAliasGroups(alias) {
  const graph = new Map();
  const addEdge = (x, y) => {
    if (!graph.has(x)) graph.set(x, new Set());
    graph.get(x).add(y);
  };
  if (alias && typeof alias === 'object') {
    for (const [name, targets] of Object.entries(alias)) {
      for (const target of toList(targets)) {
        const other = String(target);
        addEdge(name, other);
        addEdge(other, name);
      }
    }
  }

  const groups = new Map();
  for (const start of graph.keys()) {
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length > 0) {
      for (const next of graph.get(stack.pop())) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    seen.delete(start);
    groups.set(start, [...seen]);
  }
  return groups;
}

export default function parse(args, opts) {
  const list = Array.isArray(args) ? args : [];
  const cfg = opts ?? {};

  const allBools = cfg.boolean === true;
  const aliasGroups = buildAliasGroups(cfg.alias);
  const aliasesOf = (name) => aliasGroups.get(name) ?? [];

  const bools = new Set();
  if (!allBools) {
    for (const name of toNames(cfg.boolean)) bools.add(name);
  }

  const strings = new Set();
  for (const name of toNames(cfg.string)) {
    strings.add(name);
    for (const alias of aliasesOf(name)) strings.add(alias);
  }

  // True if the name, or any alias of it, is listed in `boolean`.
  const isBoolName = (name) =>
    bools.has(name) || aliasesOf(name).some((alias) => bools.has(alias));

  const unknown = typeof cfg.unknown === 'function' ? cfg.unknown : null;
  const defaults =
    cfg.default && typeof cfg.default === 'object' ? cfg.default : {};
  const stopEarly = Boolean(cfg.stopEarly);

  const argv = { _: [] };
  const positional = argv._;

  // Whether an option is known for the purposes of `unknown`.
  const argDefined = (name, arg) =>
    (allBools && LONG_WITHOUT_EQ_RE.test(arg)) ||
    strings.has(name) ||
    bools.has(name) ||
    aliasGroups.has(name);

  // Stores a value at a dotted path. Repeated values are collected into an
  // array, except that boolean options and options whose current value is a
  // boolean have their value replaced.
  const setPath = (name, value) => {
    const keys = name.split('.');
    if (isGuarded(keys)) return;

    let obj = argv;
    for (const key of keys.slice(0, -1)) {
      let child = hasOwn(obj, key) ? obj[key] : undefined;
      if (child === null || typeof child !== 'object' || Array.isArray(child)) {
        child = {};
        obj[key] = child;
      }
      obj = child;
    }

    const last = keys[keys.length - 1];
    const current = hasOwn(obj, last) ? obj[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || isBoolName(name)) {
      obj[last] = value;
    } else if (Array.isArray(current)) {
      obj[last] = [...current, value];
    } else {
      obj[last] = [current, value];
    }
  };

  // Sets a value under a name and all of its aliases.
  const setGroup = (name, value) => {
    setPath(name, value);
    for (const alias of aliasesOf(name)) setPath(alias, value);
  };

  const hasPath = (name) => {
    const keys = name.split('.');
    if (isGuarded(keys)) return false;
    let obj = argv;
    for (const key of keys) {
      if (obj === null || typeof obj !== 'object' || !hasOwn(obj, key)) return false;
      obj = obj[key];
    }
    return true;
  };

  // Sets a parsed option, calling `unknown` first when the option is not defined.
  const setArg = (name, value, arg) => {
    if (unknown && !argDefined(name, arg) && unknown(arg) === false) return;
    const converted =
      !strings.has(name) && isNumeric(value) ? Number(value) : value;
    setGroup(name, converted);
  };

  // Booleans start out false unless a default is given under their own name.
  // Defaults given only under an alias of a boolean are not used.
  for (const name of bools) {
    if (hasOwn(defaults, name)) setGroup(name, defaults[name]);
  }
  for (const name of bools) {
    if (!hasPath(name)) setGroup(name, false);
  }

  // The first "--" is dropped. Words after it are left unparsed.
  const dashIndex = list.indexOf('--');
  const words = dashIndex === -1 ? list : list.slice(0, dashIndex);
  const afterDashes = dashIndex === -1 ? [] : list.slice(dashIndex + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const eq = arg.indexOf('=', 3);

    if (arg.startsWith('--') && eq !== -1) {
      // --name=value
      const name = arg.slice(2, eq);
      let value = arg.slice(eq + 1);
      if (bools.has(name)) value = value !== 'false';
      setArg(name, value, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      // --no-name
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--') && arg.length > 2) {
      // --name, possibly followed by a value
      const name = arg.slice(2);
      const next = words[i + 1];
      if (next !== undefined && !VALUE_BLOCKER_RE.test(next) && !allBools && !isBoolName(name)) {
        setArg(name, next, arg);
        i++;
      } else if (next === 'true' || next === 'false') {
        setArg(name, next === 'true', arg);
        i++;
      } else {
        setArg(name, strings.has(name) ? '' : true, arg);
      }
    } else if (arg.length > 1 && arg.startsWith('-')) {
      // -abc, -n5, -n=5, -a/path, and similar single-dash groups
      const chars = [...arg.slice(1)];
      let consumed = false;

      for (let j = 0; j < chars.length - 1; j++) {
        const ch = chars[j];
        const rest = chars.slice(j + 1).join('');
        const nextCh = chars[j + 1];
        const nextEndsGroup = j + 1 === chars.length - 1;

        if (LETTER_RE.test(ch) && rest[0] === '=') {
          setArg(ch, rest.slice(1), arg);
          consumed = true;
          break;
        }
        if (LETTER_RE.test(ch) && DIGIT_TAIL_RE.test(rest)) {
          setArg(ch, rest, arg);
          consumed = true;
          break;
        }
        if (!WORD_CHAR_RE.test(nextCh) && !(nextEndsGroup && nextCh !== '-')) {
          setArg(ch, rest, arg);
          consumed = true;
          break;
        }
        setArg(ch, strings.has(ch) ? '' : true, arg);
      }

      if (!consumed) {
        // The last character of the group may take the next word.
        const key = chars[chars.length - 1];
        const next = words[i + 1];
        if (next !== undefined && next !== '' && !VALUE_BLOCKER_RE.test(next) && !isBoolName(key)) {
          setArg(key, next, arg);
          i++;
        } else if (next === 'true' || next === 'false') {
          setArg(key, next === 'true', arg);
          i++;
        } else {
          setArg(key, strings.has(key) ? '' : true, arg);
        }
      }
    } else {
      // Ordinary word
      if (!unknown || unknown(arg) !== false) {
        positional.push(strings.has('_') || !isNumeric(arg) ? arg : Number(arg));
      }
      if (stopEarly) {
        for (const word of words.slice(i + 1)) positional.push(word);
        break;
      }
    }
  }

  // Defaults apply to options that were not given, under all of their names.
  for (const name of Object.keys(defaults)) {
    if (!hasPath(name)) setGroup(name, defaults[name]);
  }

  if (cfg['--']) {
    argv['--'] = afterDashes;
  } else {
    for (const word of afterDashes) positional.push(word);
  }

  return argv;
}
```