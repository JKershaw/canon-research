```javascript
// argv.js: turns the words typed after a command into an object.
// Uses only language built-ins and has no imports.

const BLOCKED = new Set(['__proto__', 'constructor']);
const DASHED = /^--?[^-]/;                 // a word that reads as an option
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const ENDS_IN_DIGIT = /\d\.?$/;            // ends in a digit, or a digit then a dot

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const listOf = (v) => [].concat(v ?? []).filter((x) => typeof x === 'string');

// Numeric-looking text becomes a number unless the option is a string option.
const convert = (text, keepText) =>
  !keepText && (DECIMAL.test(text) || HEX.test(text)) ? Number(text) : text;

// Whether a word may be taken as the value of an option.
const takesNext = (word) => word !== undefined && word !== '--' && !DASHED.test(word);

export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const options = opts ?? {};

  const stringNames = new Set(listOf(options.string));
  const allBooleans = options.boolean === true;
  const booleanNames = new Set(allBooleans ? [] : listOf(options.boolean));
  const stopEarly = options.stopEarly === true;
  const withDashDash = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = isPlainObject(options.default) ? options.default : {};

  // Aliases are undirected links. A group is every name reachable from a name.
  const links = new Map();
  const link = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  if (isPlainObject(options.alias)) {
    for (const [name, targets] of Object.entries(options.alias)) {
      for (const target of listOf(targets)) link(name, target);
    }
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (!groupCache.has(name)) {
      const seen = new Set([name]);
      const stack = [name];
      while (stack.length > 0) {
        const current = stack.pop();
        for (const next of links.get(current) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      groupCache.set(name, [...seen]);
    }
    return groupCache.get(name);
  };

  const anyIn = (name, set) => groupOf(name).some((n) => set.has(n));
  const isString = (name) => anyIn(name, stringNames);
  const isBoolean = (name) => anyIn(name, booleanNames);
  const isKnown = (name) =>
    stringNames.has(name) || booleanNames.has(name) || links.has(name);

  const argv = { _: [] };
  if (withDashDash) argv['--'] = [];
  let stopped = false;
  let afterDashDash = false;

  // Store one value under one dotted name. A repeat collects into an array,
  // except that a boolean option, or a current value that is a boolean,
  // is replaced. Names containing __proto__ or constructor set nothing.
  function put(name, value, replace) {
    const parts = name.split('.');
    if (parts.some((p) => BLOCKED.has(p))) return;
    let target = argv;
    for (const part of parts.slice(0, -1)) {
      // A non-object in the way is replaced by an object (a design choice).
      if (!hasOwn(target, part) || !isPlainObject(target[part])) target[part] = {};
      target = target[part];
    }
    const last = parts[parts.length - 1];
    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || replace || typeof current === 'boolean') {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  // Setting an option sets every name in its alias group.
  const assign = (name, value, replace) =>
    groupOf(name).forEach((n) => put(n, value, replace));

  function get(name) {
    const parts = name.split('.');
    if (parts.some((p) => BLOCKED.has(p))) return undefined;
    let node = argv;
    for (const part of parts) {
      if (!isPlainObject(node) || !hasOwn(node, part)) return undefined;
      node = node[part];
    }
    return node;
  }

  // True when unknown() asks for this word or option to be left out.
  const rejected = (arg, known) => !known && unknown !== null && unknown(arg) === false;

  // Boolean options start false unless a default sits under their listed name.
  const initialised = new Set();
  for (const name of booleanNames) {
    if (initialised.has(name)) continue;
    groupOf(name).forEach((n) => initialised.add(n));
    const initial =
      hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    assign(name, initial, true);
  }

  function plainWord(word) {
    const dropped = rejected(word, false);
    if (stopEarly) stopped = true;
    if (!dropped) argv._.push(convert(word, isString('_')));
  }

  // Handles the word at index i and returns the index of the last word used.
  function longOption(i) {
    const word = words[i];
    const eq = word.indexOf('=');

    if (eq !== -1) {                                        // --name=value
      const name = word.slice(2, eq);
      const text = word.slice(eq + 1);
      const value = booleanNames.has(name) ? text !== 'false' : convert(text, isString(name));
      if (!rejected(word, isKnown(name))) assign(name, value, isBoolean(name));
      return i;
    }

    if (word.startsWith('--no-') && word.length > 5) {      // --no-name
      const name = word.slice(5);
      if (!rejected(word, allBooleans || isKnown(name))) assign(name, false, isBoolean(name));
      return i;
    }

    const name = word.slice(2);                             // --name
    const next = words[i + 1];
    let value;
    let consumed = false;
    if (isBoolean(name) || allBooleans) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        consumed = true;
      } else {
        value = isString(name) ? '' : true;
      }
    } else if (takesNext(next)) {
      value = convert(next, isString(name));
      consumed = true;
    } else {
      value = isString(name) ? '' : true;
    }
    if (consumed) i++;
    if (!rejected(word, allBooleans || isKnown(name))) assign(name, value, isBoolean(name));
    return i;
  }

  // Handles a single-dash group such as -abc and returns the last index used.
  function shortOptions(i) {
    const word = words[i];
    const letters = word.slice(1);

    for (let j = 0; j < letters.length; j++) {
      const ch = letters[j];
      const tail = letters.slice(j + 1);
      const isLast = j === letters.length - 1;
      const isLetter = /[A-Za-z]/.test(ch);

      // Cases where this character takes the rest of the group as its value.
      let raw = null;
      if (tail === '-') {
        raw = tail;
      } else if (isLetter && tail.startsWith('=')) {
        raw = tail.slice(1);
      } else if (isLetter && ENDS_IN_DIGIT.test(tail)) {
        raw = tail;
      } else if (!isLast && !/\w/.test(letters[j + 1])) {
        raw = tail;
      }
      if (raw !== null) {
        if (!rejected(word, isKnown(ch))) assign(ch, convert(raw, isString(ch)), isBoolean(ch));
        return i;
      }

      // Characters before the last never take a value.
      if (!isLast) {
        if (!rejected(word, isKnown(ch))) {
          assign(ch, isString(ch) ? '' : true, isBoolean(ch));
        }
        continue;
      }

      // The last character may take the next word. boolean:true has no effect here.
      const next = words[i + 1];
      let value;
      let consumed = false;
      if (isBoolean(ch)) {
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          consumed = true;
        } else {
          value = isString(ch) ? '' : true;
        }
      } else if (next !== '' && takesNext(next)) {
        value = convert(next, isString(ch));
        consumed = true;
      } else {
        value = isString(ch) ? '' : true;
      }
      if (consumed) i++;
      if (!rejected(word, isKnown(ch))) assign(ch, value, isBoolean(ch));
    }
    return i;
  }

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (afterDashDash) {
      (withDashDash ? argv['--'] : argv._).push(word);      // unconverted
    } else if (word === '--') {
      afterDashDash = true;
    } else if (stopped) {
      argv._.push(word);                                    // unconverted
    } else if (word.startsWith('--') && word.length > 2) {
      i = longOption(i);
    } else if (word.length > 1 && word[0] === '-') {
      i = shortOptions(i);
    } else {
      plainWord(word);
    }
  }

  // Defaults fill in what was not given. Boolean options were already set above.
  for (const key of Object.keys(defaults)) {
    if (defaults[key] === undefined || isBoolean(key) || get(key) !== undefined) continue;
    assign(key, defaults[key], true);
  }

  return argv;
}
```