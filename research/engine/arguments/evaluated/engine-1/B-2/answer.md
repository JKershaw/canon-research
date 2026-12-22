```js
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;

const looksNumeric = (text) => HEX.test(text) || DECIMAL.test(text);
const isObject = (value) => Object(value) === value;
const isBooleanWord = (word) => word === 'true' || word === 'false';
// One or two dashes followed by something else. Words with three or more dashes can be values.
const isOptionWord = (word) => /^--?[^-]/.test(word);
const toList = (value) => [].concat(value ?? []).filter(Boolean);
const isForbidden = (target, key) =>
  key === '__proto__' || (key === 'constructor' && typeof target[key] === 'function');

function assertObject(target, name) {
  if (!isObject(target)) {
    throw new TypeError(`Cannot set "${name}": a parent of it already holds a plain value`);
  }
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;
  const booleanNames = allBooleans ? [] : toList(options.boolean);
  const booleans = new Set(booleanNames);

  // Later entries overwrite earlier ones, and aliases never chain.
  const aliases = new Map();
  for (const [name, others] of Object.entries(options.alias ?? {})) {
    const group = [...new Set([name, ...[].concat(others)])];
    for (const member of group) {
      aliases.set(member, group.filter((other) => other !== member));
    }
  }

  const namesOf = (name) => [name, ...(aliases.get(name) ?? [])];
  const strings = new Set(toList(options.string).flatMap(namesOf));
  const emptyValue = (name) => (strings.has(name) ? '' : true);
  const takesNoValue = (name) => namesOf(name).some((each) => booleans.has(each));

  const result = { _: [] };
  // Arrays created here. Only these are appended to in place, so caller-owned arrays stay intact.
  const collected = new WeakSet();

  function store(name, value) {
    const keys = name.split('.');
    const last = keys.pop();
    let target = result;

    for (const key of keys) {
      if (isForbidden(target, key)) return;
      assertObject(target, name);
      if (!Object.hasOwn(target, key) || target[key] === undefined) target[key] = {};
      target = target[key];
    }

    if (isForbidden(target, last)) return;
    assertObject(target, name);

    const current = Object.hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || booleans.has(last) || typeof current === 'boolean') {
      target[last] = value;
    } else if (collected.has(current)) {
      current.push(value);
    } else {
      const values = Array.isArray(current) ? [...current, value] : [current, value];
      collected.add(values);
      target[last] = values;
    }
  }

  function isSet(name) {
    let target = result;
    for (const key of name.split('.')) {
      if (target === undefined) return false;
      assertObject(target, name);
      if (!Object.hasOwn(target, key)) return false;
      target = target[key];
    }
    return true;
  }

  const isKnown = (name, word) =>
    (allBooleans && /^--[^=]+$/.test(word)) ||
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name);

  // `word` is the argument as typed. It is absent when setting a boolean's starting value.
  function assign(name, raw, word) {
    if (name in Object.prototype) {
      throw new Error(`Invalid option name: "${name}"`);
    }
    if (word !== undefined && unknown && !isKnown(name, word) && unknown(word) === false) return;

    const convert = typeof raw === 'string' && !strings.has(name) && looksNumeric(raw);
    const value = convert ? Number(raw) : raw;
    for (const each of namesOf(name)) store(each, value);
  }

  // Reads a single-dash group. Returns true if it also used up the following word.
  function readGroup(word, next) {
    const chars = Array.from(word.slice(1));
    const final = chars.length - 1;

    for (let j = 0; j < final; j += 1) {
      const name = chars[j];
      const tail = chars.slice(j + 1).join('');
      const isLetter = /^[A-Za-z]$/.test(name);

      if (isLetter && tail.startsWith('=')) {
        assign(name, tail.slice(1), word);
        return false;
      }

      const takesTail =
        tail === '-' ||
        (isLetter && /\d\.?$/.test(tail)) ||
        (j + 1 < final && /\W/.test(chars[j + 1]));

      if (takesTail) {
        assign(name, tail, word);
        return false;
      }

      assign(name, emptyValue(name), word);
    }

    const name = chars[final];
    if (next && !isOptionWord(next) && !takesNoValue(name)) {
      assign(name, next, word);
      return true;
    }
    if (isBooleanWord(next)) {
      assign(name, next === 'true', word);
      return true;
    }
    assign(name, emptyValue(name), word);
    return false;
  }

  // Booleans get their starting values first. For duplicates, the last listing counts.
  booleanNames.forEach((name, index) => {
    if (booleanNames.lastIndexOf(name) !== index) return;
    const preset = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
    assign(name, preset === undefined ? false : preset);
  });

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const rest = end === -1 ? [] : args.slice(end + 1);

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const next = words[i + 1];
    // The first character of a name may itself be "=".
    const withValue = /^--([\s\S][^=]*)=([\s\S]*)$/.exec(word);

    if (withValue) {
      const [, name, text] = withValue;
      assign(name, booleans.has(name) ? text !== 'false' : text, word);
    } else if (word.startsWith('--no-') && word.length > 5) {
      assign(word.slice(5), false, word);
    } else if (word.startsWith('--') && word.length > 2) {
      const name = word.slice(2);
      if (next !== undefined && !isOptionWord(next) && !allBooleans && !takesNoValue(name)) {
        assign(name, next, word);
        i += 1;
      } else if (isBooleanWord(next)) {
        assign(name, next === 'true', word);
        i += 1;
      } else {
        assign(name, emptyValue(name), word);
      }
    } else if (word.startsWith('-') && word.length > 1) {
      if (readGroup(word, next)) i += 1;
    } else {
      if (!unknown || unknown(word) !== false) {
        const keepText = strings.has('_') || !looksNumeric(word);
        result._.push(keepText ? word : Number(word));
      }
      if (options.stopEarly) {
        for (const later of words.slice(i + 1)) result._.push(later);
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (isSet(name)) continue;
    for (const each of namesOf(name)) store(each, value);
  }

  if (options['--']) {
    result['--'] = rest;
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```

I haven't run this code, because I have no way to execute anything here.

Choices I made where the definition left things open:

- **Built-in names inside a dotted path:** `--toString.x 1` creates an ordinary nested object in the result and never touches the real `toString`.
- **Array defaults:** an array you pass in `default` is copied before anything is added to it, so typed arguments don't change it.
- **Repeated entries:** listing the same name twice in an alias entry or in `boolean` doesn't duplicate its values.