```javascript
// Turns the words typed after a command into an options object.
// Only Node.js built-ins are used; this module has no imports.

const NUMBER_RE = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0[xX][0-9a-fA-F]+)$/;
const LETTER_RE = /^[A-Za-z]$/;
const WORD_START_RE = /^[A-Za-z0-9_]/;
const OPTION_LIKE_RE = /^--?[^-]/;
const ENDS_IN_DIGIT_RE = /\d\.?$/;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

function toList(value) {
  if (value === undefined || value === null || value === false) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

function toValue(text) {
  return NUMBER_RE.test(text) ? Number(text) : text;
}

// A following word may be taken as a value unless it looks like an option.
function canTake(word, allowEmpty) {
  return (
    word !== undefined &&
    word !== '--' &&
    (allowEmpty || word !== '') &&
    !OPTION_LIKE_RE.test(word)
  );
}

export default function parse(args, opts) {
  if (!Array.isArray(args) || !args.every((a) => typeof a === 'string')) {
    throw new TypeError('parse: args must be an array of strings');
  }

  const options = opts && typeof opts === 'object' ? opts : {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const boolAll = options.boolean === true;
  const boolExact = new Set(boolAll ? [] : toList(options.boolean));
  const stringExact = new Set(toList(options.string));
  const defaults =
    options.default && typeof options.default === 'object' ? options.default : {};
  const stopEarly = options.stopEarly === true;
  const dashdashSetting = options['--'] === true;

  // Alias groups. An entry's names set each other; when a name appears in
  // several entries, the last entry that mentions it decides its group.
  const aliasSource =
    options.alias && typeof options.alias === 'object' ? options.alias : {};
  const declared = new Map();
  for (const key of Object.keys(aliasSource)) {
    declared.set(key, toList(aliasSource[key]));
  }
  const aliases = new Map();
  for (const [key, names] of declared) {
    const group = [...names];
    aliases.set(key, group);
    for (const name of group) {
      aliases.set(name, [key, ...group.filter((other) => other !== name)]);
    }
  }
  const aliasOf = (name) => aliases.get(name) || [];

  const expand = (names) => {
    const out = new Set();
    for (const name of names) {
      out.add(name);
      for (const alias of aliasOf(name)) out.add(alias);
    }
    return out;
  };
  const stringNames = expand(stringExact);
  const booleanNames = expand(boolExact);
  const knownNames = new Set([
    ...stringExact,
    ...boolExact,
    ...aliases.keys(),
    ...[...aliases.values()].flat(),
  ]);

  const isString = (name) => stringNames.has(name);
  const convert = (name, text) => (isString(name) ? text : toValue(text));

  const result = { _: [] };

  // Keys that would reach inherited properties, which could be used to
  // pollute prototypes or shadow built-in array methods.
  const isBlocked = (container, key) =>
    key in Object.prototype || (Array.isArray(container) && key in Array.prototype);

  // Finds the object that should hold a (possibly dotted) name, creating
  // missing parents. Returns null when the name must not be set.
  function locate(name) {
    const keys = name.split('.');
    if (keys.length === 1 && name in Object.prototype) {
      throw new Error(`parse: "${name}" is a reserved name`);
    }
    let node = result;
    for (let i = 0; i < keys.length - 1; i++) {
      const key = keys[i];
      if (isBlocked(node, key)) return null;
      if (!hasOwn(node, key) || node[key] === undefined) node[key] = {};
      const next = node[key];
      if (next === null || typeof next !== 'object') {
        throw new Error(
          `parse: cannot set "${name}" because "${keys.slice(0, i + 1).join('.')}" holds a non-object value`,
        );
      }
      node = next;
    }
    const last = keys[keys.length - 1];
    if (isBlocked(node, last)) return null;
    return { node, last };
  }

  // Stores one value under a name, collecting repeated values.
  function setValue(name, value) {
    const loc = locate(name);
    if (!loc) return;
    const { node, last } = loc;
    const current = hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || boolExact.has(last) || typeof current === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(current)) {
      if (current !== value) current.push(value); // a shared default array is never pushed into itself
    } else {
      node[last] = [current, value];
    }
  }

  // Stores a value under a name and under each of its aliases.
  function setArg(name, value) {
    setValue(name, value);
    for (const alias of aliasOf(name)) setValue(alias, value);
  }

  function pushPositional(value) {
    if (!Array.isArray(result._)) {
      throw new Error('parse: cannot add positional words because "_" is not an array');
    }
    result._.push(value);
  }

  function store(name, value) {
    if (name === '_') pushPositional(value);
    else setArg(name, value);
  }

  function isAllowed(name, arg, dashForm) {
    if (knownNames.has(name) || (dashForm && boolAll)) return true;
    return !unknown || unknown(arg) !== false;
  }

  function ordinary(arg) {
    if (unknown && unknown(arg) === false) return;
    pushPositional(isString('_') ? arg : toValue(arg));
  }

  // Starting value of a boolean option: numbers are converted unless the
  // option is a string option, and a single-item array may become a number.
  function startValue(name, value) {
    if (isString(name)) return value;
    if (typeof value === 'string') return toValue(value);
    if (Array.isArray(value) && value.length === 1) {
      const [only] = value;
      if (typeof only === 'number') return only;
      if (typeof only === 'string' && NUMBER_RE.test(only)) return Number(only);
    }
    return value;
  }

  // Starting values for boolean options (and their aliases).
  if (!boolAll) {
    for (const name of boolExact) {
      const initial = hasOwn(defaults, name) ? defaults[name] : false;
      for (const member of [name, ...aliasOf(name)]) {
        const loc = locate(member);
        if (loc) loc.node[loc.last] = startValue(member, initial);
      }
    }
  }

  // Handles `--name` with no `=`. Takes the next word if the rules allow it.
  function takeLong(name, arg, i) {
    const next = args[i + 1];
    let value;
    if (isString(name)) {
      if (canTake(next, true)) {
        value = next;
        i++;
      } else {
        value = '';
      }
    } else if (boolAll || booleanNames.has(name)) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        i++;
      } else {
        value = true;
      }
    } else if (canTake(next, true)) {
      value = toValue(next);
      i++;
    } else {
      value = true;
    }
    if (isAllowed(name, arg, true)) store(name, value);
    return i;
  }

  // Handles `--name=value`.
  function assignLong(name, text, arg) {
    if (!isAllowed(name, arg, false)) return;
    let value;
    if (isString(name)) value = text;
    else if (boolExact.has(name)) value = text !== 'false';
    else value = toValue(text);
    store(name, value);
  }

  // Handles a single-dash group such as `-abc`, `-n5`, `-b=false`, `-a/b`.
  function takeGroup(arg, i) {
    const flags = arg.slice(1);
    for (let j = 0; j < flags.length; j++) {
      const ch = flags[j];
      const rest = flags.slice(j + 1);
      const isLast = j === flags.length - 1;
      let value;
      let ends = false;

      if (LETTER_RE.test(ch) && rest.startsWith('=')) {
        value = convert(ch, rest.slice(1));
        ends = true;
      } else if (LETTER_RE.test(ch) && ENDS_IN_DIGIT_RE.test(rest)) {
        value = convert(ch, rest);
        ends = true;
      } else if (rest === '-' || (rest.length > 1 && !WORD_START_RE.test(rest))) {
        value = convert(ch, rest);
        ends = true;
      } else if (isLast) {
        const next = args[i + 1];
        if (isString(ch)) {
          if (canTake(next, false)) {
            value = next;
            i++;
          } else {
            value = '';
          }
        } else if (booleanNames.has(ch)) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (canTake(next, false)) {
          value = toValue(next);
          i++;
        } else {
          value = true;
        }
        ends = true;
      } else {
        value = isString(ch) ? '' : true;
      }

      if (isAllowed(ch, arg, false)) store(ch, value);
      if (ends) break;
    }
    return i;
  }

  // Main loop.
  const dashWords = [];
  let afterDashdash = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (afterDashdash) {
      dashWords.push(arg);
      continue;
    }
    if (arg === '--') {
      afterDashdash = true;
      continue;
    }

    if (arg.startsWith('--')) {
      if (arg.startsWith('--=')) {
        if (arg.indexOf('=', 3) !== -1) {
          throw new Error(`parse: malformed option "${arg}"`);
        }
        i = takeLong(arg.slice(2), arg, i);
        continue;
      }
      const eq = arg.indexOf('=');
      if (eq > 2) {
        assignLong(arg.slice(2, eq), arg.slice(eq + 1), arg);
        continue;
      }
      if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        if (isAllowed(name, arg, true)) store(name, false);
        continue;
      }
      i = takeLong(arg.slice(2), arg, i);
      continue;
    }

    if (arg.length > 1 && arg[0] === '-') {
      i = takeGroup(arg, i);
      continue;
    }

    // Ordinary word.
    ordinary(arg);
    if (stopEarly) {
      for (let k = i + 1; k < args.length; k++) {
        const word = args[k];
        if (afterDashdash) dashWords.push(word);
        else if (word === '--') afterDashdash = true;
        else pushPositional(word);
      }
      break;
    }
  }

  if (dashdashSetting) {
    result['--'] = dashWords;
  } else {
    for (const word of dashWords) pushPositional(word);
  }

  // Defaults fill in what is still missing, then are given to the aliases.
  for (const name of Object.keys(defaults)) {
    const loc = locate(name);
    if (!loc) continue;
    if (hasOwn(loc.node, loc.last) && loc.node[loc.last] !== undefined) continue;
    const value = defaults[name];
    setValue(name, value);
    for (const alias of aliasOf(name)) setValue(alias, value);
  }

  return result;
}
```

Where the spec left things open, I chose the following:

- **Prototype safety:** a `__proto__`, `constructor`, or other `Object.prototype` name anywhere in a dotted option is skipped, with its parent objects still created. A whole-name match throws. Inside arrays, names that match `Array.prototype` members such as `length` or `push` are also skipped, so they can't shadow array methods.
- **Digits in single-dash groups:** `unknown` is called for each option key set, digits included, not only letters.
- **Collisions:** a shared default array is never pushed into itself, which prevents cycles when an alias is the same name.
- **Overlapping boolean starts:** starting values are written directly, so a dotted boolean listed before its parent overwrites it rather than throwing. Only the order the spec describes (parent first, then dotted child) throws.