```js
// A number is converted only if it is plain decimal. Words such as "007",
// "+44", "0x1F" or a very long ID stay as strings, so nothing is lost.
const DECIMAL = /^-?(?:(?:0|[1-9]\d*)(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const NEGATIVE = /^-(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const FALSE_WORDS = /^(?:false|0|no|off)$/i;

function toValue(word) {
  if (!DECIMAL.test(word)) return word;
  const number = Number(word);
  const safe = /^-?\d+$/.test(word) ? Number.isSafeInteger(number) : Number.isFinite(number);
  return safe ? number : word;
}

const toList = (value) => [value].flat().filter((name) => typeof name === 'string' && name !== '');

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const { unknown, stopEarly } = options;
  const separate = Boolean(options['--']);
  const allBooleans = options.boolean === true;

  // Every name in an alias group refers to the same option.
  const groups = new Map();
  for (const [key, value] of Object.entries(options.alias ?? {})) {
    const group = new Set();
    for (const name of [key, ...toList(value)]) {
      for (const member of groups.get(name) ?? [name]) group.add(member);
    }
    for (const member of group) groups.set(member, group);
  }
  const namesOf = (name) => [...(groups.get(name) ?? [name])];

  const strings = new Set(toList(options.string).flatMap(namesOf));
  const booleans = new Set(toList(options.boolean).flatMap(namesOf));
  const declared = new Set([
    ...strings,
    ...booleans,
    ...groups.keys(),
    ...Object.keys(defaults).flatMap(namesOf),
  ]);

  const result = { _: [] };

  // Dots in a name create nested objects: --db.port=1 gives { db: { port: 1 } }.
  function read(name) {
    let node = result;
    for (const part of name.split('.')) {
      if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
      node = node[part];
    }
    return node;
  }

  // True if writing to this name would overwrite something already there.
  function isTaken(name) {
    let node = result;
    for (const part of name.split('.')) {
      if (!isObject(node)) return true;
      if (!Object.hasOwn(node, part)) return false;
      node = node[part];
    }
    return true;
  }

  function write(name, value) {
    const path = name.split('.');
    // Protect the result's own arrays, and never touch prototypes.
    if (path[0] === '_' || (separate && path[0] === '--') || path.includes('__proto__')) return;
    const last = path.pop();
    let node = result;
    for (const part of path) {
      if (!Object.hasOwn(node, part) || !isObject(node[part])) node[part] = {};
      node = node[part];
    }
    node[last] = value;
  }

  // Repeated values are collected into an array. For on/off flags, the last one wins.
  function add(name, value) {
    const old = read(name);
    const collect = old !== undefined && typeof old !== 'boolean' && typeof value !== 'boolean';
    const next = collect ? [].concat(old, value) : value;
    for (const member of namesOf(name)) write(member, next);
  }

  function convert(name, text) {
    if (strings.has(name)) return text;
    if (booleans.has(name)) return !FALSE_WORDS.test(text);
    return toValue(text);
  }

  // "-5" is a number, not an option, unless "5" has been declared.
  const isOption = (word) =>
    /^-[^=]/.test(word) && !(NEGATIVE.test(word) && !declared.has(word[1]));

  let index = 0;
  let rest = [];

  // The value of an option that has none attached to it.
  function takeValue(name) {
    const next = args[index + 1];
    const isString = strings.has(name);
    const isFlag = !isString && (allBooleans || booleans.has(name));
    const available = next !== undefined && next !== '--' && !isOption(next);

    if (available && (!isFlag || next === 'true' || next === 'false')) {
      index++;
      return isFlag ? next === 'true' : convert(name, next);
    }
    return isString ? '' : true;
  }

  for (; index < args.length; index++) {
    const word = args[index];

    if (word === '--') {
      rest = args.slice(index + 1);
      break;
    }

    if (!isOption(word) || word.startsWith('--=')) {
      const keep = !unknown || unknown(word) !== false;
      if (stopEarly) {
        // Leave the rest untouched, ready to hand to a subcommand.
        result._ = result._.concat(args.slice(keep ? index : index + 1));
        break;
      }
      if (keep) result._.push(strings.has('_') ? word : toValue(word));
      continue;
    }

    let found = [];

    if (word.startsWith('--')) {
      const [, name, text] = /^--([^=]+)(?:=([\s\S]*))?$/.exec(word);
      if (text !== undefined) {
        found.push([name, convert(name, text)]);
      } else if (name.startsWith('no-') && name.length > 3 && !declared.has(name)) {
        found.push([name.slice(3), false]);
      } else {
        found.push([name, takeValue(name)]);
      }
    } else {
      for (let i = 1; i < word.length; i++) {
        const name = word[i];
        const tail = word.slice(i + 1);

        if (tail === '') {
          found.push([name, takeValue(name)]);
        } else if (tail.startsWith('=')) {
          found.push([name, convert(name, tail.slice(1))]);
          break;
        } else if (
          strings.has(name) ||
          (!booleans.has(name) && (NEGATIVE.test(`-${tail}`) || /^[^\p{L}\p{N}]/u.test(tail)))
        ) {
          // Attached value, as in -n5 or -I/usr/include.
          found.push([name, convert(name, tail)]);
          break;
        } else {
          found.push([name, true]);
        }
      }
    }

    if (unknown) {
      const bareLong = word.startsWith('--') && !word.includes('=');
      const isKnown = ([name]) => declared.has(name) || (allBooleans && bareLong);
      // Asked once per word. Returning false drops only the undeclared options.
      if (!found.every(isKnown) && unknown(word) === false) found = found.filter(isKnown);
    }

    for (const [name, value] of found) add(name, value);
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (value === undefined) continue;
    for (const member of namesOf(name)) {
      if (!isTaken(member)) write(member, value);
    }
  }

  for (const name of booleans) {
    if (!strings.has(name) && !isTaken(name)) write(name, false);
  }

  if (separate) result['--'] = rest;
  else result._ = result._.concat(rest);

  return result;
}
```

I haven't run this code. It broadly follows the conventions of `minimist`, with these choices where your definition left things open:

- **Numbers:** plain decimal values and positional words become numbers. Add `'_'` to `string` to keep positional words as text.
- **Missing options:** a boolean that isn't given is `false`. A string option that isn't given is left out, unless it has a default.
- **Negative numbers:** `--offset -5` and a lone `-5` are read as numbers, not flags.
- **`boolean: true`:** no option takes the following word as its value, except `true`, `false` or a declared string option. Attached values such as `--x=1` and `-n5` still work.
- **`unknown`:** it receives undeclared options and positional words, and returning `false` drops them. A dropped option's value is dropped with it.