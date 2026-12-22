This module follows your rules. I couldn't run anything in this session, so it is untested.

```js
const NUMBER = /^(?:0[xX][0-9a-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const ARRAY_INDEX = /^(?:0|[1-9]\d*)$/;

const looksNumeric = (v) =>
  typeof v === 'number' || (typeof v === 'string' && NUMBER.test(v));

const toList = (v) => [].concat(v ?? []).filter((x) => typeof x === 'string');

// Each member of an entry maps to the others; a later entry replaces an earlier one.
function buildAliases(spec) {
  const aliases = new Map();
  for (const key of Object.keys(spec)) {
    const others = [...new Set(toList(spec[key]))];
    aliases.set(key, others);
    for (const name of others) {
      aliases.set(name, [key, ...others.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

// Looks only at own properties, so inherited members never count as present.
function isPresent(root, name) {
  let node = root;
  for (const part of name.split('.')) {
    if (node === null || (typeof node !== 'object' && typeof node !== 'function')) return false;
    if (!Object.hasOwn(node, part)) return false;
    node = node[part];
  }
  return true;
}

// Keys that must never be written through a dotted name: they could reach a
// prototype, or alter the items or length of an existing array.
function isBlocked(node, key) {
  return key === '__proto__' || key === 'constructor' ||
    (Array.isArray(node) && (key === 'length' || ARRAY_INDEX.test(key)));
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const allBooleans = options.boolean === true;
  const booleans = new Set(toList(options.boolean));
  const strings = new Set();
  for (const name of toList(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));
  const isKnown = (name) => strings.has(name) || booleans.has(name) || aliases.has(name);

  const result = { _: [] };

  function assign(name, value) {
    const parts = name.split('.');
    if (parts.length === 1 && name in Object.prototype) {
      throw new Error(`Reserved option name: ${name}`);
    }

    const last = parts.pop();
    let node = result;
    for (const part of parts) {
      if (isBlocked(node, part)) return;
      if (!Object.hasOwn(node, part) || node[part] == null) {
        node[part] = {};
      } else if (typeof node[part] !== 'object' && typeof node[part] !== 'function') {
        throw new Error(`Cannot set "${name}": "${part}" already holds a plain value`);
      }
      node = node[part];
    }
    if (isBlocked(node, last)) return;

    const current = Object.hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || booleans.has(last) || typeof current === 'boolean') {
      node[last] = value;
    } else if (Array.isArray(current)) {
      // A dotted name may have shadowed this array's own "push".
      Array.prototype.push.call(current, value);
    } else {
      node[last] = [current, value];
    }
  }

  // Gives a value from the command line to an option and its aliases.
  function give(name, raw) {
    for (const target of [name, ...aliasesOf(name)]) {
      const keepText = strings.has(target) || !looksNumeric(raw);
      assign(target, keepText ? raw : Number(raw));
    }
  }

  function option(name, value, arg) {
    if (unknown && !isKnown(name)) {
      const implicitlyKnown = allBooleans && arg.startsWith('--') && !arg.includes('=');
      if (!implicitlyKnown && unknown(arg) === false) return;
    }
    give(name, value);
  }

  function addWord(word) {
    if (!Array.isArray(result._)) {
      throw new Error(`Cannot add "${word}": "_" is not an array`);
    }
    Array.prototype.push.call(result._, word);
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Handles an option that may take the following word. Returns words consumed.
  function optionWithNext(name, next, arg, isLong) {
    const booleanLike = isBoolean(name) || (isLong && allBooleans);
    if (booleanLike) {
      if (next === 'true' || next === 'false') {
        option(name, next === 'true', arg);
        return 1;
      }
    } else if (next !== undefined && !/^--?[^-]/.test(next) && (isLong || next !== '')) {
      option(name, next, arg);
      return 1;
    }
    option(name, emptyValue(name), arg);
    return 0;
  }

  function longOption(arg, next) {
    // "--=name" has no attached value: the "=" is part of the name.
    if (arg.startsWith('--=')) {
      if (arg.indexOf('=', 3) !== -1) throw new Error(`Malformed option: ${arg}`);
      return optionWithNext(arg.slice(2), next, arg, true);
    }

    const equals = arg.indexOf('=');
    if (equals !== -1) {
      const name = arg.slice(2, equals);
      const text = arg.slice(equals + 1);
      option(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    if (arg.startsWith('--no-') && arg.length > 5) {
      option(arg.slice(5), false, arg);
      return 0;
    }

    return optionWithNext(arg.slice(2), next, arg, true);
  }

  function shortGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    for (let i = 0; i < chars.length - 1; i++) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (/^[A-Za-z]$/.test(name) && (rest.startsWith('=') || /\d\.?$/.test(rest))) {
        option(name, rest.startsWith('=') ? rest.slice(1) : rest, arg);
        return 0;
      }
      if (rest === '-' || (rest.length > 1 && /^[^A-Za-z0-9_]/.test(rest))) {
        option(name, rest, arg);
        return 0;
      }
      option(name, emptyValue(name), arg);
    }
    return optionWithNext(chars.at(-1), next, arg, false);
  }

  // Starting values of boolean options.
  for (const name of booleans) {
    let value = Object.hasOwn(defaults, name) ? defaults[name] : false;
    // An array default for "_" stays an array so that words can be added to it.
    if (!strings.has(name) && !(name === '_' && Array.isArray(value))) {
      if (looksNumeric(value)) {
        value = Number(value);
      } else if (Array.isArray(value) && value.length === 1 && looksNumeric(value[0])) {
        value = Number(value[0]);
      }
    }
    for (const target of [name, ...aliasesOf(name)]) assign(target, value);
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    if (arg.length > 2 && arg.startsWith('--')) {
      i += longOption(arg, words[i + 1]);
    } else if (arg.length > 1 && arg.startsWith('-')) {
      i += shortGroup(arg, words[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        addWord(strings.has('_') || !looksNumeric(arg) ? arg : Number(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) addWord(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (isPresent(result, name)) continue;
    for (const target of [name, ...aliasesOf(name)]) assign(target, defaults[name]);
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) addWord(word);
  }

  return result;
}
```

**Choices where your rules left room**
- **Arrays and dotted names:** `--a.0` or `--a.length` on an existing array is ignored, so the items can't be changed or cut off.
- **`_` as a `boolean`:** an array default for `_` stays an array, even a one-number array such as `[5]`.

**Ways this can bite a caller**
- **Errors from user input:** `--toString`, or `--a 1 --a.b 2`, throws. Wrap `parse` in `try` and print a usage message.
- **Lost digits:** `--id 9007199254740993` is silently rounded, and `007` becomes `7`. List IDs, ZIP codes and version numbers in `string`.
- **Unexpected types:** repeating an option can turn a value into an array. Check the type before using it as a path or a command part.
- **`--dry-run=no`:** for a `boolean` option this means **true**, because only the text `false` means false. This matters for safety flags.
- **Shared defaults:** array defaults are changed in place, as your rules require. Build a fresh `default` object for each call if you parse more than once.