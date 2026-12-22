```javascript
// parse.js: turns the words typed after a command into an options object.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const looksNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
// "-x" or "--x": one or two dashes, then a non-dash. "---x" and a lone "-" are not option
// words, so they can be the value of the option before them.
const isOptionWord = (word) => /^--?[^-]/.test(word);
const toNames = (value) => [].concat(value ?? []).filter(Boolean).map(String);

export default function parse(args, opts) {
  const input = Array.from(args ?? [], String);
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const allBools = options.boolean === true;
  const bools = new Set(allBools ? [] : toNames(options.boolean));

  // Alias links. Each declared pair links both ways, but a name that is declared as a key
  // later replaces the links it picked up earlier. That is why values do not chain:
  // with {a: 'b', b: 'c'}, --a sets a and b, and --b sets b and c.
  const aliases = new Map();
  for (const [key, targets] of Object.entries(options.alias ?? {})) {
    const list = toNames(targets).filter((t) => t !== key);
    aliases.set(key, list);
    for (const t of list) aliases.set(t, [key, ...list.filter((y) => y !== t)]);
  }
  const aliasesOf = (name) => aliases.get(name) ?? [];
  const aliasIsBool = (name) => aliasesOf(name).some((x) => bools.has(x));

  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const a of aliasesOf(name)) strings.add(a);
  }

  const argv = { _: [] };

  const conflict = (name) =>
    new Error(`Cannot set "${name}": it clashes with a value already set on the same path`);

  // Writes one value. Dotted names create nested objects, and repeats collect into an array.
  function store(name, value) {
    const path = name.split('.');
    if (path.some((part) => FORBIDDEN.has(part))) return;
    let obj = argv;
    for (const part of path.slice(0, -1)) {
      const sub = hasOwn(obj, part) ? obj[part] : undefined;
      if (sub === undefined) obj[part] = {};
      else if (!isPlainObject(sub)) throw conflict(name);
      obj = obj[part];
    }
    const last = path[path.length - 1];
    const cur = hasOwn(obj, last) ? obj[last] : undefined;
    if (cur === undefined) obj[last] = value;
    else if (isPlainObject(cur)) throw conflict(name);
    else if (bools.has(name) || typeof cur === 'boolean') obj[last] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else obj[last] = [cur, value];
  }

  // Numeric-looking text becomes a number, except for string options.
  const coerce = (name, value) =>
    typeof value === 'string' && !strings.has(name) && looksNumeric(value) ? Number(value) : value;

  const isKnown = (name, token) =>
    (allBools && /^--[^=]+$/.test(token)) || strings.has(name) || bools.has(name) || aliases.has(name);

  // Sets an option and its aliases, unless unknown() rejects the token as typed.
  function setArg(name, value, token) {
    if (unknown && !isKnown(name, token) && unknown(token) === false) return;
    store(name, coerce(name, value));
    for (const a of aliasesOf(name)) store(a, coerce(a, value));
  }

  function hasValue(name) {
    let obj = argv;
    for (const part of name.split('.')) {
      if (!isPlainObject(obj) || !hasOwn(obj, part) || obj[part] === undefined) return false;
      obj = obj[part];
    }
    return true;
  }

  // Booleans start out false, or at their default, even when they are not typed.
  // Only the name listed under `boolean` counts for a default.
  for (const name of bools) {
    const v = hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false;
    store(name, v);
    for (const a of aliasesOf(name)) store(a, v);
  }

  // Everything after the first `--` is kept as text and never seen by unknown().
  const dash = input.indexOf('--');
  const words = dash === -1 ? input : input.slice(0, dash);
  const tail = dash === -1 ? [] : input.slice(dash + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const following = words[i + 1];

    if (word.startsWith('--')) {
      const eq = /^--([^=]+)=([\s\S]*)$/.exec(word);
      const no = /^--no-([\s\S]+)$/.exec(word);
      if (eq) {
        const name = eq[1];
        // A boolean written with = is true unless the value is exactly "false".
        setArg(name, bools.has(name) ? eq[2] !== 'false' : eq[2], word);
      } else if (no) {
        setArg(no[1], false, word);
      } else {
        const name = word.slice(2);
        const takesNext =
          following !== undefined &&
          !isOptionWord(following) &&
          !allBools &&
          !bools.has(name) &&
          !aliasIsBool(name);
        if (takesNext) {
          setArg(name, following, word);
          i++;
        } else if (following === 'true' || following === 'false') {
          setArg(name, following === 'true', word);
          i++;
        } else {
          setArg(name, strings.has(name) ? '' : true, word);
        }
      }
    } else if (word.length > 1 && word[0] === '-') {
      const chars = word.slice(1);
      let valueTaken = false;
      for (let j = 0; j < chars.length - 1; j++) {
        const letter = chars[j];
        const rest = chars.slice(j + 1);
        const bare = strings.has(letter) ? '' : true;
        if (rest === '-') {
          // A final "-" is the value of the letter before it.
          setArg(letter, '-', word);
          valueTaken = true;
          break;
        }
        if (rest === '=') {
          // A final "=" gives the letter empty text.
          setArg(letter, '', word);
          valueTaken = true;
          break;
        }
        if (rest.length === 1 && /\W/.test(rest)) {
          // Any other single punctuation at the end is an option of its own.
          setArg(letter, bare, word);
          continue;
        }
        if (/^\W/.test(rest)) {
          setArg(letter, rest.startsWith('=') ? rest.slice(1) : rest, word);
          valueTaken = true;
          break;
        }
        if (/[A-Za-z]/.test(letter) && /\d$/.test(rest)) {
          setArg(letter, rest, word);
          valueTaken = true;
          break;
        }
        setArg(letter, bare, word);
      }
      if (!valueTaken) {
        const key = chars[chars.length - 1];
        if (following && !isOptionWord(following) && !bools.has(key) && !aliasIsBool(key)) {
          setArg(key, following, word);
          i++;
        } else if (following === 'true' || following === 'false') {
          setArg(key, following === 'true', word);
          i++;
        } else {
          setArg(key, strings.has(key) ? '' : true, word);
        }
      }
    } else {
      if (!unknown || unknown(word) !== false) {
        argv._.push(strings.has('_') || !looksNumeric(word) ? word : Number(word));
      }
      if (stopEarly) {
        for (const w of words.slice(i + 1)) argv._.push(w);
        break;
      }
    }
  }

  // Defaults fill in only what was not given, and they skip unknown().
  for (const key of Object.keys(defaults)) {
    const v = defaults[key];
    if (v === undefined || hasValue(key)) continue;
    store(key, v);
    for (const a of aliasesOf(key)) store(a, v);
  }

  if (options['--']) argv['--'] = tail;
  else argv._.push(...tail);

  return argv;
}
```

I couldn't execute this here, so I checked it by tracing the rules by hand, including the worked examples in the spec. A few judgment calls:

- **Plain value and nested values on the same path** throw in either order. The spec only states plain-then-nested, so the reverse is my choice.
- **`-a_b`** sets an option named `_`. Since `_` is also the loose-words array, the value is pushed into it, so `_` ends up holding `true`. The rules imply this, but it is awkward.
- **`--` array** is always present when the `--` option is on, even if it is empty.
- **`--no-name=value`** is treated as `--name=value`, following the order of the equals check. The spec only covers the form without `=`.