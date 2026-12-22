```javascript
// argv.mjs: turns the words typed after a command into an options object.
//
// Choices where the rules are silent:
//  - Words after "--" stay as text (no number conversion), whether or not stopEarly is on.
//  - `unknown` gets the whole word as typed, once per undeclared option in a group.
//    It is not consulted for words that stopEarly leaves untouched.
//  - A name that passes through "__proto__" or "constructor" is dropped along with its
//    value, so the value cannot leak into `_`. Top-level "_" and "--" are reserved for
//    the output arrays.
//  - A dotted option whose path runs through a scalar replaces that scalar; later input wins.
//  - A number that overflows to Infinity stays as text.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX_RE = /^0x[0-9a-f]+$/i;
const PUNCTUATION_START_RE = /^[\p{P}\p{S}]/u;
const DIGIT_END_RE = /\d$/;
const RESERVED = new Set(['_', '--']);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asNames = (value) => {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).filter((item) => typeof item === 'string');
};

const isForbidden = (path) => {
  const segments = path.split('.');
  return (
    RESERVED.has(segments[0]) ||
    segments.some((segment) => segment === '__proto__' || segment === 'constructor')
  );
};

const looksNumeric = (text) => NUMBER_RE.test(text) || HEX_RE.test(text);

const coerce = (text) => {
  if (!looksNumeric(text)) return text;
  const n = Number(text);
  return Number.isFinite(n) ? n : text;
};

// A word that starts with a dash and has more after it is always an option.
const isOptionWord = (word) => word.length > 1 && word[0] === '-';

// Text value for a option whose value came from typed text (after "=" or a letter group).
const textValue = (kind, raw) => {
  if (kind === 'string') return raw;
  if (kind === 'boolean') return raw !== 'false';
  return coerce(raw);
};

const cloneDefault = (value) =>
  value !== null && typeof value === 'object' ? structuredClone(value) : value;

export default function parse(args, opts) {
  const words = Array.isArray(args) ? args.map(String) : [];
  const config = opts ?? {};

  const stringNames = new Set(asNames(config.string));
  const booleanNames = new Set(asNames(config.boolean));
  const booleanAll = config.boolean === true;
  const stopEarly = config.stopEarly === true;
  const wantDashDash = config['--'] === true;
  const unknown = typeof config.unknown === 'function' ? config.unknown : null;

  // Alias graph: every name in a connected chain of aliases shares one value.
  const links = new Map();
  const connect = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  if (isPlainObject(config.alias)) {
    for (const [name, targets] of Object.entries(config.alias)) {
      if (!links.has(name)) links.set(name, new Set());
      for (const target of asNames(targets)) connect(name, target);
    }
  }

  const groupCache = new Map();
  function groupOf(name) {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length > 0) {
      for (const next of links.get(stack.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    const group = [...seen].filter((member) => !isForbidden(member));
    groupCache.set(name, group);
    return group;
  }

  function kindOf(name) {
    const group = groupOf(name);
    if (group.some((member) => stringNames.has(member))) return 'string';
    if (group.some((member) => booleanNames.has(member))) return 'boolean';
    return 'plain';
  }

  // Declared names are known; defaults alone do not make a name known.
  function isDeclared(name) {
    return links.has(name) || stringNames.has(name) || booleanNames.has(name);
  }

  // Kind of a bare "--name" option, where boolean: true applies to plain names.
  function bareKind(name) {
    if (isForbidden(name)) return 'plain';
    const kind = kindOf(name);
    return kind === 'plain' && booleanAll ? 'boolean' : kind;
  }

  const result = {};
  const touched = new Set();

  function ensureParent(segments) {
    let node = result;
    for (let i = 0; i < segments.length - 1; i++) {
      const key = segments[i];
      if (!hasOwn(node, key) || !isPlainObject(node[key])) node[key] = {};
      node = node[key];
    }
    return node;
  }

  function setDefault(path, value) {
    const segments = path.split('.');
    ensureParent(segments)[segments[segments.length - 1]] = value;
  }

  // Stores a value from the command line. The first value replaces any default,
  // later values collect into an array, and boolean-style values replace.
  function store(name, value, isBoolean) {
    for (const path of groupOf(name)) {
      const segments = path.split('.');
      const parent = ensureParent(segments);
      const key = segments[segments.length - 1];
      const current = hasOwn(parent, key) ? parent[key] : undefined;
      const first = !touched.has(path);
      touched.add(path);

      if (
        first ||
        current === undefined ||
        isBoolean ||
        typeof current === 'boolean' ||
        isPlainObject(current)
      ) {
        parent[key] = value;
      } else if (Array.isArray(current)) {
        current.push(value);
      } else {
        parent[key] = [current, value];
      }
    }
  }

  // Keeps declared names. Undeclared names go past `unknown`; a false return drops them.
  function keep(name, word) {
    if (isDeclared(name) || !unknown) return true;
    return unknown(word) !== false;
  }

  const takesNext = (index) => {
    const word = words[index];
    return word !== undefined && !isOptionWord(word);
  };

  // The value a bare option (no "=") takes from the word at `index`.
  function bareValue(kind, index) {
    const next = words[index];
    if (kind === 'boolean') {
      if (next === 'true' || next === 'false') return { value: next === 'true', used: true };
      return { value: true, used: false };
    }
    if (kind === 'string') {
      return takesNext(index) ? { value: next, used: true } : { value: '', used: false };
    }
    return takesNext(index)
      ? { value: coerce(next), used: true }
      : { value: true, used: false };
  }

  function readLong(index) {
    const word = words[index];
    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      if (!isForbidden(name) && keep(name, word)) {
        const kind = kindOf(name);
        store(name, textValue(kind, body.slice(eq + 1)), kind === 'boolean');
      }
      return index + 1;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      if (!isForbidden(name) && keep(name, word)) store(name, false, true);
      return index + 1;
    }

    const name = body;
    const kind = bareKind(name);
    const { value, used } = bareValue(kind, index + 1);
    if (!isForbidden(name) && keep(name, word)) store(name, value, kind === 'boolean');
    return used ? index + 2 : index + 1;
  }

  function readShort(index) {
    const word = words[index];
    const letters = Array.from(word.slice(1));

    for (let k = 0; k < letters.length; k++) {
      const name = letters[k];
      const rest = letters.slice(k + 1).join('');
      const kind = kindOf(name);

      // The rest of the group is this letter's value when it starts with punctuation
      // or ends in a digit. A leading "=" is dropped.
      if (rest !== '' && (PUNCTUATION_START_RE.test(rest) || DIGIT_END_RE.test(rest))) {
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        if (keep(name, word)) store(name, textValue(kind, raw), kind === 'boolean');
        return index + 1;
      }

      if (k === letters.length - 1) {
        const { value, used } = bareValue(kind, index + 1);
        if (keep(name, word)) store(name, value, kind === 'boolean');
        return used ? index + 2 : index + 1;
      }

      if (keep(name, word)) store(name, kind === 'string' ? '' : true, kind === 'boolean');
    }

    return index + 1;
  }

  // Apply defaults first, then user input overrides them.
  if (isPlainObject(config.default)) {
    for (const [name, value] of Object.entries(config.default)) {
      for (const path of groupOf(name)) setDefault(path, cloneDefault(value));
    }
  }

  const positional = [];
  const dashDash = [];

  let index = 0;
  let stoppedByLoose = false;
  while (index < words.length) {
    const word = words[index];
    if (word === '--') break;
    if (word.startsWith('--')) {
      index = readLong(index);
      continue;
    }
    if (isOptionWord(word)) {
      index = readShort(index);
      continue;
    }
    // Loose word.
    if (!unknown || unknown(word) !== false) positional.push(coerce(word));
    index += 1;
    if (stopEarly) {
      stoppedByLoose = true;
      break;
    }
  }

  // Tail: text only, never parsed as options.
  let cursor = index;
  if (stoppedByLoose) {
    while (cursor < words.length && words[cursor] !== '--') positional.push(words[cursor++]);
  }
  if (cursor < words.length) cursor += 1; // drop the first "--"
  const sink = wantDashDash ? dashDash : positional;
  while (cursor < words.length) sink.push(words[cursor++]);

  result._ = positional;
  if (wantDashDash) result['--'] = dashDash;
  return result;
}
```