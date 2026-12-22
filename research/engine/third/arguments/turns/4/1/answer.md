```js
// Command-line argument parser. The input is untrusted, so:
//  - option names are only looked up as own properties, never inherited ones
//    (`--toString x` is an ordinary option);
//  - names containing `__proto__` or `constructor` set nothing;
//  - objects and arrays supplied in `opts` are copied before being changed.

const NUMBER = /^(?:0x[0-9a-f]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const UPPER_HEX = /^0x[0-9a-f]+$/i;
const OPTION_LIKE = /^--?[^-]/;
const LETTER = /^[A-Za-z]$/;
const ENDS_IN_DIGIT = /\d\.?$/;
const SYMBOL_THEN_MORE = /^\W./su;

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const toNumber = (text) =>
  NUMBER.test(text) || UPPER_HEX.test(text) ? Number(text) : text;

const isUnsafe = (path) =>
  path.includes('__proto__') || path.includes('constructor');

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// One name or an array of names, as an array of strings.
function toNames(value) {
  return [].concat(value)
    .filter((name) => name !== undefined && name !== null && typeof name !== 'boolean')
    .map(String);
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) {
    throw new TypeError('parse: args must be an array of strings');
  }
  const settings = opts || {};
  const defaults = settings.default || {};
  const unknown = typeof settings.unknown === 'function' ? settings.unknown : null;
  const allBooleans = settings.boolean === true;

  // ---- Declared options: every name of an option maps to one shared record.

  const options = new Map();

  function declare(name) {
    let option = options.get(name);
    if (!option) {
      option = { names: [name], isString: false, isBoolean: false };
      options.set(name, option);
    }
    return option;
  }

  const aliases = settings.alias || {};
  for (const name of Object.keys(aliases)) {
    declare(name);
    for (const other of toNames(aliases[name])) {
      const target = declare(name);
      const source = declare(other);
      if (source === target) continue;
      for (const moved of source.names) {
        target.names.push(moved);
        options.set(moved, target);
      }
    }
  }

  for (const name of toNames(settings.string).filter(Boolean)) {
    declare(name).isString = true;
  }

  const listedBooleans = new Set(toNames(settings.boolean).filter(Boolean));
  for (const name of listedBooleans) declare(name).isBoolean = true;

  const isString = (name) => options.has(name) && options.get(name).isString;
  const isBoolean = (name) => options.has(name) && options.get(name).isBoolean;
  const namesOf = (name) => (options.has(name) ? options.get(name).names : [name]);

  // ---- Writing to the result.

  const words = [];
  const result = { _: words };

  // Containers made here may be changed; any others belong to the caller.
  const owned = new WeakSet([result, words]);

  function own(container) {
    if (owned.has(container)) return container;
    const copy = Array.isArray(container) ? container.slice() : { ...container };
    owned.add(copy);
    return copy;
  }

  function store(target, key, value, replace) {
    const current = has(target, key) ? target[key] : undefined;
    // `_` must always stay an array, whatever options are called.
    const isWords = target === result && key === '_';

    if (!isWords && (replace || current === undefined || typeof current === 'boolean')) {
      target[key] = value;
    } else if (Array.isArray(current)) {
      const list = own(current);
      list.push(value);
      target[key] = list;
    } else {
      target[key] = own([current, value]);
    }
  }

  // The object that a dotted name goes through at `key`, made if necessary.
  function descend(target, key) {
    const current = has(target, key) ? target[key] : undefined;

    if (isPlainObject(current)) {
      target[key] = own(current);
      return target[key];
    }

    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) {
        if (isPlainObject(current[i])) {
          const list = own(current);
          target[key] = list;
          list[i] = own(list[i]);
          return list[i];
        }
      }
    }

    // Anything else already there is collected or replaced as usual.
    const child = own({});
    store(target, key, child, false);
    return child;
  }

  function assign(name, value, replace) {
    const path = name.split('.');
    if (isUnsafe(path)) return;
    const last = path.pop();
    let target = result;
    for (const key of path) target = descend(target, key);
    store(target, last, value, replace);
  }

  function setOption(name, raw) {
    if (isUnsafe(name.split('.'))) return;
    const value = typeof raw === 'string' && !isString(name) ? toNumber(raw) : raw;
    for (const each of namesOf(name)) assign(each, value, isBoolean(name));
  }

  // True if nothing is set at `name` and no other value is in its way.
  function isVacant(name) {
    const path = name.split('.');
    const last = path.pop();
    let target = result;
    for (const key of path) {
      if (!has(target, key)) return true;
      target = target[key];
      if (!isPlainObject(target)) return false;
    }
    return !has(target, last);
  }

  // ---- Boolean options start out with a value.

  const initial = new Map();
  for (const name of listedBooleans) {
    const option = options.get(name);
    if (has(defaults, name) && defaults[name] !== undefined) {
      initial.set(option, defaults[name]);
    } else if (!initial.has(option)) {
      initial.set(option, false);
    }
  }
  for (const [option, value] of initial) {
    for (const name of option.names) {
      if (name !== '_') assign(name, value, true);
    }
  }

  // ---- Reading the words.

  const all = args.map(String);
  const separator = all.indexOf('--');
  const input = separator === -1 ? all : all.slice(0, separator);
  const trailing = separator === -1 ? [] : all.slice(separator + 1);

  const isAccepted = (name, arg) =>
    !unknown || options.has(name) || unknown(arg) !== false;

  // What an option written without its own value gets, given the next word.
  function readValue(name, next, booleanOnly) {
    if (next !== undefined) {
      if (booleanOnly) {
        if (next === 'true' || next === 'false') {
          return { value: next === 'true', tookNext: true };
        }
      } else if (!OPTION_LIKE.test(next)) {
        return { value: next, tookNext: true };
      }
    }
    return { value: isString(name) ? '' : true, tookNext: false };
  }

  // Both readers return true if they used up the next word.
  function readLong(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=');

    if (equals !== -1) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      if (isAccepted(name, arg)) {
        setOption(name, listedBooleans.has(name) ? text !== 'false' : text);
      }
      return false;
    }

    if (body.startsWith('no-') && body.length > 3) {
      const name = body.slice(3);
      if (allBooleans || isAccepted(name, arg)) setOption(name, false);
      return false;
    }

    const { value, tookNext } = readValue(body, next, allBooleans || isBoolean(body));
    if (allBooleans || isAccepted(body, arg)) setOption(body, value);
    return tookNext;
  }

  function readGroup(arg, next) {
    let position = 1;
    while (position < arg.length) {
      // Whole code points, so that an emoji is one option and not two halves.
      const name = String.fromCodePoint(arg.codePointAt(position));
      position += name.length;
      const rest = arg.slice(position);

      if (rest === '') {
        // An empty next word is never taken here.
        const { value, tookNext } = readValue(name, next || undefined, isBoolean(name));
        if (isAccepted(name, arg)) setOption(name, value);
        return tookNext;
      }

      const isLetter = LETTER.test(name);
      let attached;
      if (isLetter && rest[0] === '=') {
        attached = rest.slice(1);
      } else if (
        rest === '-'
        || (isLetter && ENDS_IN_DIGIT.test(rest.slice(-2)))
        || SYMBOL_THEN_MORE.test(rest)
      ) {
        attached = rest;
      }

      if (attached !== undefined) {
        if (isAccepted(name, arg)) setOption(name, attached);
        return false;
      }
      if (isAccepted(name, arg)) setOption(name, isString(name) ? '' : true);
    }
    return false;
  }

  for (let i = 0; i < input.length; i++) {
    const arg = input[i];

    if (arg.startsWith('--')) {
      if (readLong(arg, input[i + 1])) i++;
    } else if (arg.length > 1 && arg[0] === '-') {
      if (readGroup(arg, input[i + 1])) i++;
    } else {
      if (!unknown || unknown(arg) !== false) {
        words.push(isString('_') ? arg : toNumber(arg));
      }
      if (settings.stopEarly) {
        for (let j = i + 1; j < input.length; j++) words.push(input[j]);
        break;
      }
    }
  }

  // ---- Remaining defaults, then whatever followed `--`.

  for (const name of Object.keys(defaults)) {
    if (isUnsafe(name.split('.'))) continue;
    for (const each of namesOf(name)) {
      if (isVacant(each)) assign(each, defaults[name], false);
    }
  }

  if (settings['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) words.push(word);
  }

  return result;
}
```

I haven't run this. These are the choices I made where the definition was silent:

**Hostile or accidental input**
- **Inherited names:** `--toString x` or `--hasOwnProperty x` sets a normal option and doesn't collide with the built-in method.
- **Dotted name over an existing value:** `--a 1 --a.b 2` gives `a` as `[1, {b: 2}]`, and `--a --a.b 2` gives `{b: 2}`. If `a` is already an array, the dotted name updates the last object in it, so `--a.length 5` can't resize the array.
- **`_` stays an array:** this holds even with `--_=x`, `--no-_` or `boolean: '_'`.
- **Your `opts` are never changed:** a default object or array is copied before the parser adds to it. An untouched default is returned as the same object you passed in.
- **`args` must be an array:** a single string throws a `TypeError`, because otherwise it would be read one character at a time.

**Interpretation**
- **Aliases chain:** `{a: 'b', b: 'c'}` makes all three names one option.
- **Defaults never alter typed values:** with `--a 1`, a default for `a.b` is skipped.
- **Boolean defaults are kept exactly as given:** a default of `'5'` stays text.
- **`--=x`** sets the option with the empty name.
- **Letters in single-dash groups** means ASCII letters, so `-aéb` gives `a` the value `éb`.
- **Hexadecimal** also accepts an uppercase `0X`.

Number conversion can lose information, as your rules require: `007` becomes `7`, and very long digit strings lose precision. List IDs, phone numbers and similar options in `string`.