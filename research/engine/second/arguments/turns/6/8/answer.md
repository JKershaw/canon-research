```javascript
// parse.js — command-line argument parser (ES module, Node.js built-ins only)

const NUMBER_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0[xX][0-9a-fA-F]+)$/;
const DASHED_RE = /^--?[^-]/; // one or two dashes followed by a non-dash
const PROTO_NAMES = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const looksNumeric = (v) => typeof v === 'string' && NUMBER_RE.test(v);
const toNumberIfNumeric = (s) => (looksNumeric(s) ? Number(s) : s);
const toList = (v) => [].concat(v ?? []).filter((x) => typeof x === 'string');

// Starting value of a boolean option: numeric-looking values become numbers,
// and a single-item array holding a number-like item is unwrapped.
function coerceStart(v) {
  if (looksNumeric(v)) return Number(v);
  if (Array.isArray(v) && v.length === 1 && (typeof v[0] === 'number' || looksNumeric(v[0]))) {
    return Number(v[0]);
  }
  return v;
}

// Build name -> list of other names. Each entry overwrites the lists of the
// names it mentions, so only the last entry mentioning a name applies to it.
function buildAliases(alias) {
  const map = new Map();
  for (const key of Object.keys(alias ?? {})) {
    const group = toList(alias[key]);
    map.set(key, group);
    for (const x of group) {
      map.set(x, [key, ...group.filter((y) => y !== x)]);
    }
  }
  return map;
}

export default function parse(args = [], opts) {
  const o = opts ?? {};
  const allBools = o.boolean === true;
  const boolSet = new Set(toList(o.boolean));
  const strSet = new Set(toList(o.string));
  const aliasMap = buildAliases(o.alias);
  const defaults = o.default ?? {};
  const stopEarly = Boolean(o.stopEarly);
  const collectDashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const argv = { _: [] };

  const aliasesOf = (name) => aliasMap.get(name) ?? [];
  const isStr = (name) => strSet.has(name) || aliasesOf(name).some((x) => strSet.has(x));
  const isBool = (name) => boolSet.has(name) || aliasesOf(name).some((x) => boolSet.has(x));
  const isKnown = (name, allowAll) =>
    allowAll || strSet.has(name) || boolSet.has(name) || aliasMap.has(name);
  const valueFor = (name, raw) => (isStr(name) ? raw : toNumberIfNumeric(raw));

  // Collecting setter for a (possibly dotted) name.
  const assign = (parts, value) => {
    if (parts.length === 1 && parts[0] in Object.prototype) {
      throw new TypeError(`Refusing to set reserved option name "${parts[0]}"`);
    }
    let target = argv;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (PROTO_NAMES.has(key)) return;
      if (!hasOwn(target, key) || target[key] === undefined) {
        target[key] = {};
      } else if (target[key] === null || typeof target[key] !== 'object') {
        throw new TypeError(
          `Cannot set "${parts.join('.')}": "${parts.slice(0, i + 1).join('.')}" holds a non-object`
        );
      }
      target = target[key];
    }
    const last = parts[parts.length - 1];
    if (PROTO_NAMES.has(last)) return;

    if (!hasOwn(target, last) || target[last] === undefined) {
      target[last] = value;
    } else if (boolSet.has(last) || typeof target[last] === 'boolean') {
      target[last] = value;
    } else if (Array.isArray(target[last])) {
      target[last].push(value);
    } else {
      target[last] = [target[last], value];
    }
  };

  // Set a name and every name it is aliased with (one hop only).
  const setArg = (name, value) => {
    assign(name.split('.'), value);
    for (const alias of aliasesOf(name)) assign(alias.split('.'), value);
  };

  const pushWord = (value) => {
    if (!Array.isArray(argv._)) {
      throw new TypeError('Cannot add ordinary words: "_" is not an array');
    }
    argv._.push(value);
  };

  const hasKey = (parts) => {
    let node = argv;
    for (const key of parts) {
      if (node === null || typeof node !== 'object' || !hasOwn(node, key)) return false;
      node = node[key];
    }
    return node !== undefined;
  };

  // Starting values for boolean options (and their aliases).
  for (const key of boolSet) {
    const start = hasOwn(defaults, key) && defaults[key] !== undefined ? defaults[key] : false;
    setArg(key, isStr(key) ? start : coerceStart(start));
  }

  // Split off everything after the first "--".
  const dd = args.indexOf('--');
  const words = dd === -1 ? args : args.slice(0, dd);
  const tail = dd === -1 ? [] : args.slice(dd + 1);

  let stopAt = -1;

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const startsEq = body.startsWith('=');

      if (startsEq && body.indexOf('=', 1) !== -1) {
        throw new SyntaxError(`Malformed option "${arg}"`);
      }

      const eq = startsEq ? -1 : body.indexOf('=');

      if (eq > 0) {
        // --name=value
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        const value = boolSet.has(name) ? raw !== 'false' : valueFor(name, raw);
        if (!(unknown && !isKnown(name, false) && unknown(arg) === false)) {
          setArg(name, value);
        }
      } else if (!startsEq && body.startsWith('no-') && body.length > 3) {
        // --no-name
        const name = body.slice(3);
        if (!(unknown && !isKnown(name, allBools) && unknown(arg) === false)) {
          setArg(name, false);
        }
      } else {
        // --name (or --=name), value may come from the next word
        const name = body;
        const next = words[i + 1];
        const takesBool = allBools || isBool(name);
        let value;
        if (next !== undefined && !DASHED_RE.test(next) && !takesBool) {
          value = valueFor(name, next);
          i++;
        } else if (takesBool && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else {
          value = isStr(name) ? '' : true;
        }
        if (!(unknown && !isKnown(name, allBools) && unknown(arg) === false)) {
          setArg(name, value);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      // -abc single-dash group
      const body = arg.slice(1);
      for (let j = 0; j < body.length; j++) {
        const c = body[j];
        const rest = body.slice(j + 1);
        const letter = /[A-Za-z]/.test(c);
        let value;
        let stop = false;

        if (rest === '') {
          // Last letter: may take the next word.
          const next = words[i + 1];
          const takesBool = isBool(c);
          if (next !== undefined && next !== '' && !DASHED_RE.test(next) && !takesBool) {
            value = valueFor(c, next);
            i++;
          } else if (takesBool && (next === 'true' || next === 'false')) {
            value = next === 'true';
            i++;
          } else {
            value = isStr(c) ? '' : true;
          }
        } else if (rest === '-') {
          value = valueFor(c, rest);
          stop = true;
        } else if (letter && rest[0] === '=') {
          value = valueFor(c, rest.slice(1));
          stop = true;
        } else if (letter && /\d\.?$/.test(rest)) {
          value = valueFor(c, rest);
          stop = true;
        } else if (rest.length > 1 && !/[A-Za-z0-9_]/.test(rest[0])) {
          value = valueFor(c, rest);
          stop = true;
        } else {
          value = isStr(c) ? '' : true;
        }

        if (!(unknown && !isKnown(c, false) && unknown(arg) === false)) {
          setArg(c, value);
        }
        if (stop) break;
      }
    } else {
      // Ordinary word
      const keep = !(unknown && unknown(arg) === false);
      if (keep) pushWord(isStr('_') ? arg : toNumberIfNumeric(arg));
      if (stopEarly) {
        stopAt = i + 1;
        break;
      }
    }
  }

  // With stopEarly, the remaining words are kept as unchanged strings.
  if (stopAt !== -1) {
    for (const w of words.slice(stopAt)) pushWord(w);
  }

  // Words after the first "--".
  if (collectDashDash) {
    argv['--'] = tail.slice();
  } else {
    for (const w of tail) pushWord(w);
  }

  // Defaults fill in any name that still has nothing.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined) continue;
    const parts = key.split('.');
    if (!hasKey(parts)) {
      assign(parts, value);
      for (const alias of aliasesOf(key)) assign(alias.split('.'), value);
    }
  }

  return argv;
}
```