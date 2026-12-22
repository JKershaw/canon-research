```javascript
/**
 * Command-line argument parser.
 *
 *   parse(args, opts) -> { _: [...], ...options }
 *
 * Choices made where the definition left room:
 *  - A lone "-" is an ordinary word. "--" is the terminator and is never a value.
 *  - "--no-x=..." is not a negation. Only "--no-x" is.
 *  - A name listed as both boolean and string behaves as boolean.
 *  - A non-object parent on a dotted path is replaced by an object.
 *  - Options named "_" or "--" cannot overwrite the positional or terminator list.
 *  - Options with unsafe dotted names are dropped, but still consume the value
 *    they took, so the rest of the parse stays aligned.
 *  - Options that were not given and have no default are absent, except
 *    boolean options, which are false.
 */

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

function toList(value) {
  if (value == null) return [];
  return (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string');
}

function maybeNumber(text) {
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

// "-5", "-x" and "--y" are option-like. A lone "-" is not, and neither is "".
// "--" is option-like too, so it is never taken as a value.
function isOptionLike(word) {
  return word.length > 1 && word[0] === '-';
}

// Stores value at a dotted path, creating nested objects as needed.
function setPath(target, dottedName, value) {
  const parts = dottedName.split('.');
  if (parts.some((p) => UNSAFE_SEGMENTS.has(p))) return;
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    let child = hasOwn(node, part) ? node[part] : undefined;
    if (child === null || typeof child !== 'object' || Array.isArray(child)) {
      child = {};
      node[part] = child;
    }
    node = child;
  }
  node[parts[parts.length - 1]] = value;
}

export default function parse(args = [], opts = {}) {
  opts = opts ?? {};
  const words = Array.from(args ?? [], (a) => String(a));
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = Boolean(opts.stopEarly);
  const collectTerminated = Boolean(opts['--']);
  const allBoolean = opts.boolean === true;

  const booleanNames = allBoolean ? [] : toList(opts.boolean);
  const stringNames = toList(opts.string);
  const booleanSet = new Set(booleanNames);
  const stringSet = new Set(stringNames);

  // ---- alias groups -------------------------------------------------------
  // Names joined by an alias form one group. The group is a single option:
  // setting any member sets all of them.
  const links = new Map();
  const addLink = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  const aliasObj = opts.alias ?? {};
  for (const name of Object.keys(aliasObj)) {
    for (const target of toList(aliasObj[name])) addLink(name, target);
  }

  const groups = new Map(); // name -> { names }
  const visited = new Set();
  for (const start of links.keys()) {
    if (visited.has(start)) continue;
    const names = [];
    const queue = [start];
    visited.add(start);
    while (queue.length > 0) {
      const name = queue.shift();
      names.push(name);
      for (const next of links.get(name)) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    names.sort();
    const group = { names };
    for (const name of names) groups.set(name, group);
  }
  const aliasNames = new Set(links.keys());

  const groupOf = (name) => {
    let group = groups.get(name);
    if (!group) {
      group = { names: [name] };
      groups.set(name, group);
    }
    return group;
  };

  const booleanGroups = new Set(booleanNames.map((n) => groupOf(n)));
  const stringGroups = new Set(stringNames.map((n) => groupOf(n)));

  const isBoolean = (name) => booleanGroups.has(groupOf(name));
  const isString = (name) => stringGroups.has(groupOf(name));
  const isKnown = (name) =>
    aliasNames.has(name) || stringSet.has(name) || booleanSet.has(name);

  // Value of an option that was given no text. Boolean wins over string here.
  const noValue = (name) => (isString(name) && !isBoolean(name) ? '' : true);

  // Value of an option given text with "=" or attached to a single-dash letter.
  // Only the exact name listed in boolean gets the boolean conversion.
  const valueFromText = (name, text) => {
    if (booleanSet.has(name)) return text !== 'false';
    if (isString(name)) return text;
    return maybeNumber(text);
  };

  // Collected values. Keyed by group object.
  const given = new Map();
  const assign = (name, value) => {
    if (name === '') return;
    const group = groupOf(name);
    if (!given.has(group)) {
      given.set(group, value);
      return;
    }
    const current = given.get(group);
    if (booleanGroups.has(group) || typeof current === 'boolean') {
      given.set(group, value);
    } else if (Array.isArray(current)) {
      given.set(group, [...current, value]);
    } else {
      given.set(group, [current, value]);
    }
  };

  // Returns false when `unknown` asks for the word or option to be dropped.
  const keep = (token, known = false) =>
    known || !unknown || unknown(token) !== false;

  // ---- main loop ----------------------------------------------------------
  const positional = [];
  const terminated = [];
  let afterTerminator = false;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (afterTerminator) {
      terminated.push(word);
      continue;
    }
    if (word === '--') {
      afterTerminator = true;
      continue;
    }

    // Ordinary word. A lone "-" counts as one.
    if (word.length < 2 || word[0] !== '-') {
      if (keep(word)) positional.push(stringSet.has('_') ? word : maybeNumber(word));
      if (stopEarly) {
        for (let j = i + 1; j < words.length; j++) positional.push(words[j]);
        break;
      }
      continue;
    }

    // Long option: --name, --name=value, --no-name
    if (word[1] === '-') {
      const body = word.slice(2);
      const eq = body.indexOf('=');

      if (eq !== -1) {
        const name = body.slice(0, eq);
        const value = valueFromText(name, body.slice(eq + 1));
        if (keep(word, isKnown(name))) assign(name, value);
      } else if (body.length > 3 && body.startsWith('no-')) {
        const name = body.slice(3);
        if (keep(word, isKnown(name) || allBoolean)) assign(name, false);
      } else {
        const name = body;
        const next = words[i + 1];
        const canTake = next !== undefined && !isOptionLike(next);
        let value;
        if (allBoolean || isBoolean(name)) {
          if (canTake && (next === 'true' || next === 'false')) {
            value = next === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (canTake) {
          value = isString(name) ? next : maybeNumber(next);
          i++;
        } else {
          value = noValue(name);
        }
        if (keep(word, isKnown(name) || allBoolean)) assign(name, value);
      }
      continue;
    }

    // Single-dash group: -abc, -n5, -a=1, -a/b
    const letters = word.slice(1);
    for (let j = 0; j < letters.length; j++) {
      const letter = letters[j];
      const rest = letters.slice(j + 1);
      const known = isKnown(letter);

      // The letter takes the rest of the group as its value.
      let attached = null;
      if (rest[0] === '=') {
        attached = rest.slice(1);
      } else if (
        /\d\.?$/.test(rest) ||
        rest === '-' ||
        (rest.length > 1 && !/^\w/.test(rest))
      ) {
        attached = rest;
      }
      if (attached !== null) {
        if (keep(word, known)) assign(letter, valueFromText(letter, attached));
        break;
      }

      // Not the last letter: takes no value.
      if (j < letters.length - 1) {
        if (keep(word, known)) assign(letter, noValue(letter));
        continue;
      }

      // Last letter: may take the next word, but never an empty one.
      const next = words[i + 1];
      const canTake = next !== undefined && next !== '' && !isOptionLike(next);
      let value;
      if (isBoolean(letter)) {
        if (canTake && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (canTake) {
        value = isString(letter) ? next : maybeNumber(next);
        i++;
      } else {
        value = noValue(letter);
      }
      if (keep(word, known)) assign(letter, value);
    }
  }

  // ---- defaults -----------------------------------------------------------
  const defaults = new Map(); // group -> value
  const defaultObj = opts.default ?? {};
  for (const name of Object.keys(defaultObj)) {
    const value = defaultObj[name];
    if (value === undefined || name === '_' || name === '--') continue;
    const group = groupOf(name);
    // For a boolean option, only a default under its listed name counts.
    if (booleanGroups.has(group) && !booleanSet.has(name)) continue;
    if (!defaults.has(group)) defaults.set(group, value);
  }

  // ---- assemble -----------------------------------------------------------
  if (collectTerminated) {
    // Stored separately below, after the positional list is complete.
  } else {
    for (const word of terminated) positional.push(word);
  }

  const result = { _: positional };
  if (collectTerminated) result['--'] = terminated;

  const toWrite = new Set([...given.keys(), ...defaults.keys(), ...booleanGroups]);
  for (const group of toWrite) {
    let value;
    if (given.has(group)) value = given.get(group);
    else if (defaults.has(group)) value = defaults.get(group);
    else value = false; // only boolean groups reach this branch

    for (const name of group.names) {
      const top = name.split('.')[0];
      if (top === '_' || top === '--') continue;
      const copy = Array.isArray(value) ? value.slice() : value;
      setPath(result, name, copy);
    }
  }

  return result;
}
```