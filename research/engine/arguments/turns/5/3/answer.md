```javascript
// parse.js - command-line argument parser (ES module, Node.js built-ins only)

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// Names that must never be written onto objects.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

// Decimals, signed values, lowercase exponents, leading zeros, and unsigned 0x/0X hex.
function isNumber(x) {
  if (typeof x === 'number') return true;
  if (typeof x !== 'string') return false;
  if (/^0[xX][0-9a-fA-F]+$/.test(x)) return true;
  return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/.test(x);
}

// Inside a single-dash group, punctuation is anything other than a-z, 0-9 and underscore.
const isPunct = (ch) => !/[a-z0-9_]/.test(ch);

// The rest of a single-dash group ends in a number (e.g. "b5", "5.", "1e5").
const endsInNumber = (s) => /-?\d+(?:\.\d*)?(?:e-?\d+)?$/.test(s);

// A word that cannot be taken as the value of the option before it.
const isOptionLike = (s) => /^(?:-|--)[^-]/.test(s);

const toList = (v) => [].concat(v ?? []).filter(Boolean);

export default function parse(args, opts) {
  args = Array.isArray(args) ? args.map(String) : [];
  const o = opts ?? {};

  const unknownFn = typeof o.unknown === 'function' ? o.unknown : null;
  const allBools = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const defaults = o.default ?? {};

  const bools = Object.create(null);
  const strings = Object.create(null);
  const aliases = Object.create(null);

  if (!allBools) {
    for (const k of toList(o.boolean)) bools[k] = true;
  }

  // Build alias groups. Aliases do not chain: each entry is written independently.
  for (const key of Object.keys(o.alias ?? {})) {
    const targets = toList(o.alias[key]);
    aliases[key] = targets;
    for (const x of targets) {
      aliases[x] = [key].concat(targets.filter((y) => y !== x));
    }
  }

  for (const k of toList(o.string)) {
    strings[k] = true;
    for (const a of aliases[k] ?? []) strings[a] = true;
  }

  const aliasIsBoolean = (key) => (aliases[key] ?? []).some((x) => bools[x]);
  const isBoolName = (name) => !!bools[name] || aliasIsBoolean(name);
  const argDefined = (key, arg) =>
    (allBools && /^--[^=]+$/.test(arg)) || !!(strings[key] || bools[key] || aliases[key]);

  const argv = { _: [] };

  function setKey(root, path, value, name) {
    if (path.some((seg) => UNSAFE_KEYS.has(seg))) return;

    let node = root;
    for (let i = 0; i < path.length - 1; i++) {
      const seg = path[i];
      if (!hasOwn(node, seg) || node[seg] === undefined) node[seg] = {};
      const next = node[seg];
      if (next === null || typeof next !== 'object' || Array.isArray(next)) {
        throw new TypeError(
          `Option "${name}" conflicts with an existing value at "${path.slice(0, i + 1).join('.')}"`
        );
      }
      node = next;
    }

    const last = path[path.length - 1];
    const cur = hasOwn(node, last) ? node[last] : undefined;
    if (cur === undefined || isBoolName(name) || typeof cur === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      node[last] = [cur, value];
    }
  }

  function hasKey(root, path) {
    let node = root;
    for (let i = 0; i < path.length - 1; i++) {
      if (!hasOwn(node, path[i])) return false;
      node = node[path[i]];
      if (node === null || typeof node !== 'object') return false;
    }
    return hasOwn(node, path[path.length - 1]);
  }

  function setArg(key, val, arg) {
    if (arg !== undefined && unknownFn && !argDefined(key, arg) && unknownFn(arg) === false) {
      return;
    }
    const value = !strings[key] && isNumber(val) ? Number(val) : val;
    setKey(argv, key.split('.'), value, key);
    for (const x of aliases[key] ?? []) {
      setKey(argv, x.split('.'), value, x);
    }
  }

  // Words after the first "--" are kept as text and never passed to unknown.
  const dashIdx = args.indexOf('--');
  let notFlags = [];
  if (dashIdx !== -1) {
    notFlags = args.slice(dashIdx + 1);
    args = args.slice(0, dashIdx);
  }

  // Boolean options start with their default, or false.
  for (const key of Object.keys(bools)) {
    const d = hasOwn(defaults, key) ? defaults[key] : undefined;
    setArg(key, d === undefined ? false : d);
  }

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const eq = /^--([^=]+)=([\s\S]*)$/.exec(arg);

    if (eq) {
      // --name=value
      const key = eq[1];
      const value = bools[key] ? eq[2] !== 'false' : eq[2];
      setArg(key, value, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      // --no-name
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--') && arg.length > 2) {
      // --name [value]
      const key = arg.slice(2);
      const next = args[i + 1];
      if (
        next !== undefined &&
        !isOptionLike(next) &&
        !bools[key] &&
        !allBools &&
        !aliasIsBoolean(key)
      ) {
        setArg(key, next, arg);
        i++;
      } else if (next === 'true' || next === 'false') {
        setArg(key, next === 'true', arg);
        i++;
      } else {
        setArg(key, strings[key] ? '' : true, arg);
      }
    } else if (arg.length >= 2 && arg[0] === '-') {
      // -abc, -n5, -k=v, -p/ ...
      const body = arg.slice(1);
      for (let j = 0; j < body.length; j++) {
        const c = body[j];

        if (j === body.length - 1) {
          // Last letter of the group may take the next word as its value.
          const next = args[i + 1];
          if (next && !isOptionLike(next) && !bools[c] && !aliasIsBoolean(c)) {
            setArg(c, next, arg);
            i++;
          } else if (next === 'true' || next === 'false') {
            setArg(c, next === 'true', arg);
            i++;
          } else {
            setArg(c, strings[c] ? '' : true, arg);
          }
          break;
        }

        const rest = body.slice(j + 1);
        const isLetter = /[A-Za-z]/.test(c);

        if (isLetter || /[0-9]/.test(c)) {
          if (rest === '-') {
            setArg(c, '-', arg);
            break;
          }
          if (rest === '=') {
            setArg(c, '', arg);
            break;
          }
          // A single trailing punctuation character is an option of its own.
          const singlePunct = rest.length === 1 && isPunct(rest);
          if (!singlePunct && (isPunct(rest[0]) || (isLetter && endsInNumber(rest)))) {
            setArg(c, isLetter && rest[0] === '=' ? rest.slice(1) : rest, arg);
            break;
          }
        }

        // Plain flag inside the group.
        setArg(c, strings[c] ? '' : true, arg);
      }
    } else {
      // Loose word.
      if (!unknownFn || unknownFn(arg) !== false) {
        argv._.push(strings._ || !isNumber(arg) ? arg : Number(arg));
      }
      if (stopEarly) {
        argv._.push(...args.slice(i + 1));
        break;
      }
    }
  }

  // Defaults fill in anything not typed, under all of the option's names.
  for (const key of Object.keys(defaults)) {
    const path = key.split('.');
    if (!hasKey(argv, path)) {
      setKey(argv, path, defaults[key], key);
      for (const x of aliases[key] ?? []) {
        setKey(argv, x.split('.'), defaults[key], x);
      }
    }
  }

  if (o['--']) {
    argv['--'] = notFlags.slice();
  } else {
    argv._.push(...notFlags);
  }

  return argv;
}
```