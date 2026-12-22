```javascript
// Command-line argument parser. Turns the words after a command into an object.

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor']);
const DECIMAL_PATTERN = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_PATTERN = /^0x[0-9a-fA-F]+$/;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isNumeric = (text) => DECIMAL_PATTERN.test(text) || HEX_PATTERN.test(text);
// A word that starts with one or two dashes followed by something other than a dash.
const isOptionLike = (word) => /^--?[^-]/.test(word);

// Accepts a string, an array of strings, or nothing. Booleans (such as
// `boolean: true`) carry no names.
function toNames(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return []
    .concat(value)
    .filter((name) => name !== undefined && name !== null && name !== '')
    .map(String);
}

function hasPath(root, path) {
  let node = root;
  for (const key of path) {
    if (!isPlainObject(node) || !hasOwn(node, key)) return false;
    node = node[key];
  }
  return true;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const words = Array.from(args ?? [], String);
  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = options.default ?? {};
  const allBools = options.boolean === true;

  // Alias graph: each name is linked to the names it is aliased with, in both directions.
  const links = new Map();
  const link = (a, b) => {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      if (!links.has(from)) links.set(from, new Set());
      links.get(from).add(to);
    }
  };
  for (const [name, targets] of Object.entries(options.alias ?? {})) {
    for (const target of toNames(targets)) link(name, target);
  }

  // Every name in an alias group, the name itself included.
  const groupCache = new Map();
  const groupOf = (name) => {
    if (!groupCache.has(name)) {
      const group = new Set([name]);
      const pending = [name];
      while (pending.length > 0) {
        for (const next of links.get(pending.pop()) ?? []) {
          if (!group.has(next)) {
            group.add(next);
            pending.push(next);
          }
        }
      }
      const members = [...group];
      for (const member of members) groupCache.set(member, members);
    }
    return groupCache.get(name);
  };

  const expand = (names) => new Set(names.flatMap((name) => groupOf(name)));

  const directBools = allBools ? [] : toNames(options.boolean);
  const directBoolSet = new Set(directBools);
  const boolNames = expand(directBools);
  const stringNames = expand(toNames(options.string));

  // Double-dash options that take the next word only when it is exactly "true" or "false".
  const takesBoolWord = (name) => boolNames.has(name) || (allBools && !stringNames.has(name));

  const isKnown = (name, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) ||
    stringNames.has(name) ||
    boolNames.has(name) ||
    links.has(name);

  const result = { _: [] };

  // Stores a value at a possibly nested (dot-separated) name.
  const put = (fullName, value) => {
    const path = fullName.split('.');
    if (path[0] === '_' || path.some((segment) => FORBIDDEN_SEGMENTS.has(segment))) return;

    let node = result;
    for (const key of path.slice(0, -1)) {
      if (!isPlainObject(node[key])) node[key] = {};
      node = node[key];
    }

    const last = path[path.length - 1];
    if (!hasOwn(node, last) || boolNames.has(fullName) || typeof node[last] === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(node[last])) {
      node[last].push(value);
    } else {
      node[last] = [node[last], value];
    }
  };

  // Sets an option under every name in its alias group, after the unknown check.
  const setOption = (name, value, arg) => {
    if (unknownFn && !isKnown(name, arg) && unknownFn(arg) === false) return;
    const stored =
      typeof value === 'string' && !stringNames.has(name) && isNumeric(value)
        ? Number(value)
        : value;
    for (const member of groupOf(name)) put(member, stored);
  };

  // Boolean options start out false unless they have their own default.
  for (const name of directBools) {
    const value = hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    for (const member of groupOf(name)) put(member, value);
  }

  // Everything after the first "--" is left unparsed.
  const dashAt = words.indexOf('--');
  const head = dashAt === -1 ? words : words.slice(0, dashAt);
  const trailing = dashAt === -1 ? [] : words.slice(dashAt + 1);

  for (let i = 0; i < head.length; i++) {
    const arg = head[i];
    const next = head[i + 1];
    const eq = arg.indexOf('=');

    if (arg.startsWith('--') && eq > 2) {
      // --name=value
      const name = arg.slice(2, eq);
      const raw = arg.slice(eq + 1);
      setOption(name, directBoolSet.has(name) ? raw !== 'false' : raw, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      // --no-name
      setOption(arg.slice(5), false, arg);
    } else if (arg.startsWith('--') && arg.length > 2) {
      // --name, possibly followed by a value
      const name = arg.slice(2);
      if (next !== undefined && !isOptionLike(next) && !takesBoolWord(name)) {
        setOption(name, next, arg);
        i += 1;
      } else if (takesBoolWord(name) && (next === 'true' || next === 'false')) {
        setOption(name, next === 'true', arg);
        i += 1;
      } else {
        setOption(name, stringNames.has(name) ? '' : true, arg);
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      // -abc: a group of single-character options
      const letters = arg.slice(1);
      const lastIndex = letters.length - 1;
      let finished = false;

      for (let j = 0; j < lastIndex; j++) {
        const ch = letters[j];
        const tail = letters.slice(j + 1);
        const following = letters[j + 1];
        const isLetter = /[A-Za-z]/.test(ch);

        const takesRest =
          (isLetter && tail[0] === '=') ||
          (isLetter && /\d\.?$/.test(tail)) ||
          (!/\w/.test(following) && (j + 1 < lastIndex || following === '-'));

        if (takesRest) {
          const value = isLetter && tail[0] === '=' ? tail.slice(1) : tail;
          setOption(ch, value, arg);
          finished = true;
          break;
        }

        setOption(ch, stringNames.has(ch) ? '' : true, arg);
      }

      if (!finished) {
        // Only the last option in the group may take the next word.
        const last = letters[lastIndex];
        if (next !== undefined && next !== '' && !isOptionLike(next) && !boolNames.has(last)) {
          setOption(last, next, arg);
          i += 1;
        } else if ((next === 'true' || next === 'false') && boolNames.has(last)) {
          setOption(last, next === 'true', arg);
          i += 1;
        } else {
          setOption(last, stringNames.has(last) ? '' : true, arg);
        }
      }
    } else {
      // Ordinary word (including a lone "-").
      if (!unknownFn || unknownFn(arg) !== false) {
        result._.push(stringNames.has('_') || !isNumeric(arg) ? arg : Number(arg));
      }
      if (options.stopEarly) {
        result._.push(...head.slice(i + 1));
        break;
      }
    }
  }

  // Defaults fill in only what was not given, under every alias.
  for (const name of Object.keys(defaults)) {
    if (!hasPath(result, name.split('.'))) {
      for (const member of groupOf(name)) put(member, defaults[name]);
    }
  }

  if (options['--']) {
    result['--'] = trailing.slice();
  } else {
    result._.push(...trailing);
  }

  return result;
}
```