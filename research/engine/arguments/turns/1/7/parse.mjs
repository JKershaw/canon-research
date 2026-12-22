const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i;

function isNumber(x) {
  if (typeof x === 'number') return true;
  if (typeof x !== 'string') return false;
  return HEX.test(x) || DECIMAL.test(x);
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v) => v !== null && typeof v === 'object';
const toList = (v) =>
  v === undefined || v === null || v === false || v === true
    ? []
    : [].concat(v).filter((x) => x !== undefined && x !== null && x !== '').map(String);

export default function parse(args, opts) {
  args = args === undefined || args === null ? [] : Array.from(args);
  opts = opts || {};

  // Null-prototype lookup tables so names like "toString" are not "known".
  const bools = Object.create(null);
  const strings = Object.create(null);
  const aliases = Object.create(null);
  const allBools = opts.boolean === true;
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;
  const defaults = isObject(opts.default) ? opts.default : {};

  // Aliases work in every direction: each name knows all its other names.
  if (isObject(opts.alias)) {
    for (const key of Object.keys(opts.alias)) {
      const group = [key, ...toList(opts.alias[key])];
      for (const name of group) {
        const existing = aliases[name] || [];
        const merged = new Set([...existing, ...group]);
        merged.delete(name);
        aliases[name] = [...merged];
      }
    }
  }
  const aliasesOf = (key) => aliases[key] || [];

  for (const key of toList(opts.boolean)) {
    bools[key] = true;
    for (const a of aliasesOf(key)) bools[a] = true;
  }
  for (const key of toList(opts.string)) {
    strings[key] = true;
    for (const a of aliasesOf(key)) strings[a] = true;
  }

  const argv = { _: [] };

  function setKey(key, value) {
    const parts = key.split('.');
    // Never write through the prototype chain.
    if (parts.includes('__proto__')) return;
    let o = argv;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!hasOwn(o, p) || !isObject(o[p])) o[p] = {};
      o = o[p];
    }
    const last = parts[parts.length - 1];
    if (
      !hasOwn(o, last) ||
      o[last] === undefined ||
      bools[key] ||
      typeof o[last] === 'boolean'
    ) {
      o[last] = value;
    } else if (Array.isArray(o[last])) {
      o[last].push(value);
    } else {
      o[last] = [o[last], value];
    }
  }

  function hasKey(key) {
    let o = argv;
    for (const p of key.split('.')) {
      if (!isObject(o) || !hasOwn(o, p)) return false;
      o = o[p];
    }
    return true;
  }

  function coerce(key, val) {
    if (typeof val !== 'string') return val;
    if (strings[key]) return val;
    return isNumber(val) ? Number(val) : val;
  }

  function isDefined(key, arg) {
    return (
      (allBools && /^--[^=]+$/.test(arg)) ||
      !!strings[key] ||
      !!bools[key] ||
      !!aliases[key]
    );
  }

  function setArg(key, val, arg) {
    if (arg !== undefined && unknownFn && !isDefined(key, arg)) {
      if (unknownFn(arg) === false) return;
    }
    const value = coerce(key, val);
    setKey(key, value);
    for (const a of aliasesOf(key)) setKey(a, value);
  }

  // Booleans always exist, false unless a default says otherwise.
  for (const key of Object.keys(bools)) {
    if (!hasKey(key)) {
      setKey(key, hasOwn(defaults, key) && defaults[key] !== undefined ? defaults[key] : false);
    }
  }

  // Everything after a bare "--" is never interpreted.
  let notFlags = [];
  const dd = args.indexOf('--');
  if (dd !== -1) {
    notFlags = args.slice(dd + 1);
    args = args.slice(0, dd);
  }

  const looksLikeFlag = (s) => /^(-|--)[^-]/.test(s);
  const isBoolWord = (s) => /^(true|false)$/.test(s);

  for (let i = 0; i < args.length; i++) {
    const raw = args[i];
    const arg = typeof raw === 'string' ? raw : String(raw);
    const hasNext = i + 1 < args.length;
    const next = hasNext ? args[i + 1] : undefined;
    const nextStr = hasNext ? String(next) : '';
    let m;

    if ((m = /^--([^=]+)=([\s\S]*)$/.exec(arg))) {
      // --key=value
      const key = m[1];
      let value = m[2];
      if (bools[key]) value = value !== 'false';
      setArg(key, value, arg);
    } else if (/^--no-.+/.test(arg)) {
      // --no-key
      const key = arg.slice(5);
      setArg(key, strings[key] ? '' : false, arg);
    } else if (/^--.+/.test(arg)) {
      // --key [value]
      const key = arg.slice(2);
      if (hasNext && !looksLikeFlag(nextStr) && !bools[key] && !allBools) {
        setArg(key, next, arg);
        i++;
      } else if (hasNext && isBoolWord(nextStr)) {
        setArg(key, nextStr === 'true', arg);
        i++;
      } else {
        setArg(key, strings[key] ? '' : true, arg);
      }
    } else if (/^-[^-]+/.test(arg)) {
      // -abc, -n5, -f=x, -x value
      const letters = arg.slice(1, -1).split('');
      let broken = false;

      for (let j = 0; j < letters.length; j++) {
        const letter = letters[j];
        const rest = arg.slice(j + 2);

        if (rest === '-') {
          setArg(letter, rest, arg);
          continue;
        }
        if (/[A-Za-z]/.test(letter) && rest[0] === '=') {
          setArg(letter, rest.slice(1), arg);
          broken = true;
          break;
        }
        if (/[A-Za-z]/.test(letter) && /^-?\d+(\.\d*)?(e-?\d+)?$/.test(rest)) {
          setArg(letter, rest, arg);
          broken = true;
          break;
        }
        if (letters[j + 1] && /\W/.test(letters[j + 1])) {
          setArg(letter, rest, arg);
          broken = true;
          break;
        }
        setArg(letter, strings[letter] ? '' : true, arg);
      }

      const key = arg.slice(-1);
      if (!broken && key !== '-') {
        if (hasNext && !looksLikeFlag(nextStr) && !bools[key]) {
          setArg(key, next, arg);
          i++;
        } else if (hasNext && isBoolWord(nextStr)) {
          setArg(key, nextStr === 'true', arg);
          i++;
        } else {
          setArg(key, strings[key] ? '' : true, arg);
        }
      }
    } else {
      // positional
      if (!unknownFn || unknownFn(raw) !== false) {
        argv._.push(strings._ || !isNumber(raw) ? raw : Number(raw));
      }
      if (opts.stopEarly) {
        argv._.push(...args.slice(i + 1));
        break;
      }
    }
  }

  // Fill in defaults for anything not given, under every alias.
  for (const key of Object.keys(defaults)) {
    if (!hasKey(key)) {
      setKey(key, defaults[key]);
      for (const a of aliasesOf(key)) {
        if (!hasKey(a)) setKey(a, defaults[key]);
      }
    }
  }

  if (opts['--']) {
    argv['--'] = notFlags.slice();
  } else {
    argv._.push(...notFlags);
  }

  return argv;
}
