```js
// A word that looks like an option, and so is never taken as another option's value.
const OPTION = /^--?[^-]/;
const DECIMAL = /^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/;
const HEX = /^0x[\da-fA-F]+$/;
const ENDS_IN_NUMBER = /(\d\.?|0x[\da-fA-F]+)$/;

const isNumber = (word) => DECIMAL.test(word) || HEX.test(word);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The keys leading to where an option is stored, or null if it must be ignored.
function pathOf(name) {
  const parts = name.split('.');
  const unsafe = parts.some((part) => part === '__proto__' || part === 'constructor');
  // `_` is reserved for ordinary words.
  if (name === '' || unsafe || parts[0] === '_') return null;
  // Names such as `.` or `a..b` are kept whole rather than nested under empty keys.
  return parts.includes('') ? [name] : parts;
}

// Map every aliased name to the set of all names for the same option.
function aliasGroups(alias) {
  const groups = new Map();
  for (const [key, others] of Object.entries(alias)) {
    const merged = new Set();
    for (const name of [key, ...[others].flat()]) {
      merged.add(name);
      for (const linked of groups.get(name) ?? []) merged.add(linked);
    }
    for (const name of merged) groups.set(name, merged);
  }
  return groups;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = aliasGroups(options.alias ?? {});
  const namesOf = (name) => [...(groups.get(name) ?? [name])];

  const listedStrings = [options.string ?? []].flat();
  const listedBooleans = new Set(allBooleans ? [] : [options.boolean ?? []].flat().filter(Boolean));
  const strings = new Set(listedStrings.flatMap(namesOf));
  const booleans = new Set([...listedBooleans].flatMap(namesOf));
  const known = new Set([...listedStrings, ...listedBooleans, ...groups.keys()]);

  const result = { _: [] };

  function put(name, value, replace) {
    const path = pathOf(name);
    if (!path) return;
    const last = path.pop();
    let node = result;
    for (const key of path) {
      if (!Object.hasOwn(node, key) || !isObject(node[key])) node[key] = {};
      node = node[key];
    }
    const current = Object.hasOwn(node, last) ? node[last] : undefined;
    if (current === undefined || replace || typeof current === 'boolean') node[last] = value;
    else if (Array.isArray(current)) current.push(value);
    else node[last] = [current, value];
  }

  function assign(name, value) {
    for (const each of namesOf(name)) put(each, value, booleans.has(name));
  }

  function isTaken(name) {
    const path = pathOf(name);
    if (!path) return false;
    let node = result;
    for (const key of path) {
      // A plain value part of the way down also blocks a default.
      if (!isObject(node)) return true;
      if (!Object.hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  const isGiven = (name) => namesOf(name).some(isTaken);
  const blank = (name) => (strings.has(name) ? '' : true);

  // Store a value that came from the command line.
  function give(name, value, arg, ask = true) {
    if (ask && unknown && !known.has(name) && unknown(arg) === false) return;
    const numeric = typeof value === 'string' && !strings.has(name) && isNumber(value);
    assign(name, numeric ? Number(value) : value);
  }

  // Give an option its value from the following word, if it may have it.
  // Returns the number of words used up.
  function takeNext(name, next, isBoolean, arg, ask) {
    if (!isBoolean && next !== undefined && !OPTION.test(next)) {
      give(name, next, arg, ask);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      give(name, next === 'true', arg, ask);
      return 1;
    }
    give(name, blank(name), arg, ask);
    return 0;
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (arg.startsWith('--') && arg.includes('=')) {
      const equals = arg.indexOf('=');
      const name = arg.slice(2, equals);
      const value = arg.slice(equals + 1);
      give(name, listedBooleans.has(name) ? value !== 'false' : value, arg);
    } else if (arg.startsWith('--no-') && arg.length > 5) {
      give(arg.slice(5), false, arg, !allBooleans);
    } else if (arg.startsWith('--') && arg.length > 2) {
      const name = arg.slice(2);
      const isBoolean = allBooleans || booleans.has(name);
      i += takeNext(name, words[i + 1], isBoolean, arg, !allBooleans);
    } else if (arg.length > 1 && arg[0] === '-') {
      const letters = arg.slice(1);
      let ended = false;

      for (let j = 0; j < letters.length - 1 && !ended; j++) {
        const name = letters[j];
        const rest = letters.slice(j + 1);
        const isLetter = /[A-Za-z]/.test(name);
        let value;

        if (rest === '-') value = rest;
        else if (isLetter && rest[0] === '=') value = rest.slice(1);
        else if (isLetter && ENDS_IN_NUMBER.test(rest)) value = rest;
        else if (rest.length > 1 && /\W/.test(rest[0])) value = rest;

        ended = value !== undefined;
        give(name, ended ? value : blank(name), arg);
      }

      const name = letters.at(-1);
      if (!ended && name !== '-') {
        // A single-dash option never takes an empty string.
        const next = words[i + 1] === '' ? undefined : words[i + 1];
        i += takeNext(name, next, booleans.has(name), arg, true);
      }
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(!strings.has('_') && isNumber(arg) ? Number(arg) : arg);
      }
      if (options.stopEarly) {
        for (const word of words.slice(i + 1)) result._.push(word);
        break;
      }
    }
  }

  // Fill in what was not given: listed booleans first, then the other defaults.
  for (const name of listedBooleans) {
    if (isGiven(name)) continue;
    const source = namesOf(name).find(
      (each) => listedBooleans.has(each) && Object.hasOwn(defaults, each) && defaults[each] !== undefined,
    );
    assign(name, source === undefined ? false : defaults[source]);
  }
  for (const [name, value] of Object.entries(defaults)) {
    if (value !== undefined && !isGiven(name)) assign(name, value);
  }

  if (options['--']) result['--'] = trailing;
  else for (const word of trailing) result._.push(word);

  return result;
}
```

I haven't run or tested this code.

Where the definition left room, I chose as follows:

- **Aliases:** entries that share a name are merged into one group.
- **Reserved names:** any name containing a `__proto__` or `constructor` part is ignored, as are options named `_`.
- **Conflicting dotted names:** in `--a 5 --a.b 6`, the later argument wins and `a` becomes an object. A default never overwrites a value you typed.
- **Aliases of booleans:** repeating one replaces the value instead of building an array. With `--alias=value`, the value is not turned into a boolean, but a number-like value still becomes a number.
- **Hex in groups:** `-n0xff` counts as ending in a number, so `n` is 255.
- **Undefined defaults:** a default of `undefined` is treated as no default.