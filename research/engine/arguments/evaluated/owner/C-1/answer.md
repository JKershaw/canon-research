```javascript
// Command-line argument parser (minimist-style). Node.js built-ins only.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const getOwn = (obj, key) => (hasOwn(obj, key) ? obj[key] : undefined);
const isObject = (value) => value !== null && typeof value === 'object';
const isUnsafeKey = (key) => key === '__proto__' || key === 'constructor';

const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const looksNumeric = (text) => DECIMAL.test(text) || HEX.test(text);

// Turns a name or list of names into an array of strings.
// Booleans and absent values give an empty list.
const toNameList = (value) => {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return [].concat(value).map(String);
};

export default function parse(args, opts) {
  const words = Array.isArray(args) ? args.map(String) : [];
  const options = opts || {};
  const defaults = options.default || {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const dashDash = Boolean(options['--']);
  const allBooleans = options.boolean === true;

  // Alias groups. Each entry's names set each other. When a name appears in
  // several entries, the last entry that mentions it decides its partners.
  // Duplicates are kept, so a name listed as its own alias gets each value twice.
  const aliasOf = new Map();
  const aliasSource = options.alias || {};
  for (const key of Object.keys(aliasSource)) {
    const group = [key, ...toNameList(aliasSource[key])];
    group.forEach((name, position) => {
      aliasOf.set(name, group.filter((_name, index) => index !== position));
    });
  }
  const partnersOf = (name) => aliasOf.get(name) || [];

  const strings = new Set();
  const bools = new Set();
  const boolListed = new Set(); // names exactly as written in `boolean`

  const addWithPartners = (set, name) => {
    set.add(name);
    for (const partner of partnersOf(name)) set.add(partner);
  };

  for (const name of toNameList(options.string)) addWithPartners(strings, name);

  const booleanNames = allBooleans ? [] : toNameList(options.boolean);
  for (const name of booleanNames) {
    boolListed.add(name);
    addWithPartners(bools, name);
  }

  const argv = { _: [] };
  if (dashDash) argv['--'] = [];

  // Numbers are produced unless the name is a string option.
  const coerce = (text, name) =>
    strings.has(name) || !looksNumeric(text) ? text : Number(text);

  // Starting value of a boolean option taken from its default.
  const startValue = (name, value) => {
    if (strings.has(name)) return value;
    if (typeof value === 'string' && looksNumeric(value)) return Number(value);
    if (Array.isArray(value) && value.length === 1) {
      const [only] = value;
      if (typeof only === 'number') return only;
      if (typeof only === 'string' && looksNumeric(only)) return Number(only);
    }
    return value;
  };

  // Value for a flag given without any value.
  const noValue = (name) => (strings.has(name) ? '' : true);

  // Long options: may be boolean through the boolean list or boolean: true.
  const isBoolLong = (name) => allBooleans || bools.has(name);

  // Whether a following word can be taken as a value.
  const takesWord = (word) =>
    word !== undefined && word !== '--' && !/^-{1,2}[^-]/.test(word);

  // Stores a value at a possibly dotted name, collecting repeats.
  // Returns nothing; silently skips unsafe or non-object paths.
  const addValue = (name, value) => {
    const parts = name.split('.');
    const leaf = parts.pop();
    let node = argv;
    for (const part of parts) {
      if (isUnsafeKey(part)) return;
      if (getOwn(node, part) === undefined) node[part] = {};
      node = node[part];
      if (!isObject(node)) return;
    }
    if (isUnsafeKey(leaf)) return;

    const current = getOwn(node, leaf);
    if (current === undefined || typeof current === 'boolean' || bools.has(leaf)) {
      node[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[leaf] = [current, value];
    }
  };

  // Reads a value at a possibly dotted name, or undefined if absent.
  const getPath = (name) => {
    let node = argv;
    for (const part of name.split('.')) {
      if (isUnsafeKey(part) || !isObject(node)) return undefined;
      node = getOwn(node, part);
      if (node === undefined) return undefined;
    }
    return node;
  };

  // Like addValue, but the name `_` adds to the positional list.
  const put = (name, value) => {
    if (name === '_') argv._.push(value);
    else addValue(name, value);
  };

  const argDefined = (key, arg) =>
    (allBooleans && /^--[^=]+$/.test(arg)) ||
    strings.has(key) ||
    bools.has(key) ||
    aliasOf.has(key);

  // Sets an option and all of its partners, unless `unknown` rejects it.
  const setArg = (key, value, arg) => {
    if (unknown && !argDefined(key, arg) && unknown(arg) === false) return;
    put(key, value);
    for (const partner of partnersOf(key)) put(partner, value);
  };

  const pushWords = (target, list) => {
    for (const word of list) target.push(word);
  };
  const pushRest = (list) => pushWords(dashDash ? argv['--'] : argv._, list);

  // Starting values for boolean options and their aliases.
  for (const name of booleanNames) {
    const start =
      getOwn(defaults, name) !== undefined ? startValue(name, defaults[name]) : false;
    for (const target of [name, ...partnersOf(name)]) {
      if (target !== '_') addValue(target, start);
    }
  }

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    // Terminator: everything after it is positional and unparsed.
    if (arg === '--') {
      pushRest(words.slice(i + 1));
      break;
    }

    const eq = /^--([^=]+)=([\s\S]*)$/.exec(arg);
    if (eq) {
      const [, name, text] = eq;
      const value = boolListed.has(name) ? text !== 'false' : coerce(text, name);
      setArg(name, value, arg);
    } else if (/^--no-[\s\S]/.test(arg)) {
      setArg(arg.slice(5), false, arg);
    } else if (arg.startsWith('--')) {
      const name = arg.slice(2);
      if (isBoolLong(name)) {
        if (next === 'true' || next === 'false') {
          setArg(name, next === 'true', arg);
          i++;
        } else {
          setArg(name, noValue(name), arg);
        }
      } else if (takesWord(next)) {
        setArg(name, coerce(next, name), arg);
        i++;
      } else {
        setArg(name, noValue(name), arg);
      }
    } else if (/^-[^-]/.test(arg)) {
      // Single-dash group: each character is an option.
      const group = arg.slice(1);
      for (let j = 0; j < group.length; j++) {
        const letter = group[j];
        const rest = group.slice(j + 1);
        const isLetter = /[A-Za-z]/.test(letter);

        if (isLetter && rest.startsWith('=')) {
          setArg(letter, coerce(rest.slice(1), letter), arg);
          break;
        }
        if (isLetter && /\d\.?$/.test(rest)) {
          setArg(letter, coerce(rest, letter), arg);
          break;
        }
        if (rest === '-' || (rest.length > 1 && !/^[A-Za-z0-9_]/.test(rest))) {
          setArg(letter, coerce(rest, letter), arg);
          break;
        }
        if (j < group.length - 1) {
          setArg(letter, noValue(letter), arg);
          continue;
        }

        // Last character: may take the next word.
        if (bools.has(letter)) {
          if (next === 'true' || next === 'false') {
            setArg(letter, next === 'true', arg);
            i++;
          } else {
            setArg(letter, noValue(letter), arg);
          }
        } else if (next !== undefined && next !== '' && takesWord(next)) {
          setArg(letter, coerce(next, letter), arg);
          i++;
        } else {
          setArg(letter, noValue(letter), arg);
        }
      }
    } else {
      // Ordinary word.
      if (!unknown || unknown(arg) !== false) argv._.push(coerce(arg, '_'));

      if (stopEarly) {
        const remaining = words.slice(i + 1);
        const dd = remaining.indexOf('--');
        if (dd === -1) {
          pushWords(argv._, remaining);
        } else {
          pushWords(argv._, remaining.slice(0, dd));
          pushRest(remaining.slice(dd + 1));
        }
        break;
      }
    }
  }

  // Defaults fill in only where nothing was set, then reach the aliases.
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined || getPath(name) !== undefined) continue;
    addValue(name, value);
    for (const partner of partnersOf(name)) put(partner, value);
  }

  return argv;
}
```