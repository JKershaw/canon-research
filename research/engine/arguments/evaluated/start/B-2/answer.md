```javascript
// A number we can convert without losing information. Leading zeros ("007") don't count.
const NUMBER = /^-?(?:0x[\da-f]+|(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?)$/i;
const INTEGER = /^-?(?:0x[\da-f]+|\d+)$/i;

function toValue(word) {
  if (!NUMBER.test(word)) return word;
  const negative = word.startsWith('-');
  const size = Number(negative ? word.slice(1) : word);
  // Keep huge values as text rather than silently rounding them.
  if (!Number.isFinite(size) || (INTEGER.test(word) && !Number.isSafeInteger(size))) return word;
  return negative ? -size : size;
}

const toList = (value) => [].concat(value ?? []).filter((name) => typeof name === 'string' && name !== '');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Map every aliased name to the set of all names that mean the same option.
function groupAliases(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const merged = new Set();
    for (const member of [name, ...toList(others)]) {
      for (const linked of groups.get(member) ?? [member]) merged.add(linked);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

// Find where an option is stored, creating parents for dotted names such as "db.port".
// Returns null if the name must not be written, or if `overwrite` is false and a parent is not an object.
function locate(result, name, overwrite) {
  const parts = name.split('.');
  const path = parts.every(Boolean) ? parts : [name];
  if (path[0] === '_' || path[0] === '--' || path.includes('__proto__')) return null;

  const key = path.pop();
  let node = result;
  for (const part of path) {
    if (!Object.hasOwn(node, part)) node[part] = {};
    else if (!isObject(node[part])) {
      if (!overwrite) return null;
      node[part] = {};
    }
    node = node[part];
  }
  return [node, key];
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = groupAliases(options.alias ?? {});
  const expand = (names) => new Set(names.flatMap((name) => [...(groups.get(name) ?? [name])]));
  const strings = expand(toList(options.string));
  const booleans = expand(toList(options.boolean));
  const declared = expand([...strings, ...booleans, ...groups.keys(), ...Object.keys(defaults)]);

  const result = { _: [] };

  const isKnown = ([name, value]) => declared.has(name) || (allBooleans && typeof value === 'boolean');

  const isOption = (word) => {
    if (word.length < 2 || word[0] !== '-' || /^--?=/.test(word)) return false;
    // "-5" is a negative number unless "5" was declared as an option.
    return !NUMBER.test(word) || declared.has(word[1]);
  };

  // Interpret a value that was explicitly given to an option.
  const convert = (name, raw) => {
    if (booleans.has(name)) return raw !== 'false';
    if (strings.has(name)) return raw;
    if (allBooleans && (raw === 'true' || raw === 'false')) return raw === 'true';
    return toValue(raw);
  };

  const assign = (name, value) => {
    for (const alias of groups.get(name) ?? [name]) {
      const slot = locate(result, alias, true);
      if (!slot) continue;
      const [node, key] = slot;
      const old = Object.hasOwn(node, key) ? node[key] : undefined;
      // Flags take the last value; repeated valued options collect into an array.
      node[key] = old === undefined || typeof old === 'boolean' || booleans.has(alias)
        ? value
        : [].concat(old, value);
    }
  };

  const fill = (name, value) => {
    for (const alias of groups.get(name) ?? [name]) {
      const slot = locate(result, alias, false);
      if (!slot) continue;
      const [node, key] = slot;
      if (!Object.hasOwn(node, key)) node[key] = Array.isArray(value) ? [...value] : value;
    }
  };

  let index = 0;

  // The value of an option with nothing attached to it, which may be the next word.
  const takeNext = (name) => {
    const next = args[index + 1];
    const isFlag = booleans.has(name) || (allBooleans && !strings.has(name));

    if (next !== undefined && (isFlag ? next === 'true' || next === 'false' : !isOption(next))) {
      index += 1;
      return isFlag ? next === 'true' : convert(name, next);
    }
    return strings.has(name) && !booleans.has(name) ? '' : true;
  };

  const readLong = (word) => {
    const equals = word.indexOf('=');
    if (equals !== -1) {
      const name = word.slice(2, equals);
      return [[name, convert(name, word.slice(equals + 1))]];
    }

    const name = word.slice(2);
    if (name.startsWith('no-') && name.length > 3 && !declared.has(name)) {
      return [[name.slice(3), false]];
    }
    return [[name, takeNext(name)]];
  };

  const readShort = (word) => {
    const chars = [...word.slice(1)];
    const entries = [];

    for (let i = 0; i < chars.length; i += 1) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (rest === '') {
        entries.push([name, takeNext(name)]);
      } else if (rest.startsWith('=')) {
        entries.push([name, convert(name, rest.slice(1))]);
        break;
      } else if (
        strings.has(name)
        // Attached values, as in "-n5" or "-I/usr/include".
        || (!booleans.has(name) && /^\p{L}$/u.test(name)
          && ((/^-?\.?\d/.test(rest) && !declared.has(rest[0])) || /^[^\p{L}\p{N}_]/u.test(rest)))
      ) {
        entries.push([name, convert(name, rest)]);
        break;
      } else {
        entries.push([name, true]);
      }
    }
    return entries;
  };

  let afterDashes = [];

  for (; index < args.length; index += 1) {
    const word = args[index];

    if (word === '--') {
      afterDashes = args.slice(index + 1);
      break;
    }

    if (isOption(word)) {
      const entries = word.startsWith('--') ? readLong(word) : readShort(word);
      // `unknown` is asked once per word; returning false drops only the undeclared names.
      const rejected = unknown !== null && !entries.every(isKnown) && unknown(word) === false;
      for (const entry of entries) {
        if (!rejected || isKnown(entry)) assign(...entry);
      }
      continue;
    }

    if (unknown === null || unknown(word) !== false) {
      result._.push(strings.has('_') ? word : toValue(word));
    }
    if (options.stopEarly) {
      result._ = result._.concat(args.slice(index + 1));
      break;
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (value !== undefined) fill(name, value);
  }
  for (const name of booleans) fill(name, false);

  if (options['--']) result['--'] = afterDashes;
  else result._ = result._.concat(afterDashes);

  return result;
}
```

I haven't run this code. Where the definition was silent, I made these choices:

| Area | Behaviour |
|---|---|
| **Forms accepted** | `--name value`, `--name=value`, `--no-name`, `-abc`, `-n5`, `-n=5`, `-I/path` |
| **Numbers** | Number-like words become numbers. Leading zeros and unsafe integers stay as text. Put `'_'` in `string` to keep positional words as text. |
| **Missing values** | Declared booleans default to `false`. A `string` option typed without a value gives `''`. A `string` option never typed is left out. |
| **Booleans** | A flag consumes the next word only if it is `true` or `false`. `boolean: true` applies this to every option not listed in `string`. |
| **Repeats** | Values collect into an array, flags keep the last one, and typed values replace defaults. |
| **Dotted names** | `--db.port 80` gives `{ db: { port: 80 } }`. `__proto__` is ignored to prevent prototype pollution. |
| **`unknown`** | It receives undeclared option words and positional words. Returning `false` discards them, along with any value the option consumed. |
| **`stopEarly`** | Everything after the first positional word is kept exactly as typed, including any `--`. |