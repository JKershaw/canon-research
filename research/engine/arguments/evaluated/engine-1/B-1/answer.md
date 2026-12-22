```js
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
// One or two dashes followed by something else. Three or more dashes can be a value.
const OPTION_LIKE = /^--?[^-]/;
const ENDS_IN_NUMBER = /\d\.?$/;
const LETTER = /^[A-Za-z]$/;
const STARTS_WITH_PUNCTUATION = /^\W/;

const toNumber = (text) => (HEX.test(text) || DECIMAL.test(text) ? Number(text) : text);
const listOf = (value) => [].concat(value ?? []).filter(Boolean);
const append = (array, value) => Array.prototype.push.call(array, value);

// Keeps the caller's default arrays and objects from being changed, or shared between aliases.
function copy(value) {
  if (Array.isArray(value)) return value.slice();
  if (value && Object.getPrototypeOf(value) === Object.prototype) return { ...value };
  return value;
}

// Later entries replace earlier ones for the same name. Aliases do not chain.
function buildAliases(spec) {
  const aliases = new Map();
  for (const [name, value] of Object.entries(spec)) {
    const others = [...new Set(listOf(value))].filter((other) => other !== name);
    aliases.set(name, others);
    for (const other of others) {
      aliases.set(other, [name, ...others.filter((sibling) => sibling !== other)]);
    }
  }
  return aliases;
}

// True for name parts that would reach a prototype or a built-in constructor.
function isForbidden(target, part) {
  if (part === '__proto__') return true;
  return part === 'constructor'
    && typeof target?.[part] === 'function'
    && !Object.hasOwn(target, part);
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;
  const booleans = new Set(allBooleans ? [] : listOf(options.boolean));
  const aliases = buildAliases(options.alias ?? {});
  const namesOf = (name) => [name, ...(aliases.get(name) ?? [])];
  const strings = new Set(listOf(options.string).flatMap(namesOf));
  const result = { _: [] };

  const isBoolean = (name) => namesOf(name).some((each) => booleans.has(each));
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  function assertContainer(target, path) {
    if (target === null || typeof target !== 'object') {
      throw new TypeError(`Cannot set option "${path}": its parent already has a plain value`);
    }
  }

  function setPath(path, value) {
    const parts = path.split('.');
    const last = parts.pop();
    let target = result;

    for (const part of parts) {
      if (isForbidden(target, part)) return;
      assertContainer(target, path);
      if (!Object.hasOwn(target, part) || target[part] === undefined) target[part] = {};
      target = target[part];
    }

    if (isForbidden(target, last)) return;
    assertContainer(target, path);

    const next = copy(value);
    const current = Object.hasOwn(target, last) ? target[last] : undefined;

    if (current === undefined || typeof current === 'boolean' || booleans.has(last)) {
      target[last] = next;
    } else if (Array.isArray(current)) {
      append(current, next);
    } else {
      target[last] = [current, next];
    }
  }

  function hasPath(path) {
    const parts = path.split('.');
    const last = parts.pop();
    let target = result;

    for (const part of parts) {
      if (!Object.hasOwn(target, part)) return false;
      target = target[part];
      if (target === null || typeof target !== 'object') return false;
    }
    return Object.hasOwn(target, last);
  }

  // `typed` is the word from the command line. It is absent for starting values.
  function setOption(name, raw, typed) {
    if (name in Object.prototype) {
      throw new Error(`Invalid option name: "${name}"`);
    }

    if (typed !== undefined && unknown) {
      const known = (allBooleans && /^--[^=]+$/.test(typed))
        || strings.has(name)
        || booleans.has(name)
        || aliases.has(name);
      if (!known && unknown(typed) === false) return;
    }

    const value = typeof raw === 'string' && !strings.has(name) ? toNumber(raw) : raw;
    for (const each of namesOf(name)) setPath(each, value);
  }

  // Gives a value to an option that may use the next word. Returns the number of words used.
  function readValue(name, next, canTake, typed) {
    if (canTake && next !== undefined && !OPTION_LIKE.test(next)) {
      setOption(name, next, typed);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', typed);
      return 1;
    }
    setOption(name, emptyValue(name), typed);
    return 0;
  }

  // Reads a single-dash word such as -abc or -n5. Returns the number of extra words used.
  function readGroup(word, next) {
    const end = word.length - 1;

    for (let i = 1; i < end; i++) {
      const char = word[i];
      const rest = word.slice(i + 1);
      const isLetter = LETTER.test(char);
      let attached;

      if (rest === '-') {
        attached = rest;
      } else if (isLetter && rest.startsWith('=')) {
        attached = rest.slice(1);
      } else if (
        (isLetter && ENDS_IN_NUMBER.test(rest))
        || (rest.length > 1 && STARTS_WITH_PUNCTUATION.test(rest))
      ) {
        attached = rest;
      }

      if (attached !== undefined) {
        setOption(char, attached, word);
        return 0;
      }
      setOption(char, emptyValue(char), word);
    }

    const name = word[end];
    return readValue(name, next, next !== '' && !isBoolean(name), word);
  }

  for (const name of booleans) {
    const hasDefault = Object.hasOwn(defaults, name) && defaults[name] !== undefined;
    setOption(name, hasDefault ? defaults[name] : false);
  }

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const trailing = separator === -1 ? [] : args.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    let match;

    if ((match = word.match(/^--([\s\S][^=]*)=([\s\S]*)$/))) {
      const [, name, text] = match;
      setOption(name, booleans.has(name) ? text !== 'false' : text, word);
    } else if ((match = word.match(/^--no-([\s\S]+)$/))) {
      setOption(match[1], false, word);
    } else if (word.startsWith('--')) {
      const name = word.slice(2);
      i += readValue(name, words[i + 1], !allBooleans && !isBoolean(name), word);
    } else if (word.length > 1 && word.startsWith('-')) {
      i += readGroup(word, words[i + 1]);
    } else {
      if (!unknown || unknown(word) !== false) {
        append(result._, strings.has('_') ? word : toNumber(word));
      }
      if (options.stopEarly) {
        for (const remaining of words.slice(i + 1)) append(result._, remaining);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (hasPath(name)) continue;
    for (const each of namesOf(name)) setPath(each, defaults[name]);
  }

  if (options['--']) {
    result['--'] = trailing;
  } else {
    for (const word of trailing) append(result._, word);
  }

  return result;
}
```

I couldn't run code in this session, so I haven't tested the module.

Choices I made where the definition was open:

- **Errors:** conflicts between plain and nested values throw a `TypeError` naming the option. Built-in names such as `--toString` throw an `Error`.
- **Defaults:** arrays and plain objects are shallow-copied. This stops aliases from sharing one array and collecting a value twice.
- **Built-in names further down:** something like `--a.toString 1` creates an ordinary property of your own result and never touches the inherited function.