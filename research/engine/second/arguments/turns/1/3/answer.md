```js
const NUMBER = /^([-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?|0x[\da-fA-F]+)$/;

export default function parse(args, opts = {}) {
  const defaults = opts.default ?? {};
  const allBools = opts.boolean === true;
  const strings = new Set([opts.string ?? []].flat());
  const bools = new Set(allBools ? [] : [opts.boolean ?? []].flat());

  const groups = new Map();
  const group = name => [...(groups.get(name) ?? [name])];
  for (const [key, value] of Object.entries(opts.alias ?? {})) {
    const merged = new Set([key, value].flat().flatMap(group));
    for (const name of merged) groups.set(name, merged);
  }

  const known = new Set([...strings, ...bools, ...groups.keys()]);
  const isString = name => group(name).some(n => strings.has(n));
  const isBool = name => group(name).some(n => bools.has(n));
  const rejected = arg => opts.unknown?.(arg) === false;
  const convert = text => (NUMBER.test(text) ? Number(text) : text);

  const result = {};
  const words = [];
  const unsafe = name => name.split('.').some(p => p === '__proto__' || p === 'constructor');
  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

  // Undefined if absent. A non-object partway along the path counts as present.
  function find(name) {
    let value = result;
    for (const part of name.split('.')) {
      if (!isObject(value)) return { value };
      if (!Object.hasOwn(value, part)) return undefined;
      value = value[part];
    }
    return { value };
  }

  function assign(name, value) {
    for (const alias of group(name)) {
      if (unsafe(alias)) continue;
      const path = alias.split('.');
      const last = path.pop();
      let target = result;
      for (const part of path) {
        if (!Object.hasOwn(target, part) || !isObject(target[part])) target[part] = {};
        target = target[part];
      }
      target[last] = value;
    }
  }

  function add(name, value, arg, alwaysKnown = false) {
    if (unsafe(name) || (!alwaysKnown && !known.has(name) && rejected(arg))) return;
    if (typeof value === 'string' && !isString(name)) value = convert(value);
    const old = find(name);
    if (old && !isBool(name) && typeof old.value !== 'boolean') value = [old.value, value].flat(1);
    assign(name, value);
  }

  const end = args.indexOf('--');
  const head = end < 0 ? args : args.slice(0, end);
  const tail = end < 0 ? [] : args.slice(end + 1);
  let i = 0;

  const empty = name => (isString(name) ? '' : true);

  // The value of an option that may use the following word.
  function take(name, boolean, allowEmpty) {
    const next = head[i + 1];
    if (boolean) {
      if (next !== 'true' && next !== 'false') return empty(name);
      i++;
      return next === 'true';
    }
    if (next === undefined || /^--?[^-]/.test(next) || (next === '' && !allowEmpty)) return empty(name);
    i++;
    return next;
  }

  for (; i < head.length; i++) {
    const arg = head[i];

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=', 3);
      if (equals > 0) {
        const name = arg.slice(2, equals);
        const text = arg.slice(equals + 1);
        add(name, bools.has(name) ? text !== 'false' : text, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        add(arg.slice(5), false, arg, allBools);
      } else {
        const name = arg.slice(2);
        add(name, take(name, allBools || isBool(name), true), arg, allBools);
      }
    } else if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const name = arg[j];
        const rest = arg.slice(j + 1);
        if (rest.startsWith('=') || /\d\.?$/.test(rest) || rest === '-' || /^\W./s.test(rest)) {
          add(name, rest.startsWith('=') ? rest.slice(1) : rest, arg);
          break;
        }
        add(name, rest ? empty(name) : take(name, isBool(name), false), arg);
      }
    } else {
      if (!rejected(arg)) words.push(strings.has('_') ? arg : convert(arg));
      if (opts.stopEarly) {
        words.push(...head.slice(i + 1));
        break;
      }
    }
  }

  const fill = (name, value) => {
    if (!unsafe(name) && !find(name)) assign(name, value);
  };
  for (const name of bools) if (Object.hasOwn(defaults, name)) fill(name, defaults[name]);
  for (const name of bools) fill(name, false);
  for (const [name, value] of Object.entries(defaults)) fill(name, value);

  if (opts['--']) result['--'] = tail;
  else words.push(...tail);
  result._ = words;
  return result;
}
```

Choices I made where the definition was open (I haven't run the code):

- **`_` and `--` keys:** the word lists always win, so options such as `--_` can't overwrite them.
- **`stopEarly` with `--`:** the first `--` is still dropped, and the words after it are handled as usual.
- **Dotted conflicts:** an explicit `--a.b` replaces a non-object `a`, but a default never overwrites a value you gave.