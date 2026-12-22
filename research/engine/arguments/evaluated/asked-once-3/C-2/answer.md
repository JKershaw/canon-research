```javascript
// parse.js: turns command-line words into an object (ES module, no dependencies).
//
// Choices where the definition left room:
// - Punctuation means ASCII punctuation and symbols, so `=` counts as punctuation.
// - `_` and `--` are reserved top-level result keys. Options using them are ignored.
// - Option names with `__proto__` or `constructor` as a dot-separated part are ignored.
//   They still consume their value and still reach `unknown`.
// - `--no-x=y` is read as the option `no-x` with value `y`. The `--no-` form applies only without `=`.
// - Under `boolean: true`, `--no-x` is treated as a boolean option, so `unknown` is not called for it.
// - A declared string option is never boolean, so `string` wins over `boolean` for value parsing.
// - An option never takes `--` as its value.

const NUMBER_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0x[0-9a-fA-F]+)$/;
const OPTION_LIKE_RE = /^--?[^-]/;   // a word that starts an option (not a lone "-")
const LETTER_RE = /^[A-Za-z]$/;
const ENDS_IN_DIGIT_RE = /\d$/;
const PUNCT_RE = /^[!-\/:-@[-`{-~]$/;  // ASCII punctuation and symbols
const FORBIDDEN_PARTS = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** A name, an array of names, or anything else (treated as no names). */
function toNames(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

/** Numbers for words that look entirely like a number, unless the option is a string. */
function convert(text, asString) {
  if (asString) return text;
  return NUMBER_RE.test(text) ? Number(text) : text;
}

/** Path parts for a possibly dotted name, or null when the name must be ignored. */
function pathOf(name) {
  const parts = name.split('.');
  if (parts[0] === '_' || parts[0] === '--') return null;
  if (parts.some((p) => FORBIDDEN_PARTS.has(p))) return null;
  return parts;
}

function setPath(target, parts, value) {
  let obj = target;
  for (let k = 0; k < parts.length - 1; k++) {
    const key = parts[k];
    const cur = hasOwn(obj, key) ? obj[key] : undefined;
    if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) obj[key] = {};
    obj = obj[key];
  }
  obj[parts[parts.length - 1]] = value;
}

export default function parse(args = [], opts = {}) {
  const o = opts || {};
  const stringNames = toNames(o.string);
  const boolAll = o.boolean === true;
  const boolNames = boolAll ? [] : toNames(o.boolean);
  const declaredBool = new Set(boolNames);
  const defaults = o.default || {};
  const stopEarly = o.stopEarly === true;
  const dashDashOpt = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const stringAll = stringNames.includes('_');

  // Alias groups, built with union-find so that chains of aliases join up.
  const parent = new Map();
  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    let root = name;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = name;
    while (cur !== root) {
      const up = parent.get(cur);
      parent.set(cur, root);
      cur = up;
    }
    return root;
  };
  const aliasNames = new Set();
  for (const [key, value] of Object.entries(o.alias || {})) {
    aliasNames.add(key);
    for (const name of toNames(value)) {
      aliasNames.add(name);
      const a = find(key);
      const b = find(name);
      if (a !== b) parent.set(a, b);
    }
  }

  // One record per alias group. Flags are group-level, so aliases always agree.
  const groups = new Map();
  const groupOf = (name) => {
    const root = find(name);
    let group = groups.get(root);
    if (!group) {
      group = { names: new Set(), isStr: false, isBool: false, given: false, value: undefined };
      groups.set(root, group);
    }
    group.names.add(name);
    return group;
  };
  for (const name of stringNames) if (name !== '_') groupOf(name).isStr = true;
  for (const name of boolNames) groupOf(name).isBool = true;
  for (const name of [...aliasNames, ...Object.keys(defaults)]) groupOf(name);

  // Names that count as declared for `unknown`. Defaults do not count.
  const known = new Set([...stringNames, ...boolNames, ...aliasNames]);

  const result = { _: [] };
  const positional = result._;
  const dashDash = dashDashOpt ? (result['--'] = []) : null;

  const shouldKeep = (name, word, skipUnknown = false) => {
    if (!unknown || skipUnknown || known.has(name)) return true;
    return unknown(word) !== false;
  };

  // A repeated option collects values in order. A declared boolean, or an
  // earlier true/false, is replaced by the newer value instead.
  const store = (name, value) => {
    if (!pathOf(name)) return;
    const group = groupOf(name);
    if (!group.given || group.isBool || typeof group.value === 'boolean') {
      group.value = value;
    } else if (Array.isArray(group.value)) {
      group.value.push(value);
    } else {
      group.value = [group.value, value];
    }
    group.given = true;
  };

  const emit = (name, word, value, skipUnknown = false) => {
    if (shouldKeep(name, word, skipUnknown)) store(name, value);
  };

  let ended = false;   // a `--` has been seen
  let stopped = false; // stopEarly has been triggered

  for (let i = 0; i < args.length; i++) {
    const word = String(args[i]);
    const hasNext = i + 1 < args.length;
    const nextWord = hasNext ? String(args[i + 1]) : undefined;

    if (ended) {
      (dashDash ?? positional).push(word);
      continue;
    }
    if (word === '--') {
      ended = true;
      continue;
    }
    if (stopped) {
      positional.push(word);
      continue;
    }

    // Long options: --name=value, --name value, --no-name
    if (word.startsWith('--') && word.length > 2 && word[2] !== '=') {
      const eq = word.indexOf('=');
      if (eq !== -1) {
        const name = word.slice(2, eq);
        const raw = word.slice(eq + 1);
        const group = groupOf(name);
        const value = !group.isStr && declaredBool.has(name)
          ? raw !== 'false'
          : convert(raw, group.isStr);
        emit(name, word, value);
        continue;
      }

      if (word.startsWith('--no-') && word.length > 5) {
        emit(word.slice(5), word, false, boolAll);
        continue;
      }

      const name = word.slice(2);
      const group = groupOf(name);
      const boolish = !group.isStr && (group.isBool || boolAll);
      let value;
      if (boolish) {
        if (nextWord === 'true' || nextWord === 'false') {
          value = nextWord === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (hasNext && nextWord !== '--' && !OPTION_LIKE_RE.test(nextWord)) {
        value = convert(nextWord, group.isStr);
        i++;
      } else {
        value = group.isStr ? '' : true;
      }
      emit(name, word, value, boolAll && boolish);
      continue;
    }

    // Short options: -n, -n5, -ab, -a/x, -a=b, -b=false
    if (word.length > 1 && word[0] === '-' && word[1] !== '-') {
      const body = word.slice(1);
      let done = false;

      for (let j = 0; j < body.length - 1 && !done; j++) {
        const ch = body[j];
        const rest = body.slice(j + 1);
        const group = groupOf(ch);

        if (LETTER_RE.test(ch) && ENDS_IN_DIGIT_RE.test(rest)) {
          emit(ch, word, convert(rest, group.isStr));
          done = true;
        } else if (LETTER_RE.test(ch) && rest[0] === '=') {
          emit(ch, word, convert(rest.slice(1), group.isStr));
          done = true;
        } else if (PUNCT_RE.test(rest[0]) && (rest.length > 1 || rest === '-' || rest === '=')) {
          emit(ch, word, convert(rest, group.isStr));
          done = true;
        } else {
          emit(ch, word, group.isStr ? '' : true);
        }
      }

      if (!done) {
        const ch = body[body.length - 1];
        const group = groupOf(ch);
        const boolish = !group.isStr && group.isBool;
        let value;
        if (boolish) {
          if (nextWord === 'true' || nextWord === 'false') {
            value = nextWord === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (hasNext && nextWord !== '' && nextWord !== '--' && !OPTION_LIKE_RE.test(nextWord)) {
          value = convert(nextWord, group.isStr);
          i++;
        } else {
          value = group.isStr ? '' : true;
        }
        emit(ch, word, value);
      }
      continue;
    }

    // Ordinary word (including a lone "-")
    if (!unknown || unknown(word) !== false) {
      positional.push(convert(word, stringAll));
    }
    if (stopEarly) stopped = true;
  }

  // Fill in defaults and declared-boolean false values, then write every
  // alias of each group, nesting dotted names.
  for (const group of groups.values()) {
    let value;
    if (group.given) {
      value = group.value;
    } else {
      const defName = [...group.names].find(
        (n) => hasOwn(defaults, n) && (!group.isBool || declaredBool.has(n)) && pathOf(n),
      );
      if (defName !== undefined) value = defaults[defName];
      else if (group.isBool) value = false;
      else continue;
    }
    for (const name of group.names) {
      const parts = pathOf(name);
      if (parts) setPath(result, parts, value);
    }
  }

  return result;
}
```