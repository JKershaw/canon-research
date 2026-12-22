```js
// Signed decimals with an optional small-e exponent, or unsigned 0x hex.
const NUMBER = /^(?:0x[0-9a-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{N}]/u;
const ENDS_IN_NUMBER = /\d\.?$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const toList = (value) => (value === undefined || value === null ? [] : [].concat(value));
const convert = (text) => (NUMBER.test(text) ? Number(text) : text);
const isOption = (word) => word.length > 1 && word.startsWith('-');
const isBooleanWord = (word) => word === 'true' || word === 'false';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// "a.b" is a nested path. Names such as "." or "a." are kept literally.
function toPath(name) {
  const parts = name.split('.');
  return parts.includes('') ? [name] : parts;
}

const isForbidden = (name) => toPath(name).some((part) => FORBIDDEN.has(part));

// Copy defaults so that the result never shares (or changes) the caller's objects.
function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !FORBIDDEN.has(key))
      .map(([key, item]) => [key, clone(item)]),
  );
}

function read(target, path) {
  let node = target;
  for (let i = 0; i < path.length; i++) {
    if (i > 0 && !isPlainObject(node)) return undefined;
    if (!Object.hasOwn(node, path[i])) return undefined;
    node = node[path[i]];
  }
  return node;
}

// True if the path is filled, or blocked by a value that is not an object.
function isTaken(target, path) {
  let node = target;
  for (let i = 0; i < path.length; i++) {
    if (!Object.hasOwn(node, path[i])) return false;
    node = node[path[i]];
    if (!isPlainObject(node)) return true;
  }
  return true;
}

function write(target, path, value) {
  let node = target;
  for (const part of path.slice(0, -1)) {
    if (!Object.hasOwn(node, part) || !isPlainObject(node[part])) node[part] = {};
    node = node[part];
  }
  node[path.at(-1)] = value;
}

// Map every aliased name to the full set of names that mean the same thing.
function buildAliasGroups(alias) {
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

export default function parse(args, opts = {}) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(typeof options.boolean === 'boolean' ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));
  const groups = buildAliasGroups(options.alias ?? {});
  const unknown = typeof options.unknown === 'function' ? options.unknown : undefined;
  const keepLooseText = strings.has('_');

  const result = { _: [] };
  if (options['--']) result['--'] = [];
  const afterDashes = options['--'] ? result['--'] : result._;

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));
  const isKnown = (name) => groups.has(name) || booleans.has(name) || strings.has(name);
  const accepts = (word) => !unknown || unknown(word) !== false;

  function store(name, value) {
    if (isForbidden(name)) return;

    // The reserved result arrays can be appended to, but never replaced.
    const root = toPath(name)[0];
    if (root === '_' || (root === '--' && options['--'])) {
      if (name === root) result[root].push(value);
      return;
    }

    const previous = read(result, toPath(name));
    let next = value;
    if (previous !== undefined && !isBoolean(name) && typeof previous !== 'boolean') {
      next = Array.isArray(previous) ? [...previous, value] : [previous, value];
    }
    for (const alias of namesOf(name)) {
      if (!isForbidden(alias)) write(result, toPath(alias), next);
    }
  }

  const valueFor = (name, text) => (isString(name) ? text : convert(text));
  const emptyValueFor = (name) => (isString(name) ? '' : true);

  // Decide the value of an option that has nothing attached to it.
  function takeNext(name, next, { onOff, allowEmpty }) {
    const available = next !== undefined && !isOption(next) && (allowEmpty || next !== '');

    // With `boolean: true`, a string option never takes the following word.
    if (onOff && allBooleans && isString(name) && !isBoolean(name)) {
      return { value: '', used: 0 };
    }
    if (onOff || isBoolean(name)) {
      return available && isBooleanWord(next)
        ? { value: next === 'true', used: 1 }
        : { value: emptyValueFor(name), used: 0 };
    }
    return available
      ? { value: valueFor(name, next), used: 1 }
      : { value: emptyValueFor(name), used: 0 };
  }

  // Handle a double-dash word. Returns how many following words it used.
  function parseLong(word, next) {
    const equals = word.indexOf('=', 3);
    let name;
    let value;
    let used = 0;
    let known;

    if (equals !== -1) {
      name = word.slice(2, equals);
      const text = word.slice(equals + 1);
      // Only a name listed in `boolean` itself converts here, not its aliases.
      value = booleans.has(name) ? text !== 'false' : valueFor(name, text);
      known = isKnown(name);
    } else if (word.startsWith('--no-') && word.length > 5) {
      name = word.slice(5);
      value = false;
      known = allBooleans || isKnown(name);
    } else {
      name = word.slice(2);
      ({ value, used } = takeNext(name, next, { onOff: allBooleans, allowEmpty: true }));
      known = allBooleans || isKnown(name);
    }

    if (known || accepts(word)) store(name, value);
    return used;
  }

  // Handle a single-dash group. Returns how many following words it used.
  function parseShort(word, next) {
    const letters = Array.from(word.slice(1));

    for (let i = 0; i < letters.length; i++) {
      const name = letters[i];
      const rest = letters.slice(i + 1).join('');
      const attached =
        rest !== '' &&
        LETTER.test(name) &&
        (STARTS_WITH_PUNCTUATION.test(rest) || ENDS_IN_NUMBER.test(rest));

      let value;
      let used = 0;
      if (attached) {
        value = valueFor(name, rest.startsWith('=') ? rest.slice(1) : rest);
      } else if (rest !== '') {
        value = emptyValueFor(name);
      } else {
        ({ value, used } = takeNext(name, next, { onOff: false, allowEmpty: false }));
      }

      if (isKnown(name) || accepts(word)) store(name, value);
      if (attached || rest === '') return used;
    }
    return 0;
  }

  for (let i = 0; i < args.length; i++) {
    const word = args[i];

    if (word === '--') {
      for (const rest of args.slice(i + 1)) afterDashes.push(rest);
      break;
    }

    if (isOption(word)) {
      i += word.startsWith('--') ? parseLong(word, args[i + 1]) : parseShort(word, args[i + 1]);
      continue;
    }

    if (accepts(word)) result._.push(keepLooseText ? word : convert(word));

    if (options.stopEarly) {
      const rest = args.slice(i + 1);
      const dashes = rest.indexOf('--');
      const before = dashes === -1 ? rest : rest.slice(0, dashes);
      const after = dashes === -1 ? [] : rest.slice(dashes + 1);
      for (const item of before) result._.push(item);
      for (const item of after) afterDashes.push(item);
      break;
    }
  }

  // Defaults fill in whatever was not typed, under every alias.
  function fill(name, value) {
    const names = namesOf(name).filter((n) => !isForbidden(n) && toPath(n)[0] !== '_');
    if (names.some((n) => read(result, toPath(n)) !== undefined)) return;
    const copy = clone(value);
    for (const n of names) {
      if (!isTaken(result, toPath(n))) write(result, toPath(n), copy);
    }
  }

  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (!isForbidden(name)) fill(name, value);
  }
  for (const name of booleans) {
    if (!isForbidden(name)) fill(name, false);
  }

  return result;
}
```

I couldn't run anything here, so this code is untested.

Choices I made where the definition was open:

- **Conflicting shapes:** in `--a 1 --a.b 2`, the later nested option replaces the plain value with an object. A default never overwrites something you typed.
- **Reserved names:** an option named `_` appends to the loose words rather than replacing the array. The same applies to `--` when that setting is on.
- **Aliases:** they are transitive, so if `a` aliases `b` and `b` aliases `c`, all three are one option.
- **Defaults:** they are copied, so changing the result never changes your `opts`.
- **String options:** one that is declared but not typed is left out of the result.