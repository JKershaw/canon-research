```js
const NUMBER = /^(?:0x[\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const toList = (value) => [value].flat().filter((item) => typeof item === 'string' && item !== '');
const convert = (word) => (NUMBER.test(word) ? Number(word) : word);
const isForbidden = (name) => name.split('.').some((part) => FORBIDDEN.has(part));

// Maps every aliased name to the set of all names it shares a value with.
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

// Follows a dotted name, creating objects as needed. Returns the object that
// holds the last part, or null if something in the way cannot be entered.
// With `overwrite`, a plain value in the way is replaced by an object.
function locate(root, name, overwrite) {
  const path = name.split('.');
  const key = path.pop();
  let node = root;
  for (const part of path) {
    const isObject = Object.hasOwn(node, part) && node[part] !== null && typeof node[part] === 'object';
    if (!isObject) {
      if (Object.hasOwn(node, part) && !overwrite) return null;
      node[part] = {};
    }
    node = node[part];
    if (Array.isArray(node)) return null;
  }
  return { node, key };
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const groups = groupAliases(options.alias ?? {});
  const namesFor = (name) => [...(groups.get(name) ?? [name])];
  const withAliases = (names) => new Set(names.flatMap(namesFor));

  const allBoolean = options.boolean === true;
  const listedBooleans = new Set(toList(options.boolean));
  const booleans = withAliases([...listedBooleans]);
  const strings = withAliases(toList(options.string));
  const known = new Set([...toList(options.string), ...listedBooleans, ...groups.keys()]);
  const defaults = options.default ?? {};
  const { unknown } = options;

  const result = { _: [] };
  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const unparsed = end === -1 ? [] : args.slice(end + 1);
  let i = 0;

  const rejected = (arg) => typeof unknown === 'function' && unknown(arg) === false;
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Returns the value of an option that may take the following word.
  function valueFromNext(name, isBoolean) {
    const next = words[i + 1];
    const takes = next !== undefined && (isBoolean
      ? next === 'true' || next === 'false'
      : !/^--?[^-]/.test(next));
    if (!takes) return emptyValue(name);
    i += 1;
    return isBoolean ? next === 'true' : next;
  }

  function setOption(name, raw, arg, report = true) {
    if (report && !known.has(name) && rejected(arg)) return;
    if (isForbidden(name)) return;

    const value = typeof raw === 'string' && !strings.has(name) ? convert(raw) : raw;
    const replace = booleans.has(name);

    for (const target of namesFor(name)) {
      if (isForbidden(target)) continue;
      const found = locate(result, target, true);
      if (!found) continue;
      const { node, key } = found;

      if (!Object.hasOwn(node, key) || replace || typeof node[key] === 'boolean') {
        node[key] = value;
      } else if (Array.isArray(node[key])) {
        node[key].push(value);
      } else {
        node[key] = [node[key], value];
      }
    }
  }

  function parseLong(arg, name, attached) {
    if (attached !== undefined) {
      setOption(name, listedBooleans.has(name) ? attached !== 'false' : attached, arg);
      return;
    }

    const negated = /^no-(.+)$/s.exec(name);
    if (negated) {
      setOption(negated[1], false, arg, !allBoolean);
      return;
    }

    const value = valueFromNext(name, allBoolean || booleans.has(name));
    setOption(name, value, arg, !allBoolean);
  }

  function parseShort(arg) {
    const chars = [...arg.slice(1)];

    for (let j = 0; j < chars.length; j += 1) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');

      if (rest === '') {
        const value = words[i + 1] === '' ? emptyValue(name) : valueFromNext(name, booleans.has(name));
        setOption(name, value, arg);
        return;
      }

      const isLetter = /[A-Za-z]/.test(name);
      if (isLetter && rest.startsWith('=')) {
        setOption(name, rest.slice(1), arg);
        return;
      }

      const isNumeric = isLetter && /\d\.?$/.test(rest);
      const isPunctuated = /[^A-Za-z0-9_]/.test(chars[j + 1]) && (j + 2 < chars.length || rest === '-');
      if (isNumeric || isPunctuated) {
        setOption(name, rest, arg);
        return;
      }

      setOption(name, emptyValue(name), arg);
    }
  }

  for (; i < words.length; i += 1) {
    const arg = words[i];
    const long = /^--([^=]+)(?:=(.*))?$/s.exec(arg);

    if (long) {
      parseLong(arg, long[1], long[2]);
    } else if (/^-[^-]/.test(arg)) {
      parseShort(arg);
    } else {
      if (!rejected(arg)) result._.push(strings.has('_') ? arg : convert(arg));
      if (options.stopEarly) {
        result._ = result._.concat(words.slice(i + 1));
        break;
      }
    }
  }

  // Fills in a value only where the command line has not already put one.
  function fill(name, value) {
    for (const target of namesFor(name)) {
      if (isForbidden(target)) continue;
      const found = locate(result, target, false);
      if (found && !Object.hasOwn(found.node, found.key)) found.node[found.key] = value;
    }
  }

  // Booleans go first, so a default under an unlisted alias cannot affect them.
  for (const name of listedBooleans) {
    const source = namesFor(name).find(
      (member) => listedBooleans.has(member) && Object.hasOwn(defaults, member) && defaults[member] !== undefined,
    );
    fill(name, source === undefined ? false : defaults[source]);
  }
  for (const [name, value] of Object.entries(defaults)) fill(name, value);

  if (options['--']) result['--'] = unparsed;
  else result._ = result._.concat(unparsed);

  return result;
}
```

I haven't run this code, as I have no way to execute anything here.

Where the definition left something open, I chose this:

- **Overlapping aliases:** `{ a: 'b', b: 'c' }` makes `a`, `b` and `c` one option.
- **Booleans and aliases:** a repeated option replaces its value if any of its names is listed in `boolean`, so the aliases always agree.
- **Dotted name conflicts:** in `--a 1 --a.b 2`, the later option wins and gives `{ a: { b: 2 } }`. A default never overwrites something you typed.
- **Arrays in the way:** a dotted name that would have to go inside a collected array is ignored.
- **Odd input:** `--=x` is treated as an ordinary word.
- **Letters:** in single-dash groups, "letter" means ASCII `A–Z` and `a–z`.