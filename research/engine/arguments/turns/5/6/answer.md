```js
// argv.js: turn the words typed after a command into an options object.
// Node.js built-ins only. Interpretation notes are in comments where the
// definition left room for a choice.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/; // small e only
const HEX_RE = /^0[xX][0-9a-fA-F]+$/; // unsigned hex only
const OPTION_WORD_RE = /^--?[^-]/; // reads as an option, so never a value
const ENDS_IN_NUMBER_RE = /\d\.?$/; // "5", "b5", "b5."
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const isLetter = (ch) => /[A-Za-z]/.test(ch);
// As specified, only a-z, 0-9 and underscore are not punctuation in a single-dash group.
const isPunct = (ch) => !/[a-z0-9_]/.test(ch);
const toNames = (x) =>
  (x == null || typeof x === 'boolean' ? [] : [].concat(x))
    .filter((v) => v != null && v !== '')
    .map(String);

export default function parse(args, opts) {
  const options = opts ?? {};
  const words = Array.from(args ?? [], String);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBools = options.boolean === true;
  const boolNames = allBools ? [] : toNames(options.boolean);
  const stringNames = toNames(options.string);
  const defaults = options.default ?? {};

  // alias: name -> the names it is listed with
  const aliasMap = new Map();
  if (options.alias) {
    for (const [key, value] of Object.entries(options.alias)) {
      aliasMap.set(key, toNames(value));
    }
  }

  // Every name that shares a value with `name`. Aliases do not chain.
  // A name with its own entry uses that entry. Otherwise the last option
  // that lists it decides, so a shared alias goes to the later option.
  const group = (name) => {
    const names = new Set([name]);
    if (aliasMap.has(name)) {
      for (const n of aliasMap.get(name)) names.add(n);
    } else {
      let owner;
      for (const [key, list] of aliasMap) {
        if (list.includes(name)) owner = key;
      }
      if (owner !== undefined) {
        names.add(owner);
        for (const n of aliasMap.get(owner)) names.add(n);
      }
    }
    return [...names];
  };

  const bools = new Set(boolNames);
  const strings = new Set();
  for (const name of stringNames) {
    for (const n of group(name)) strings.add(n);
  }
  // Names that make an option known. Defaults alone do not count.
  const declared = new Set([
    ...stringNames,
    ...boolNames,
    ...aliasMap.keys(),
    ...[...aliasMap.values()].flat(),
  ]);

  const boolish = (name) => group(name).some((n) => bools.has(n));
  const flagValue = (name) => (strings.has(name) ? '' : true);
  const forbidden = (name) => name.split('.').some((seg) => FORBIDDEN_SEGMENTS.has(seg));

  const argv = { _: [] };

  // Store a value at a (possibly dotted) name, collecting repeats.
  function store(name, value) {
    if (forbidden(name)) return;
    if (name === '_') {
      argv._.push(value);
      return;
    }
    const keys = name.split('.');
    let node = argv;
    for (const key of keys.slice(0, -1)) {
      if (!hasOwn(node, key)) {
        node[key] = {};
      } else if (!isPlainObject(node[key])) {
        throw new TypeError(`Cannot set "${name}": "${key}" already holds a plain value`);
      }
      node = node[key];
    }
    const leaf = keys[keys.length - 1];
    const current = hasOwn(node, leaf) ? node[leaf] : undefined;
    if (current === undefined || typeof current === 'boolean' || bools.has(name)) {
      node[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[leaf] = [current, value];
    }
  }

  // Overwrite a value. Used for starting values of boolean options.
  function put(name, value) {
    if (forbidden(name) || name === '_') return;
    const keys = name.split('.');
    let node = argv;
    for (const key of keys.slice(0, -1)) {
      if (!hasOwn(node, key)) node[key] = {};
      else if (!isPlainObject(node[key])) return;
      node = node[key];
    }
    node[keys[keys.length - 1]] = value;
  }

  function isSet(name) {
    let node = argv;
    for (const key of name.split('.')) {
      if (node === null || typeof node !== 'object' || !hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  // Store a typed value under a name and every name it shares.
  // Text becomes a number unless that name is a string option.
  function assign(name, value) {
    for (const member of group(name)) {
      const typed =
        typeof value === 'string' && !strings.has(member) && isNumeric(value)
          ? Number(value)
          : value;
      store(member, typed);
    }
  }

  // Set an option, first giving `unknown` the chance to reject it.
  function setOpt(name, value, word, exempt = false) {
    if (forbidden(name)) return;
    if (!exempt && !declared.has(name) && unknown && unknown(word) === false) return;
    assign(name, value);
  }

  // Starting values for boolean options. The last listed name wins.
  // A text default becomes a number if it looks like one.
  const boolStart = (v) => (typeof v === 'string' && isNumeric(v) ? Number(v) : v);
  for (const name of boolNames) {
    const start = hasOwn(defaults, name) ? boolStart(defaults[name]) : false;
    for (const member of group(name)) put(member, start);
  }

  // The first "--" splits off the words that are kept as text.
  const dashAt = words.indexOf('--');
  const body = dashAt === -1 ? words : words.slice(0, dashAt);
  const tail = dashAt === -1 ? [] : words.slice(dashAt + 1);

  for (let i = 0; i < body.length; i++) {
    const word = body[i];
    const next = body[i + 1];

    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      if (eq > 2) {
        // --name=value. A boolean option is true unless the value is exactly "false".
        const name = word.slice(2, eq);
        const raw = word.slice(eq + 1);
        setOpt(name, bools.has(name) ? raw !== 'false' : raw, word);
      } else if (word.startsWith('--no-') && word.length > 5) {
        // --no-name never takes the next word.
        setOpt(word.slice(5), false, word, allBools);
      } else {
        // --name, optionally followed by a value.
        const name = word.slice(2);
        if (next !== undefined && !OPTION_WORD_RE.test(next) && !allBools && !boolish(name)) {
          setOpt(name, next, word, allBools);
          i++;
        } else if (next === 'true' || next === 'false') {
          setOpt(name, next === 'true', word, allBools);
          i++;
        } else {
          setOpt(name, flagValue(name), word, allBools);
        }
      }
    } else if (word.length > 1 && word[0] === '-') {
      // A group of single-dash letters, each an option of its own.
      const chars = Array.from(word.slice(1));
      for (let j = 0; j < chars.length; j++) {
        const ch = chars[j];
        const after = chars.slice(j + 1);

        if (after.length === 0) {
          // Only the last option may take the next word.
          if (next !== undefined && next !== '' && !OPTION_WORD_RE.test(next) && !boolish(ch)) {
            setOpt(ch, next, word);
            i++;
          } else if (next === 'true' || next === 'false') {
            setOpt(ch, next === 'true', word);
            i++;
          } else {
            setOpt(ch, flagValue(ch), word);
          }
          break;
        }

        const rest = after.join('');

        if (after.length === 1 && isPunct(after[0])) {
          // A lone trailing punctuation character is an option of its own.
          // A final "-" is the value of the letter before it, and "=" gives empty text.
          const p = after[0];
          if (p === '-') {
            setOpt(ch, '-', word);
          } else if (p === '=') {
            setOpt(ch, '', word);
          } else {
            setOpt(ch, flagValue(ch), word);
            setOpt(p, flagValue(p), word);
          }
          break;
        }

        if (isPunct(after[0])) {
          // The rest is the value. A letter drops one leading "=".
          setOpt(ch, isLetter(ch) && after[0] === '=' ? rest.slice(1) : rest, word);
          break;
        }

        if (isLetter(ch) && ENDS_IN_NUMBER_RE.test(rest)) {
          setOpt(ch, rest, word);
          break;
        }

        setOpt(ch, flagValue(ch), word);
      }
    } else {
      // A loose word.
      if (!unknown || unknown(word) !== false) {
        argv._.push(strings.has('_') || !isNumeric(word) ? word : Number(word));
      }
      if (options.stopEarly) {
        argv._.push(...body.slice(i + 1)); // untouched text
        break;
      }
    }
  }

  // Defaults fill in only names that were not set. Boolean defaults count
  // only under the name listed in `boolean`. Aliases of booleans are ignored.
  const boolAliases = new Set();
  for (const name of boolNames) {
    for (const n of group(name)) {
      if (!bools.has(n)) boolAliases.add(n);
    }
  }
  for (const key of Object.keys(defaults)) {
    if (bools.has(key) || boolAliases.has(key)) continue;
    for (const member of group(key)) {
      if (!isSet(member)) store(member, defaults[key]);
    }
  }

  if (options['--']) {
    argv['--'] = tail;
  } else {
    argv._.push(...tail);
  }

  return argv;
}
```