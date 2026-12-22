```javascript
/**
 * Parses command-line words into an object.
 *
 * Choices made where the definition left room:
 *  - `--no-x=value` is read as the equals form, so its name is `no-x`.
 *  - A repeated dotted option is replaced only when its last segment is a
 *    boolean name, as specified.
 *  - Conflicts such as `--a 1 --a.b 2` throw a TypeError.
 *  - In a single-dash group, a final `-` becomes the value of the character
 *    before it, whatever that character is.
 */

const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const ENDS_IN_NUMBER_RE = /\d\.?$/;
const OPTION_LIKE_RE = /^(?:-|--)[^-]/;
const ALL_ON_OFF_RE = /^--[^=]+$/;
const PROTO_NAMES = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isLetter = (ch) => /^[A-Za-z]$/.test(ch);
const isPlain = (ch) => /^[A-Za-z0-9_]$/.test(ch);
const isPunct = (ch) => !isPlain(ch);
const looksNumeric = (text) => NUMBER_RE.test(text) || HEX_RE.test(text);
const looksLikeOption = (text) => OPTION_LIKE_RE.test(text);

function toList(value) {
  if (value === undefined || value === null) return [];
  return [].concat(value).filter((item) => typeof item === 'string');
}

function unique(list) {
  return [...new Set(list)];
}

// Builds alias groups. Later entries overwrite earlier ones, so a name
// listed in several entries belongs to the group of the entry that
// comes last, and aliases do not chain.
function buildAliases(alias) {
  const groups = new Map();
  for (const key of Object.keys(alias)) {
    const names = unique(toList(alias[key]));
    groups.set(key, names);
    for (const name of names) {
      groups.set(name, unique([key, ...names]).filter((other) => other !== name));
    }
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts || {};
  const words = Array.from(args || [], String);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const keepDashDash = Boolean(options['--']);
  const defaults = options.default || {};

  const allBoolean = options.boolean === true;
  const booleanNames = allBoolean ? [] : unique(toList(options.boolean));
  const booleans = new Set(booleanNames);
  const aliases = buildAliases(options.alias || {});
  const aliasesOf = (name) => aliases.get(name) || [];

  const strings = new Set();
  for (const name of unique(toList(options.string))) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const argv = { _: [] };

  const isBooleanOption = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  const isKnown = (name, arg) =>
    strings.has(name) || booleans.has(name) || aliases.has(name) ||
    (allBoolean && ALL_ON_OFF_RE.test(arg));

  // Stores one value under a possibly dotted name.
  function storeKey(name, value) {
    const path = name.split('.');
    if (path.length === 1 && name in Object.prototype) {
      throw new TypeError(`option "${name}" clashes with a built-in property name`);
    }
    let target = argv;
    for (let i = 0; i < path.length - 1; i++) {
      if (PROTO_NAMES.has(path[i])) return;
      let child = hasOwn(target, path[i]) ? target[path[i]] : undefined;
      if (child === undefined) {
        child = {};
        target[path[i]] = child;
      }
      if (child === null || typeof child !== 'object') {
        throw new TypeError(
          `cannot set "${name}": "${path.slice(0, i + 1).join('.')}" already holds a plain value`,
        );
      }
      target = child;
    }
    const leaf = path[path.length - 1];
    if (PROTO_NAMES.has(leaf)) return;
    const current = hasOwn(target, leaf) ? target[leaf] : undefined;
    if (current === undefined || booleans.has(leaf) || typeof current === 'boolean') {
      target[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[leaf] = [current, value];
    }
  }

  // Sets an option and its aliases. `arg` is the text as typed, and is
  // present only for options read from the command line.
  function setArg(name, value, arg) {
    if (arg !== undefined && unknown && !isKnown(name, arg) && unknown(arg) === false) {
      return;
    }
    const stored =
      typeof value === 'string' && !strings.has(name) && looksNumeric(value)
        ? Number(value)
        : value;
    storeKey(name, stored);
    for (const other of aliasesOf(name)) {
      if (other !== name) storeKey(other, stored);
    }
  }

  const hasPath = (name) => {
    let node = argv;
    for (const key of name.split('.')) {
      if (node === null || typeof node !== 'object' || !hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  };

  // Boolean options start out false, or at their default.
  for (const name of booleanNames) {
    setArg(
      name,
      hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false,
    );
  }

  // Words after the first "--" are kept as text and never read as options.
  const cut = words.indexOf('--');
  const loose = cut === -1 ? words : words.slice(0, cut);
  const afterDashDash = cut === -1 ? [] : words.slice(cut + 1);

  for (let i = 0; i < loose.length; i++) {
    const arg = loose[i];

    if (arg.startsWith('--') && arg.length > 2) {
      const body = arg.slice(2);
      const eq = body.indexOf('=', 1);

      if (eq !== -1) {
        const name = body.slice(0, eq);
        const text = body.slice(eq + 1);
        setArg(name, booleans.has(name) ? text !== 'false' : text, arg);
      } else if (body.startsWith('no-') && body.length > 3) {
        setArg(body.slice(3), false, arg);
      } else {
        const next = loose[i + 1];
        const blocked = allBoolean || isBooleanOption(body);
        if (next !== undefined && !looksLikeOption(next) && !blocked) {
          i++;
          setArg(body, next, arg);
        } else if (next === 'true' || next === 'false') {
          i++;
          setArg(body, next === 'true', arg);
        } else {
          setArg(body, strings.has(body) ? '' : true, arg);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      const chars = Array.from(arg.slice(1));
      const lastIndex = chars.length - 1;
      let attached = false;

      for (let j = 0; j < lastIndex && !attached; j++) {
        const ch = chars[j];
        const rest = chars.slice(j + 1);
        const restText = rest.join('');

        if (isPunct(rest[0])) {
          if (rest.length >= 2) {
            const value = isLetter(ch) && rest[0] === '=' ? rest.slice(1).join('') : restText;
            setArg(ch, value, arg);
            attached = true;
          } else if (isLetter(ch) && rest[0] === '=') {
            setArg(ch, '', arg);
            attached = true;
          } else if (rest[0] === '-') {
            setArg(ch, '-', arg);
            attached = true;
          } else {
            setArg(ch, strings.has(ch) ? '' : true, arg);
          }
        } else if (isLetter(ch) && ENDS_IN_NUMBER_RE.test(restText)) {
          setArg(ch, restText, arg);
          attached = true;
        } else {
          setArg(ch, strings.has(ch) ? '' : true, arg);
        }
      }

      if (!attached) {
        const ch = chars[lastIndex];
        const next = loose[i + 1];
        if (next !== undefined && next !== '' && !looksLikeOption(next) && !isBooleanOption(ch)) {
          i++;
          setArg(ch, next, arg);
        } else if (next === 'true' || next === 'false') {
          i++;
          setArg(ch, next === 'true', arg);
        } else {
          setArg(ch, strings.has(ch) ? '' : true, arg);
        }
      }
    } else {
      if (!unknown || unknown(arg) !== false) {
        argv._.push(strings.has('_') || !looksNumeric(arg) ? arg : Number(arg));
      }
      if (stopEarly) {
        for (const word of loose.slice(i + 1)) argv._.push(word);
        break;
      }
    }
  }

  if (keepDashDash) {
    argv['--'] = afterDashDash;
  } else {
    for (const word of afterDashDash) argv._.push(word);
  }

  // Defaults fill in only options that were not typed. A default for a
  // boolean option, or for an alias of one, is ignored here.
  for (const key of Object.keys(defaults)) {
    if (isBooleanOption(key) || hasPath(key)) continue;
    storeKey(key, defaults[key]);
    for (const other of aliasesOf(key)) {
      if (other !== key) storeKey(other, defaults[key]);
    }
  }

  return argv;
}
```