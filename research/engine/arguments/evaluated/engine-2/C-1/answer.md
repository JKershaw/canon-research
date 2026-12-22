```javascript
// argv.js: turns the words typed after a command into an options object.
// Built-ins only. Where the definition left room, these choices apply:
//  - `unknown` drops a word or option only when it returns exactly `false`.
//  - A whole option name that is built into every object (`toString`, `__proto__`, ...) throws.
//  - `__proto__` and `constructor` as a part of a longer dotted name are skipped silently.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const DECIMAL_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-f]+$/i;

function looksNumeric(value) {
  if (typeof value === 'number') return true;
  return typeof value === 'string' && (DECIMAL_RE.test(value) || HEX_RE.test(value));
}

// Text that looks like a number becomes one, unless the option is a string option.
function coerce(text, keepText) {
  return !keepText && looksNumeric(text) ? Number(text) : text;
}

// One name or a list of names; anything that is not a string is ignored.
function nameList(value) {
  return (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string');
}

// True when every part of a dotted path exists as an own property.
function hasPath(root, keys) {
  let node = root;
  for (const key of keys) {
    if (node === null || typeof node !== 'object' || !hasOwn(node, key)) return false;
    node = node[key];
  }
  return true;
}

export default function parse(args, opts) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const options = opts ?? {};

  const stringSet = new Set(nameList(options.string));
  const allBools = options.boolean === true;
  const boolSet = new Set(allBools ? [] : nameList(options.boolean));
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const dashDash = Boolean(options['--']);

  // Alias graph. Each name is linked to the other names of the last entry that mentions it.
  const aliasOf = new Map();
  const aliasNames = new Set();
  const aliasSource = options.alias ?? {};
  for (const key of Object.keys(aliasSource)) {
    const entry = [key, ...nameList(aliasSource[key])];
    entry.forEach((name, index) => {
      aliasOf.set(name, entry.filter((_, j) => j !== index));
      aliasNames.add(name);
    });
  }
  const linked = (name) => aliasOf.get(name) ?? [];
  const inSetDirectOrLinked = (set, name) =>
    set.has(name) || linked(name).some((other) => set.has(other));
  const isStringy = (name) => inSetDirectOrLinked(stringSet, name);
  const isBoolish = (name) => inSetDirectOrLinked(boolSet, name);
  const isKnown = (name, bareLong) =>
    stringSet.has(name) || boolSet.has(name) || aliasNames.has(name) || (allBools && bareLong);

  const result = { _: [] };
  if (dashDash) result['--'] = [];

  // Sets one dotted path on the result, applying the repeat-collection rules.
  const setKey = (keys, value) => {
    if (keys.length === 1 && keys[0] in Object.prototype) {
      throw new Error(`option name "${keys[0]}" is reserved`);
    }
    let node = result;
    for (let n = 0; n < keys.length - 1; n++) {
      const key = keys[n];
      if (key === '__proto__' || key === 'constructor') return;
      let child = hasOwn(node, key) ? node[key] : undefined;
      if (child === undefined || child === null) {
        child = {};
        node[key] = child;
      }
      if (typeof child !== 'object') {
        throw new Error(`cannot set "${keys.join('.')}": "${key}" already holds a non-object`);
      }
      node = child;
    }
    const last = keys[keys.length - 1];
    if (last === '__proto__' || last === 'constructor') return;
    const current = hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || boolSet.has(last)) {
      node[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[last] = [current, value];
    }
  };

  // Sets an option and every name linked to it.
  const setArg = (name, value) => {
    setKey(name.split('.'), value);
    for (const other of linked(name)) setKey(other.split('.'), value);
  };

  // Sets an option unless `unknown` rejects it.
  const put = (name, value, known, token) => {
    if (known || !unknown || unknown(token) !== false) setArg(name, value);
  };

  const pushInto = (key, value) => {
    if (!Array.isArray(result[key])) {
      throw new Error(`cannot add a positional word: "${key}" is not an array`);
    }
    result[key].push(value);
  };

  // Reads the value for an option from the following word, when it takes one.
  const fromNext = (name, next, boolish, allowEmpty) => {
    const fallback = isStringy(name) ? '' : true;
    if (boolish) {
      if (next === 'true') return { taken: true, value: true };
      if (next === 'false') return { taken: true, value: false };
      return { taken: false, value: fallback };
    }
    if (next !== undefined && next !== '--' && !/^--?[^-]/.test(next) && (allowEmpty || next !== '')) {
      return { taken: true, value: coerce(next, isStringy(name)) };
    }
    return { taken: false, value: fallback };
  };

  // Starting values for boolean options.
  if (!allBools) {
    for (const name of boolSet) {
      let start = hasOwn(defaults, name) ? defaults[name] : false;
      if (!isStringy(name)) {
        if (looksNumeric(start)) {
          start = Number(start);
        } else if (Array.isArray(start) && start.length === 1 && looksNumeric(start[0])) {
          start = Number(start[0]);
        }
      }
      setArg(name, start);
    }
  }

  let afterDash = false;
  let stopped = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (!afterDash && arg === '--') {
      afterDash = true;
      continue;
    }
    if (afterDash) {
      pushInto(dashDash ? '--' : '_', arg);
      continue;
    }
    if (stopped) {
      pushInto('_', arg);
      continue;
    }

    // Long options: --name=value, --no-name, --name, and the --= form.
    if (arg.startsWith('--')) {
      const eq = /^--([^=]+)=([\s\S]*)$/.exec(arg);
      if (eq) {
        const name = eq[1];
        const text = eq[2];
        const value = boolSet.has(name) ? text !== 'false' : coerce(text, isStringy(name));
        put(name, value, isKnown(name, false), arg);
        continue;
      }

      const negated = /^--no-([\s\S]+)$/.exec(arg);
      if (negated) {
        put(negated[1], false, isKnown(negated[1], true), arg);
        continue;
      }

      const name = arg.slice(2);
      if (name.startsWith('=') && name.indexOf('=', 1) !== -1) {
        throw new Error(`malformed option "${arg}": more than one "="`);
      }

      const boolish = allBools || isBoolish(name);
      const next = fromNext(name, argv[i + 1], boolish, true);
      if (next.taken) i++;
      put(name, next.value, isKnown(name, true), arg);
      continue;
    }

    // Single-dash groups: -abc, -n5, -b=, -a/b, and so on.
    if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      const letters = arg.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const c = letters[j];
        const rest = letters.slice(j + 1);
        const known = isKnown(c, false);

        if (rest === '-') {
          put(c, '-', known, arg);
          break;
        }
        if (/[A-Za-z]/.test(c)) {
          if (rest.startsWith('=')) {
            put(c, coerce(rest.slice(1), isStringy(c)), known, arg);
            break;
          }
          if (/\d\.?$/.test(rest)) {
            put(c, coerce(rest, isStringy(c)), known, arg);
            break;
          }
        }
        if (rest.length > 1 && /^[^A-Za-z0-9_]/.test(rest)) {
          put(c, coerce(rest, isStringy(c)), known, arg);
          break;
        }
        if (rest === '') {
          // Only the last letter may take the next word, and an empty word is never taken.
          const next = fromNext(c, argv[i + 1], isBoolish(c), false);
          if (next.taken) i++;
          put(c, next.value, known, arg);
        } else {
          put(c, isStringy(c) ? '' : true, known, arg);
        }
      }
      continue;
    }

    // Ordinary word (this includes a lone "-").
    if (!unknown || unknown(arg) !== false) {
      pushInto('_', coerce(arg, stringSet.has('_')));
    }
    if (stopEarly) stopped = true;
  }

  // Defaults fill in only what is still missing, and then reach every alias.
  for (const key of Object.keys(defaults)) {
    const keys = key.split('.');
    if (hasPath(result, keys)) continue;
    setKey(keys, defaults[key]);
    for (const other of linked(key)) setKey(other.split('.'), defaults[key]);
  }

  return result;
}
```