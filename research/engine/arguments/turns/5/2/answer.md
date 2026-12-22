```javascript
// argv.js: command-line argument parser. ES module, no dependencies.

const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/; // small "e" only
const HEX = /^0[xX][0-9a-fA-F]+$/;                              // never signed
const LETTER = /^[A-Za-z]$/;
const DIGIT = /^[0-9]$/;
const NAME_CHAR = /^[A-Za-z0-9_]$/;                             // anything else is punctuation
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_WORD = /^(-|--)[^-]/;                              // "-", "---x" are values, not options
const NO_EQUALS_DOUBLE_DASH = /^--[^=]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
const isPunct = (ch) => !NAME_CHAR.test(ch);
const isOptionWord = (word) => OPTION_WORD.test(word);
const isUnsafe = (segment) => segment === '__proto__' || segment === 'constructor';

function toList(value) {
  return (Array.isArray(value) ? value : [value])
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map(String)
    .filter((s) => s !== '');
}

export default function parse(args, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const words = Array.isArray(args) ? args.map(String) : [];
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const dashDashOn = Boolean(options['--']);
  const allBools = options.boolean === true;
  const defaults = options.default && typeof options.default === 'object' ? options.default : {};

  const bools = new Set(allBools ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));

  // ---- aliases ------------------------------------------------------------
  // Own entries always keep their own list. A name that only appears inside
  // other entries links to the last entry that lists it. Links never chain.
  const aliasInput = options.alias && typeof options.alias === 'object' ? options.alias : {};
  const declared = new Map();
  for (const name of Object.keys(aliasInput)) {
    declared.set(name, toList(aliasInput[name]).filter((n) => n !== name));
  }
  const aliasMap = new Map(declared);
  for (const [name, targets] of declared) {
    for (const target of targets) {
      if (!declared.has(target)) {
        aliasMap.set(target, [name, ...targets.filter((t) => t !== target)]);
      }
    }
  }
  // Naming one name as string makes its direct aliases strings too.
  for (const name of [...strings]) {
    for (const other of aliasMap.get(name) ?? []) strings.add(other);
  }

  const aliasesOf = (name) => aliasMap.get(name) ?? [];
  const aliasIsBoolean = (name) => aliasesOf(name).some((n) => bools.has(n));
  const isBoolish = (name) => bools.has(name) || aliasIsBoolean(name);
  const isKnown = (key, typed) =>
    (allBools && NO_EQUALS_DOUBLE_DASH.test(typed)) ||
    strings.has(key) || bools.has(key) || aliasMap.has(key);

  const argv = { _: [] };

  // Store a value under a possibly dotted name. Repeats collect into an array,
  // except that boolean options and boolean current values are replaced.
  function setValue(name, value, lenient = false) {
    if (name === '_') {
      argv._.push(value);
      return;
    }
    const parts = name.split('.');
    if (parts[0] === '_' || parts.some(isUnsafe)) return;

    let target = argv;
    for (let k = 0; k < parts.length - 1; k++) {
      const part = parts[k];
      if (!hasOwn(target, part) || target[part] === undefined) {
        target[part] = {};
      } else if (!isPlainObject(target[part])) {
        if (lenient) return;
        throw new TypeError(
          `Option "${name}" is nested under "${parts.slice(0, k + 1).join('.')}", ` +
          'which already holds a plain value'
        );
      }
      target = target[part];
    }

    const last = parts[parts.length - 1];
    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || bools.has(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  function hasKeyPath(name) {
    const parts = name.split('.');
    let target = argv;
    for (let k = 0; k < parts.length - 1; k++) {
      const next = hasOwn(target, parts[k]) ? target[parts[k]] : undefined;
      if (!isPlainObject(next)) return false;
      target = next;
    }
    const last = parts[parts.length - 1];
    return hasOwn(target, last) && target[last] !== undefined;
  }

  // Set an option and its aliases. `typed` is the word as typed, used for unknown().
  // Text is converted to a number unless the option is a string option.
  function setArg(key, raw, typed) {
    if (typed !== undefined && unknown && !isKnown(key, typed) && unknown(typed) === false) {
      return;
    }
    const value = typeof raw === 'string' && !strings.has(key) && isNumeric(raw)
      ? Number(raw)
      : raw;
    setValue(key, value);
    for (const other of aliasesOf(key)) setValue(other, value);
  }

  function acceptLoose(word) {
    if (unknown && unknown(word) === false) return;
    argv._.push(!strings.has('_') && isNumeric(word) ? Number(word) : word);
  }

  // Boolean options start as false (or their own default), under their aliases too.
  for (const name of bools) {
    if (name === '_') continue;
    const fallback = hasOwn(defaults, name) ? defaults[name] : undefined;
    setArg(name, fallback === undefined ? false : fallback);
  }

  // Everything after the first "--" is kept as text and never inspected.
  const separator = words.indexOf('--');
  const pre = separator === -1 ? words : words.slice(0, separator);
  const tail = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < pre.length; i++) {
    const arg = pre[i];
    const hasNext = i + 1 < pre.length;
    const next = hasNext ? pre[i + 1] : undefined;

    if (arg.startsWith('--') && arg.length > 2) {
      const eq = arg.indexOf('=', 2);
      if (eq > 2) {
        // --name=value: a boolean is true unless the value is exactly "false".
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        setArg(name, bools.has(name) ? raw !== 'false' : raw, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        // --no-name: always false, never takes the next word.
        setArg(arg.slice(5), false, arg);
      } else {
        // --name [value]
        const name = arg.slice(2);
        if (hasNext && !allBools && !isBoolish(name) && !isOptionWord(next)) {
          setArg(name, next, arg);
          i++;
        } else if (hasNext && (next === 'true' || next === 'false')) {
          setArg(name, next === 'true', arg);
          i++;
        } else {
          setArg(name, strings.has(name) ? '' : true, arg);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      // -abc: a group of single-letter options. Only the last one may take the next word.
      const body = arg.slice(1);
      let attached = false;
      for (let j = 0; j < body.length - 1; j++) {
        const ch = body[j];
        const rest = body.slice(j + 1);

        // A single punctuation mark at the very end is its own option,
        // except "-" (value of this letter) and "=" (empty text for this letter).
        if (rest.length === 1 && isPunct(rest)) {
          if (rest === '-' || rest === '=') {
            setArg(ch, rest === '-' ? '-' : '', arg);
            attached = true;
            break;
          }
          setArg(ch, strings.has(ch) ? '' : true, arg);
          continue;
        }

        const letter = LETTER.test(ch);
        if (letter && rest[0] === '=') {
          setArg(ch, rest.slice(1), arg);
          attached = true;
          break;
        }
        if ((letter || DIGIT.test(ch)) && isPunct(rest[0])) {
          setArg(ch, rest, arg);
          attached = true;
          break;
        }
        if (letter && ENDS_IN_NUMBER.test(rest)) {
          setArg(ch, rest, arg);
          attached = true;
          break;
        }
        setArg(ch, strings.has(ch) ? '' : true, arg);
      }

      if (!attached) {
        const key = body[body.length - 1];
        if (hasNext && next !== '' && !isOptionWord(next) && !isBoolish(key)) {
          setArg(key, next, arg);
          i++;
        } else if (hasNext && (next === 'true' || next === 'false')) {
          setArg(key, next === 'true', arg);
          i++;
        } else {
          setArg(key, strings.has(key) ? '' : true, arg);
        }
      }
    } else {
      // Loose word. With stopEarly, the rest is kept as text and reading stops.
      acceptLoose(arg);
      if (stopEarly) {
        for (let k = i + 1; k < pre.length; k++) argv._.push(pre[k]);
        break;
      }
    }
  }

  // Defaults fill in only what was not typed. They are used as given.
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined || hasKeyPath(name)) continue;
    setValue(name, value, true);
    for (const other of aliasesOf(name)) {
      if (!hasKeyPath(other)) setValue(other, value, true);
    }
  }

  if (dashDashOn) {
    argv['--'] = tail;
  } else {
    for (const word of tail) argv._.push(word);
  }

  return argv;
}
```