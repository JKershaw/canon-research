```javascript
// parse.js: command-line argument parser (ES module, no dependencies)

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor']);
const DECIMAL_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const LETTER_RE = /^\p{L}$/u;
const WORD_CHAR_RE = /^[\p{L}\p{N}_]$/u;
const DIGIT_RE = /^[0-9]$/;
const ENDS_IN_DIGIT_RE = /[0-9]$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const namesOf = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.map(String) : []);
const isOptionWord = (w) => w.length > 1 && w[0] === '-';
// A word that starts with a dash and has more after it is an option and never a value,
// except words starting with three or more dashes.
const takesValueWord = (w) => !isOptionWord(w) || w.startsWith('---');
const isLetter = (c) => LETTER_RE.test(c);
const isDigit = (c) => DIGIT_RE.test(c);
const isPunct = (c) => !WORD_CHAR_RE.test(c);
const hasForbiddenKey = (path) => path.some((key) => FORBIDDEN_KEYS.has(key));
const looksNumeric = (s) => DECIMAL_RE.test(s) || HEX_RE.test(s);
const coerce = (s) => (looksNumeric(s) ? Number(s) : s);

// True when a value (or an object) already occupies this path.
function isSetAt(root, path) {
  let node = root;
  for (let k = 0; k < path.length - 1; k++) {
    if (!hasOwn(node, path[k])) return false;
    node = node[path[k]];
    if (!isPlainObject(node)) return true; // a plain value blocks nesting
  }
  return hasOwn(node, path[path.length - 1]);
}

// Store a value at a (possibly dotted) path. Repeats collect into arrays,
// except that booleans, or existing true/false values, are replaced.
function setAt(root, path, value, replace) {
  if (hasForbiddenKey(path)) return;
  let node = root;
  for (let k = 0; k < path.length - 1; k++) {
    const key = path[k];
    if (!hasOwn(node, key)) {
      node[key] = {};
    } else if (!isPlainObject(node[key])) {
      throw new Error(
        `Cannot nest "${path.join('.')}": "${path.slice(0, k + 1).join('.')}" already holds a plain value`
      );
    }
    node = node[key];
  }
  const leaf = path[path.length - 1];
  if (!hasOwn(node, leaf) || replace || node[leaf] === true || node[leaf] === false) {
    node[leaf] = value;
  } else if (Array.isArray(node[leaf])) {
    node[leaf].push(value);
  } else {
    node[leaf] = [node[leaf], value];
  }
}

function readAt(root, path) {
  return path.reduce((node, key) => (isPlainObject(node) ? node[key] : undefined), root);
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const words = Array.isArray(args) ? args.map(String) : [];

  const boolAll = options.boolean === true;
  const boolNames = new Set(boolAll ? [] : namesOf(options.boolean));
  const stringNames = new Set(namesOf(options.string));
  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const keepDashes = Boolean(options['--']);
  const looseAsText = stringNames.has('_');

  // Alias links are directed: typing `from` also sets each `to`, and nothing chains.
  const forward = new Map();
  const reverse = new Map();
  const link = (map, from, to) => {
    if (!map.has(from)) map.set(from, new Set());
    map.get(from).add(to);
  };
  if (isPlainObject(options.alias)) {
    for (const [from, targets] of Object.entries(options.alias)) {
      for (const to of namesOf(targets)) {
        link(forward, from, to);
        link(reverse, to, from);
      }
    }
  }

  const aliasesOf = (name) => [...(forward.get(name) ?? [])];
  const neighborsOf = (name) => [...aliasesOf(name), ...(reverse.get(name) ?? [])];
  const isKnown = (name) =>
    stringNames.has(name) || boolNames.has(name) || forward.has(name) || reverse.has(name);
  const isStr = (name) => stringNames.has(name);
  const isBool = (name) => boolNames.has(name);
  const isBoolish = (name) => isBool(name) || neighborsOf(name).some((n) => isBool(n));

  const positional = [];
  const dashed = [];
  const result = { _: positional };

  const lit = (value) => ({ kind: 'lit', value });
  const txt = (value) => ({ kind: 'text', value });
  const implicitFor = (name) => lit(isStr(name) ? '' : true);

  const askUnknown = (arg) => unknownFn === null || unknownFn(arg) !== false;
  const accept = (name, arg, exempt = false) => exempt || isKnown(name) || askUnknown(arg);

  const valueFor = (name, spec) =>
    spec.kind === 'text' ? (isStr(name) ? spec.value : coerce(spec.value)) : spec.value;

  // Assign to a name and the names it directly maps to, each with its own type rules.
  const assign = (name, spec) => {
    for (const target of [name, ...aliasesOf(name)]) {
      setAt(result, target.split('.'), valueFor(target, spec), isBool(target));
    }
  };

  const readLong = (i) => {
    const word = words[i];
    const eq = word.indexOf('=');
    if (eq !== -1) {
      const name = word.slice(2, eq);
      const raw = word.slice(eq + 1);
      if (accept(name, word)) assign(name, isBool(name) ? lit(raw !== 'false') : txt(raw));
      return i;
    }
    if (word.startsWith('--no-') && word.length > 5) {
      const name = word.slice(5);
      if (accept(name, word, boolAll)) assign(name, lit(false));
      return i;
    }
    const name = word.slice(2);
    const hasNext = i + 1 < words.length;
    const next = hasNext ? words[i + 1] : undefined;
    let spec = implicitFor(name);
    let consumed = false;
    if (boolAll || isBoolish(name)) {
      if (hasNext && (next === 'true' || next === 'false')) {
        spec = lit(next === 'true');
        consumed = true;
      }
    } else if (hasNext && takesValueWord(next)) {
      spec = txt(next);
      consumed = true;
    }
    if (accept(name, word, boolAll)) assign(name, spec);
    return consumed ? i + 1 : i;
  };

  const readShort = (i) => {
    const word = words[i];
    const chars = Array.from(word.slice(1));
    const hasNext = i + 1 < words.length;
    const next = hasNext ? words[i + 1] : undefined;
    const items = [];
    let consumed = false;

    for (let j = 0; j < chars.length; j++) {
      const ch = chars[j];
      const after = chars.slice(j + 1);

      if (after.length === 0) {
        // Only the last letter of a group may take the next word.
        if (isBoolish(ch)) {
          if (hasNext && (next === 'true' || next === 'false')) {
            items.push([ch, lit(next === 'true')]);
            consumed = true;
          } else {
            items.push([ch, implicitFor(ch)]);
          }
        } else if (hasNext && next !== '' && takesValueWord(next)) {
          items.push([ch, txt(next)]);
          consumed = true;
        } else {
          items.push([ch, implicitFor(ch)]);
        }
        break;
      }

      if (after.length === 1 && isPunct(after[0])) {
        // A single trailing punctuation character is an option of its own,
        // except a final "-" or "=" becomes the value of the letter before it.
        if (isLetter(ch) && (after[0] === '-' || after[0] === '=')) {
          items.push([ch, txt(after[0] === '-' ? '-' : '')]);
          break;
        }
        items.push([ch, implicitFor(ch)]);
        continue;
      }

      const rest = after.join('');
      if (isPunct(after[0])) {
        // Letters and digits take punctuation-led rest as their value (leading "=" dropped).
        if (isLetter(ch) || isDigit(ch)) {
          items.push([ch, txt(rest.startsWith('=') ? rest.slice(1) : rest)]);
          break;
        }
      } else if (isLetter(ch) && ENDS_IN_DIGIT_RE.test(rest)) {
        // Only letters take a rest that ends in a digit.
        items.push([ch, txt(rest)]);
        break;
      }
      items.push([ch, implicitFor(ch)]);
    }

    for (const [name, spec] of items) {
      if (accept(name, word)) assign(name, spec);
    }
    return consumed ? i + 1 : i;
  };

  // Main pass over the words.
  let stopped = false;
  let sawDashes = false;
  let i = 0;
  for (; i < words.length; i++) {
    const word = words[i];
    if (word === '--') {
      sawDashes = true;
      i++;
      break;
    }
    if (stopped) {
      positional.push(word);
    } else if (!isOptionWord(word)) {
      if (askUnknown(word)) positional.push(looseAsText ? word : coerce(word));
      if (stopEarly) stopped = true;
    } else {
      i = word.startsWith('--') ? readLong(i) : readShort(i);
    }
  }
  if (sawDashes) {
    for (; i < words.length; i++) {
      if (keepDashes) dashed.push(words[i]);
      else positional.push(words[i]);
    }
  }

  // Defaults: applied only where nothing was typed, mirrored to direct aliases.
  const defaults = isPlainObject(options.default) ? options.default : {};
  for (const [key, value] of Object.entries(defaults)) {
    if (!isBool(key) && isBoolish(key)) continue; // a boolean's alias-only default is ignored
    const path = key.split('.');
    if (hasForbiddenKey(path) || isSetAt(result, path)) continue;
    setAt(result, path, value, true);
    for (const target of aliasesOf(key)) {
      const targetPath = target.split('.');
      if (!hasForbiddenKey(targetPath) && !isSetAt(result, targetPath)) {
        setAt(result, targetPath, value, true);
      }
    }
  }

  // Booleans that were not typed and have no default are false, aliases included.
  for (const name of boolNames) {
    const path = name.split('.');
    if (hasForbiddenKey(path)) continue;
    if (!isSetAt(result, path)) setAt(result, path, false, true);
    const value = readAt(result, path);
    for (const other of neighborsOf(name)) {
      const otherPath = other.split('.');
      if (!hasForbiddenKey(otherPath) && !isSetAt(result, otherPath)) {
        setAt(result, otherPath, value, true);
      }
    }
  }

  if (keepDashes) result['--'] = dashed;
  return result;
}
```