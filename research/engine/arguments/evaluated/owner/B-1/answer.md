```js
const NUMBER = /^(?:0[xX][\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const OPTION_LIKE = /^--?[^-]/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

const looksNumeric = (value) =>
  typeof value === 'number' || (typeof value === 'string' && NUMBER.test(value));

function toNumber(value) {
  if (looksNumeric(value)) return Number(value);
  // Only reachable for defaults: a one-item numeric array counts as a number.
  if (Array.isArray(value) && value.length === 1 && looksNumeric(value[0])) {
    return Number(value[0]);
  }
  return value;
}

const isContainer = (value) =>
  value !== null && (typeof value === 'object' || typeof value === 'function');

// An option may be named "push", which would shadow the method on an array.
const append = (array, value) => Array.prototype.push.call(array, value);

const toList = (names) => [].concat(names ?? []).filter(Boolean);

function buildAliases(spec = {}) {
  const aliases = new Map();
  for (const [key, value] of Object.entries(spec)) {
    const names = [].concat(value);
    aliases.set(key, names);
    for (const name of names) {
      // A later entry replaces an earlier one; groups are never merged.
      aliases.set(name, [key, ...names.filter((other) => other !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const allBooleans = options.boolean === true;
  const booleans = new Set(typeof options.boolean === 'boolean' ? [] : toList(options.boolean));
  const strings = new Set(
    toList(options.string).flatMap((name) => [name, ...aliasesOf(name)]),
  );

  const result = { _: [] };

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));

  const isKnown = (name, arg) =>
    (allBooleans && /^--[^=]+$/.test(arg)) ||
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name);

  function setOne(name, value) {
    const path = String(name).split('.');
    const last = path.pop();
    let target = result;

    for (const part of path) {
      if (UNSAFE_KEYS.has(part)) return;
      if (!Object.hasOwn(target, part) || target[part] === undefined) {
        Reflect.set(target, part, {});
      }
      target = target[part];
      // A plain value (number, string, boolean) cannot hold properties.
      if (!isContainer(target)) return;
    }

    if (UNSAFE_KEYS.has(last)) return;
    if (target === result && last === '_') {
      append(result._, value);
      return;
    }
    // Changing an array's length would destroy its items or throw.
    if (Array.isArray(target) && last === 'length') return;

    const current = Object.hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || booleans.has(last) || typeof current === 'boolean') {
      Reflect.set(target, last, value);
    } else if (Array.isArray(current)) {
      append(current, value);
    } else {
      Reflect.set(target, last, [current, value]);
    }
  }

  function set(name, value) {
    setOne(name, value);
    for (const alias of aliasesOf(name)) setOne(alias, value);
  }

  function has(name) {
    let target = result;
    for (const part of name.split('.')) {
      if (!isContainer(target) || !Object.hasOwn(target, part)) return false;
      target = target[part];
    }
    return true;
  }

  function addOption(name, value, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    set(name, strings.has(name) ? value : toNumber(value));
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Adds an option that may take the following word.
  // Returns the number of extra words used.
  function addWithNext(name, next, arg, isLong) {
    const asBoolean = isBoolean(name) || (isLong && allBooleans);

    if (
      !asBoolean &&
      next !== undefined &&
      !OPTION_LIKE.test(next) &&
      (isLong || next !== '')
    ) {
      addOption(name, next, arg);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      addOption(name, next === 'true', arg);
      return 1;
    }
    addOption(name, emptyValue(name), arg);
    return 0;
  }

  // Parses a single-dash group. Returns the number of extra words used.
  function addGroup(arg, next) {
    const chars = Array.from(arg.slice(1));

    for (let j = 0; j < chars.length - 1; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);
      let attached;

      if (rest === '-') {
        attached = rest;
      } else if (isLetter && rest.startsWith('=')) {
        attached = rest.slice(1);
      } else if (isLetter && /\d\.?$/.test(rest)) {
        attached = rest;
      } else if (chars.length - j > 2 && /^\W/.test(rest)) {
        attached = rest;
      }

      if (attached !== undefined) {
        addOption(name, attached, arg);
        return 0;
      }
      addOption(name, emptyValue(name), arg);
    }

    return addWithNext(chars.at(-1), next, arg, false);
  }

  for (const name of booleans) {
    const initial =
      Object.hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    set(name, strings.has(name) ? initial : toNumber(initial));
  }

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const literals = end === -1 ? [] : args.slice(end + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    let match;

    if ((match = /^--([^=]+)=([\s\S]*)$/.exec(arg))) {
      const [, name, value] = match;
      addOption(name, booleans.has(name) ? value !== 'false' : value, arg);
    } else if ((match = /^--no-([\s\S]+)$/.exec(arg))) {
      addOption(match[1], false, arg);
    } else if (/^--[\s\S]/.test(arg)) {
      i += addWithNext(arg.slice(2), words[i + 1], arg, true);
    } else if (/^-[^-]/.test(arg)) {
      i += addGroup(arg, words[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) {
        append(result._, strings.has('_') ? arg : toNumber(arg));
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) append(result._, word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!has(name)) set(name, defaults[name]);
  }

  if (options['--']) {
    result['--'] = literals;
  } else {
    for (const word of literals) append(result._, word);
  }

  return result;
}
```

I couldn't run code here, so this module is untested. Where the definition left things open, I made these choices:

- **`--__proto__` and `--constructor` on their own:** they set nothing, the same as when they appear in a dotted name.
- **Dotted names under a plain value:** in a case like `--a 5 --a.b 1`, the later setting is silently ignored instead of throwing.
- **`length` on an array:** setting it is ignored, because it could delete items or throw.
- **Names such as `toString`:** only the result's own properties count, so these behave like any other name and never touch built-in prototypes.
- **Non-BMP characters:** in a single-dash group, a character such as an emoji counts as one option, not two halves.