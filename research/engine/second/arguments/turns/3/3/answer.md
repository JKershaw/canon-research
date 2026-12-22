```javascript
/**
 * Minimist-style command-line argument parser.
 *
 *   parse(['-x', '1', '--name=ada', '--no-color', 'file'], {
 *     alias: { n: 'name' }, boolean: ['color'], default: { level: 2 },
 *   });
 */

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);

// One or two dashes followed by a non-dash: an option, so never taken as a value.
const OPTION_LIKE_RE = /^(?:-|--)[^-]/;
const LONG_EQ_RE = /^--([^=]+)=([\s\S]*)$/;
const LONG_NO_RE = /^--no-.+$/;
const ENDS_IN_DIGIT_RE = /\d\.?$/;
const ALPHA_RE = /^[A-Za-z]$/;
const STARTS_WITH_WORD_CHAR_RE = /^[A-Za-z0-9_]/;

const toList = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : []);

function getPath(root, name) {
  let node = root;
  for (const part of name.split('.')) {
    if (node === null || typeof node !== 'object' || !hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

export default function parse(args = [], opts = {}) {
  const options = opts ?? {};
  const allBools = options.boolean === true;
  const boolNames = new Set(allBools ? [] : toList(options.boolean));
  const stringNames = new Set(toList(options.string));
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = options.stopEarly === true;
  const keepDashDash = options['--'] === true;

  // Alias groups. Setting a name also sets the other names from the last entry that mentions it.
  // A name listed as its own alias keeps one copy of itself, so it is set twice.
  const aliasOf = new Map();
  const groups = [];
  for (const [key, value] of Object.entries(options.alias ?? {})) {
    const group = [key, ...toList(value)];
    groups.push(group);
    for (const name of new Set(group)) {
      const others = [...group];
      others.splice(others.indexOf(name), 1);
      aliasOf.set(name, others);
    }
  }

  // Boolean-like and string-like names, including aliases of such names.
  const boolish = new Set(boolNames);
  const stringish = new Set(stringNames);
  for (const group of groups) {
    if (group.some((n) => boolNames.has(n))) group.forEach((n) => boolish.add(n));
    if (group.some((n) => stringNames.has(n))) group.forEach((n) => stringish.add(n));
  }

  const isKnown = (name) => boolNames.has(name) || stringNames.has(name) || aliasOf.has(name);

  const argv = { _: [] };

  const coerce = (name, raw) =>
    typeof raw === 'string' && !stringish.has(name) && isNumeric(raw) ? Number(raw) : raw;

  // Write one value under a (possibly dotted) name.
  function store(name, value) {
    if (name === '_') {
      argv._.push(value);
      return;
    }
    const path = name.split('.');
    // Dotted names through __proto__ or constructor are ignored.
    if (path.length > 1 && path.some((p) => p === '__proto__' || p === 'constructor')) return;
    // A whole name that is built into every object is an error.
    if (path.length === 1 && name in Object.prototype) {
      throw new Error(`Option name "${name}" is reserved`);
    }

    let node = argv;
    for (let k = 0; k < path.length - 1; k++) {
      const key = path[k];
      if (!hasOwn(node, key) || node[key] === undefined) node[key] = {};
      const child = node[key];
      if (child === null || typeof child !== 'object' || Array.isArray(child)) {
        throw new Error(
          `Cannot set "${name}": "${path.slice(0, k + 1).join('.')}" already holds a non-object value`,
        );
      }
      node = child;
    }

    const leaf = path[path.length - 1];
    const current = hasOwn(node, leaf) ? node[leaf] : undefined;
    if (current === undefined || typeof current === 'boolean' || boolNames.has(name)) {
      node[leaf] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      node[leaf] = [current, value];
    }
  }

  // Set an option and all of its aliases. Returns nothing; unknown may veto it.
  function setOption(name, raw, word) {
    const exempt = allBools && /^--[^=]+$/.test(word);
    if (unknown && !exempt && !isKnown(name) && unknown(word) === false) return;
    store(name, coerce(name, raw));
    for (const alias of aliasOf.get(name) ?? []) store(alias, coerce(alias, raw));
  }

  // Ordinary words are the words that are neither options nor option values.
  function ordinary(word) {
    if (unknown && unknown(word) === false) return;
    argv._.push(coerce('_', word));
  }

  // Booleans that were not given are false, unless a default covers them.
  if (!allBools) {
    for (const name of boolNames) {
      if (name === '_' || hasOwn(defaults, name)) continue;
      for (const n of [name, ...(aliasOf.get(name) ?? [])]) {
        if (n !== '_') store(n, false);
      }
    }
  }

  const tail = [];
  let terminated = false;
  let stopped = false;

  for (let i = 0; i < args.length; i++) {
    const word = String(args[i]);
    const next = i + 1 < args.length ? String(args[i + 1]) : undefined;
    const canTakeNext = next !== undefined && next !== '--' && !OPTION_LIKE_RE.test(next);

    if (terminated) {
      tail.push(word);
      continue;
    }
    if (word === '--') {
      terminated = true;
      continue;
    }
    if (stopped) {
      argv._.push(word);
      continue;
    }

    if (word.startsWith('--')) {
      if (word.startsWith('--=') && word.indexOf('=', 3) !== -1) {
        throw new Error(`Malformed option "${word}"`);
      }

      const eq = LONG_EQ_RE.exec(word);
      if (eq) {
        const [, name, text] = eq;
        setOption(name, boolNames.has(name) ? text !== 'false' : text, word);
      } else if (LONG_NO_RE.test(word)) {
        setOption(word.slice(5), false, word);
      } else {
        const name = word.slice(2);
        if (allBools || boolish.has(name)) {
          if (next === 'true' || next === 'false') {
            setOption(name, next === 'true', word);
            i++;
          } else {
            setOption(name, true, word);
          }
        } else if (canTakeNext) {
          setOption(name, next, word);
          i++;
        } else {
          setOption(name, stringish.has(name) ? '' : true, word);
        }
      }
    } else if (word.startsWith('-') && word.length > 1) {
      const letters = word.slice(1);
      for (let j = 0; j < letters.length; j++) {
        const ch = letters[j];
        const rest = letters.slice(j + 1);

        // A letter takes the rest when the rest starts with "=" (dropped) or ends in a digit,
        // optionally followed by a dot. Any character takes the rest when the rest is "-" or is
        // longer than one character and does not start with a letter, digit or underscore.
        if (rest.length > 0) {
          let value = null;
          let eqForm = false;
          if (ALPHA_RE.test(ch) && rest[0] === '=') {
            value = rest.slice(1);
            eqForm = true;
          } else if (ALPHA_RE.test(ch) && ENDS_IN_DIGIT_RE.test(rest)) {
            value = rest;
          } else if (rest === '-' || (rest.length > 1 && !STARTS_WITH_WORD_CHAR_RE.test(rest))) {
            value = rest;
          }
          if (value !== null) {
            setOption(ch, eqForm && boolNames.has(ch) ? value !== 'false' : value, word);
            break;
          }
        }

        // Letters before the last one are plain flags.
        if (j < letters.length - 1) {
          setOption(ch, stringish.has(ch) ? '' : true, word);
          continue;
        }

        // The last letter may take the next word, but never an empty one.
        const takesNext = canTakeNext && next !== '';
        if (boolish.has(ch)) {
          if (takesNext && (next === 'true' || next === 'false')) {
            setOption(ch, next === 'true', word);
            i++;
          } else {
            setOption(ch, true, word);
          }
        } else if (takesNext) {
          setOption(ch, next, word);
          i++;
        } else {
          setOption(ch, stringish.has(ch) ? '' : true, word);
        }
      }
    } else {
      // Ordinary word, including a lone "-".
      ordinary(word);
      if (stopEarly) stopped = true;
    }
  }

  if (keepDashDash) argv['--'] = tail;
  else argv._.push(...tail);

  // Defaults fill in only names that are still empty, and they are used unchanged.
  for (const [key, value] of Object.entries(defaults)) {
    for (const name of [key, ...(aliasOf.get(key) ?? [])]) {
      if (name !== '_' && getPath(argv, name) === undefined) store(name, value);
    }
  }

  return argv;
}
```

Where the spec left room, I chose the following:

- `unknown` receives each ordinary word as typed, a string, even when the word is later converted to a number.
- A dotted name whose parent already holds an array throws, as it does for a primitive.
- A boolean option named with `=` is compared against the exact listed name only, as the spec says. An alias of a boolean does not get this treatment.