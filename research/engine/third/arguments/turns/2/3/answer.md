```javascript
// parse.js: turns the words typed after a command into an options object.
//
// Choices where the spec left room:
//  - Aliases form one group (transitive closure); every name in a group
//    always holds the same value.
//  - A name listed in both `string` and `boolean` is treated as a string.
//  - Numeric-looking values are converted with Number(), so very large
//    integers can lose precision.

const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^[A-Za-z]$/;
const WORD_CHAR = /^[A-Za-z0-9_]$/;
const ENDS_IN_DIGIT = /\d\.?$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const listOf = (x) => (x == null || typeof x === 'boolean' ? [] : [].concat(x).map(String));
const toValue = (text) => (DECIMAL.test(text) || HEX.test(text) ? Number(text) : text);

function hasPath(obj, path) {
  let node = obj;
  for (const key of path) {
    if (node === null || typeof node !== 'object' || !hasOwn(node, key)) return false;
    node = node[key];
  }
  return true;
}

// Stores a value at a (possibly nested) path, collecting repeated values
// into an array unless `replace` is set or the current value is a boolean.
function store(obj, path, value, replace) {
  if (path.some((key) => FORBIDDEN.has(key))) return;
  let node = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (!hasOwn(node, key) || node[key] === null || typeof node[key] !== 'object') {
      node[key] = {};
    }
    node = node[key];
  }
  const last = path[path.length - 1];
  const current = hasOwn(node, last) ? node[last] : undefined;
  if (current === undefined || replace || typeof current === 'boolean') {
    node[last] = value;
  } else if (Array.isArray(current)) {
    current.push(value);
  } else {
    node[last] = [current, value];
  }
}

export default function parse(args, opts) {
  const argv = (args ?? []).map(String);
  const options = opts ?? {};
  const strings = new Set(listOf(options.string));
  const booleans = new Set(listOf(options.boolean));
  const booleanAll = options.boolean === true;
  const defaults = options.default ?? {};
  const stopEarly = options.stopEarly === true;
  const dashDash = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const plainText = strings.has('_');

  // Alias graph, linked in both directions.
  const edges = new Map();
  const neighbours = (name) => {
    if (!edges.has(name)) edges.set(name, new Set());
    return edges.get(name);
  };
  for (const [name, targets] of Object.entries(options.alias ?? {})) {
    for (const target of listOf(targets)) {
      neighbours(name).add(target);
      neighbours(target).add(name);
    }
  }

  // All names connected to `name` through aliases (including itself).
  const groupCache = new Map();
  function groupOf(name) {
    if (!edges.has(name)) return [name];
    if (!groupCache.has(name)) {
      const seen = new Set([name]);
      const stack = [name];
      while (stack.length > 0) {
        for (const next of edges.get(stack.pop())) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      const group = [...seen];
      for (const member of group) groupCache.set(member, group);
    }
    return groupCache.get(name);
  }

  const isString = (name) => groupOf(name).some((n) => strings.has(n));
  const isBooleanGroup = (name) => !isString(name) && groupOf(name).some((n) => booleans.has(n));
  const isBooleanListed = (name) => booleans.has(name) && !isString(name);
  const isKnown = (name, token) =>
    edges.has(name) ||
    strings.has(name) ||
    booleans.has(name) ||
    (booleanAll && token.startsWith('--') && !token.includes('='));
  const isDropped = (name, token) =>
    unknown !== null && !isKnown(name, token) && unknown(token) === false;
  const takesNext = (word) => word !== undefined && word !== '--' && !OPTION_LIKE.test(word);
  const convert = (name, text) => (isString(name) ? text : toValue(text));

  const out = {};
  const put = (name, value) => {
    const replace = isBooleanGroup(name);
    for (const member of groupOf(name)) {
      store(out, member.split('.'), value, replace);
    }
  };

  // Handles "--name", "--name=value" and "--no-name". Returns the index of
  // the last word consumed.
  function parseLong(arg, index) {
    const eq = arg.indexOf('=');
    if (eq > 2) {
      const name = arg.slice(2, eq);
      const text = arg.slice(eq + 1);
      if (!isDropped(name, arg)) {
        put(name, isBooleanListed(name) ? text !== 'false' : convert(name, text));
      }
      return index;
    }

    if (arg.startsWith('--no-') && arg.length > 5) {
      const name = arg.slice(5);
      if (!isDropped(name, arg)) put(name, false);
      return index;
    }

    const name = arg.slice(2);
    const next = argv[index + 1];
    const asBoolean = (!isString(name) && booleanAll) || isBooleanGroup(name);
    let value;
    let used = false;
    if (asBoolean) {
      used = next === 'true' || next === 'false';
      value = used ? next === 'true' : true;
    } else if (takesNext(next)) {
      used = true;
      value = convert(name, next);
    } else {
      value = isString(name) ? '' : true;
    }
    if (!isDropped(name, arg)) put(name, value);
    return used ? index + 1 : index;
  }

  // Handles a single-dash group such as "-abc", "-n5", "-a/b" or "-5".
  // Returns the index of the last word consumed.
  function parseShort(arg, index) {
    const group = arg.slice(1);
    for (let j = 0; j < group.length; j++) {
      const c = group[j];
      const tail = group.slice(j + 1);

      if (j === group.length - 1) {
        // The last character may take the next word, but never an empty one.
        // Only explicit booleans are affected here, not boolean: true.
        const next = argv[index + 1];
        let finalValue;
        let used = false;
        if (isBooleanGroup(c)) {
          used = next === 'true' || next === 'false';
          finalValue = used ? next === 'true' : true;
        } else if (next !== '' && takesNext(next)) {
          used = true;
          finalValue = convert(c, next);
        } else {
          finalValue = isString(c) ? '' : true;
        }
        if (!isDropped(c, arg)) put(c, finalValue);
        return used ? index + 1 : index;
      }

      // Characters before the last never take a word. Some take the rest of
      // the group as their value and end it.
      let taken;
      if (LETTER.test(c) && tail[0] === '=') {
        taken = convert(c, tail.slice(1));
      } else if (LETTER.test(c) && ENDS_IN_DIGIT.test(tail)) {
        taken = convert(c, tail);
      } else if (tail === '-') {
        taken = convert(c, tail);
      } else if (tail.length > 1 && !WORD_CHAR.test(tail[0])) {
        taken = convert(c, tail);
      }

      if (taken !== undefined) {
        if (!isDropped(c, arg)) put(c, taken);
        return index;
      }
      if (!isDropped(c, arg)) put(c, isString(c) ? '' : true);
    }
    return index;
  }

  const positional = [];
  let afterDashDash = [];
  let stopped = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--') {
      afterDashDash = argv.slice(i + 1);
      break;
    }
    if (stopped) {
      positional.push(arg);
      continue;
    }
    if (arg.startsWith('--') && arg.length > 2) {
      i = parseLong(arg, i);
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      i = parseShort(arg, i);
      continue;
    }

    // Plain word. A rejected word still triggers stopEarly.
    if (!(unknown !== null && unknown(arg) === false)) {
      positional.push(plainText ? arg : toValue(arg));
    }
    if (stopEarly) stopped = true;
  }

  // Booleans default to false unless a default is set under their listed name.
  for (const name of booleans) {
    if (isString(name)) continue;
    if (hasOwn(defaults, name) && defaults[name] !== undefined) continue;
    if (!hasPath(out, name.split('.'))) {
      for (const member of groupOf(name)) {
        store(out, member.split('.'), false, false);
      }
    }
  }

  // Defaults fill in options that were not given, under all their names.
  // A default under an unlisted alias of a boolean is ignored.
  for (const [name, value] of Object.entries(defaults)) {
    if (value === undefined) continue;
    if (!booleans.has(name) && groupOf(name).some((n) => booleans.has(n))) continue;
    if (hasPath(out, name.split('.'))) continue;
    for (const member of groupOf(name)) {
      store(out, member.split('.'), value, false);
    }
  }

  if (dashDash) {
    out['--'] = afterDashDash;
    out._ = positional;
  } else {
    out._ = positional.concat(afterDashDash);
  }
  return out;
}
```