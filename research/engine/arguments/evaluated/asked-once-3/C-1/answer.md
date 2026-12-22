```javascript
// argv.js: turns the words typed after a command into an options object.
// Uses only ECMAScript built-ins; no imports.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const TRAILING_NUMBER_RE = /(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const LETTER_RE = /^\p{L}$/u;
const PUNCTUATION_RE = /^[\p{P}\p{S}]$/u;
const UNSAFE_PARTS = new Set(['__proto__', 'constructor']);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

// Starts with "-" and has at least one more character: "-x", "--x", "--", "---".
const isOptionLike = (word) => word.length > 1 && word[0] === '-';

export default function parse(args, opts) {
  const options = opts !== null && typeof opts === 'object' ? opts : {};
  const words = Array.from(args ?? [], String);
  const allBools = options.boolean === true;
  const stopEarly = options.stopEarly === true;
  const dashOption = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults =
    options.default !== null && typeof options.default === 'object' ? options.default : {};
  const aliasSource =
    options.alias !== null && typeof options.alias === 'object' ? options.alias : {};

  const toList = (value) =>
    value === undefined || value === null || typeof value === 'boolean'
      ? []
      : [].concat(value).map(String);

  // Alias groups: every name connected by alias declarations shares one group.
  const links = new Map();
  const aliased = new Set();
  const link = (from, to) => {
    if (!links.has(from)) links.set(from, new Set());
    links.get(from).add(to);
  };
  for (const [name, targets] of Object.entries(aliasSource)) {
    for (const target of toList(targets)) {
      link(name, target);
      link(target, name);
      aliased.add(name);
      aliased.add(target);
    }
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    const members = new Set([name]);
    const pending = [name];
    while (pending.length > 0) {
      for (const next of links.get(pending.pop()) ?? []) {
        if (!members.has(next)) {
          members.add(next);
          pending.push(next);
        }
      }
    }
    const group = [...members];
    for (const member of group) groupCache.set(member, group);
    return group;
  };

  // Declarations.
  const booleanNames = new Set(toList(options.boolean));
  const stringNames = new Set();
  for (const name of toList(options.string)) {
    for (const member of groupOf(name)) stringNames.add(member);
  }
  const isBooleanValued = (name) => groupOf(name).some((member) => booleanNames.has(member));
  const isNamed = (name) =>
    stringNames.has(name) || booleanNames.has(name) || aliased.has(name);
  const isUnsafe = (name) => name.split('.').some((part) => UNSAFE_PARTS.has(part));

  // Value conversion.
  const coerce = (name, text) => {
    if (!stringNames.has(name) && (NUMBER_RE.test(text) || HEX_RE.test(text))) {
      const number = Number(text);
      if (Number.isFinite(number)) return number;
    }
    return text;
  };

  // Storage.
  const argv = {};

  const hasKey = (name) => {
    let target = argv;
    for (const part of name.split('.')) {
      if (target === null || typeof target !== 'object' || !hasOwn(target, part)) return false;
      target = target[part];
    }
    return true;
  };

  const setKey = (name, value) => {
    const path = name.split('.');
    let target = argv;
    for (let i = 0; i < path.length - 1; i++) {
      const part = path[i];
      if (
        !hasOwn(target, part) ||
        target[part] === null ||
        typeof target[part] !== 'object' ||
        Array.isArray(target[part])
      ) {
        target[part] = {};
      }
      target = target[part];
    }
    const last = path[path.length - 1];
    const previous = hasOwn(target, last) ? target[last] : undefined;
    if (previous === undefined || typeof previous === 'boolean' || booleanNames.has(name)) {
      target[last] = value;
    } else if (Array.isArray(previous)) {
      previous.push(value);
    } else {
      target[last] = [previous, value];
    }
  };

  const store = (name, value) => {
    for (const member of groupOf(name)) {
      if (!isUnsafe(member)) setKey(member, value);
    }
  };

  // Every option passes through here: unknown check, then storage.
  const setOption = (name, value, word, skipUnknown) => {
    if (isUnsafe(name)) return;
    if (unknown && !skipUnknown && !isNamed(name) && unknown(word) === false) return;
    store(name, value);
  };

  // Long options: --name value, --name=value, --no-name, --name.
  const parseLong = (word, index) => {
    const body = word.slice(2);
    const equals = body.indexOf('=');
    if (equals > 0) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      const value = booleanNames.has(name) ? text !== 'false' : coerce(name, text);
      setOption(name, value, word, false);
      return index;
    }
    if (body.length > 3 && body.startsWith('no-')) {
      setOption(body.slice(3), false, word, allBools);
      return index;
    }
    const next = words[index + 1];
    const takesBoolean = allBools || isBooleanValued(body);
    if (next !== undefined && !isOptionLike(next) && !takesBoolean) {
      setOption(body, coerce(body, next), word, allBools);
      return index + 1;
    }
    if (takesBoolean && (next === 'true' || next === 'false')) {
      setOption(body, next === 'true', word, allBools);
      return index + 1;
    }
    setOption(body, stringNames.has(body) ? '' : true, word, allBools);
    return index;
  };

  // Short option groups: -n value, -n5, -ab, -a=x, -a/x.
  const parseShort = (word, index) => {
    const chars = Array.from(word.slice(1));
    const lastPos = chars.length - 1;
    for (let k = 0; k < lastPos; k++) {
      const ch = chars[k];
      const following = chars[k + 1];
      const rest = chars.slice(k + 1).join('');
      const isLetter = LETTER_RE.test(ch);
      if (isLetter && following === '=') {
        setOption(ch, coerce(ch, chars.slice(k + 2).join('')), word, false);
        return index;
      }
      if (isLetter && TRAILING_NUMBER_RE.test(rest)) {
        setOption(ch, coerce(ch, rest), word, false);
        return index;
      }
      // A final punctuation mark (other than "-") is an option of its own.
      const isFinalOption = k + 1 === lastPos && following !== '-';
      if (following !== '=' && PUNCTUATION_RE.test(following) && !isFinalOption) {
        setOption(ch, coerce(ch, rest), word, false);
        return index;
      }
      setOption(ch, stringNames.has(ch) ? '' : true, word, false);
    }
    // Only the last character of the group can take the next word.
    const key = chars[lastPos];
    const next = words[index + 1];
    const takesBoolean = isBooleanValued(key);
    if (next !== undefined && next !== '' && !isOptionLike(next) && !takesBoolean) {
      setOption(key, coerce(key, next), word, false);
      return index + 1;
    }
    if (takesBoolean && (next === 'true' || next === 'false')) {
      setOption(key, next === 'true', word, false);
      return index + 1;
    }
    setOption(key, stringNames.has(key) ? '' : true, word, false);
    return index;
  };

  // Declared booleans start out false, or with their default under the declared name.
  for (const name of booleanNames) {
    if (isUnsafe(name)) continue;
    const hasDefault = hasOwn(defaults, name) && defaults[name] !== undefined;
    store(name, hasDefault ? defaults[name] : false);
  }

  // Walk the words.
  const positional = [];
  let dashWords = [];
  for (let index = 0; index < words.length; index++) {
    const word = words[index];
    if (word === '--') {
      dashWords = words.slice(index + 1);
      break;
    }
    if (word.startsWith('--')) {
      index = parseLong(word, index);
    } else if (isOptionLike(word)) {
      index = parseShort(word, index);
    } else {
      if (!unknown || unknown(word) !== false) positional.push(coerce('_', word));
      if (stopEarly) {
        // Everything after the stop word is text, except that a "--" still ends it.
        const tail = words.slice(index + 1);
        const dash = tail.indexOf('--');
        for (const rest of dash === -1 ? tail : tail.slice(0, dash)) positional.push(rest);
        if (dash !== -1) dashWords = tail.slice(dash + 1);
        break;
      }
    }
  }

  // Defaults fill in only the names that were not given (raw, unconverted).
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined || isUnsafe(name) || hasKey(name)) continue;
    for (const member of groupOf(name)) {
      if (!isUnsafe(member)) setKey(member, value);
    }
  }

  // Words after "--" go into "--" when that option is true, otherwise onto "_".
  if (dashOption) {
    argv['--'] = dashWords;
  } else {
    for (const word of dashWords) positional.push(word);
  }
  argv._ = positional;
  return argv;
}
```

A few choices the spec left open:

- With `stopEarly`, a `--` that appears after the stop word still ends the word list. The words before it stay as untouched text in `_`, and the words after it go to `_` or to the `--` array.
- A number-looking word that overflows to `Infinity` (such as `1e400`) stays text.
- An option with `__proto__` or `constructor` in its name is dropped without a call to `unknown`, but it still consumes its value word.