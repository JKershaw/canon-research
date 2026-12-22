```javascript
/**
 * Command-line argument parser.
 *
 *   parse(args, opts?) -> { _: [...], ...named values }
 *
 * Dependency-free; uses only language built-ins.
 */

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const UNSAFE_KEYS = new Set(['__proto__', 'constructor']);

/** Accepts a name, an array of names, or junk; returns the string names. */
function toNames(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return (Array.isArray(value) ? value : [value]).filter((v) => typeof v === 'string');
}

/** Dotted name -> path parts. "x." -> ["x", ""]. */
const pathOf = (name) => name.split('.');

const isUnsafePath = (parts) => parts.some((part) => UNSAFE_KEYS.has(part));

/** Signed decimal (leading/trailing dot allowed, lowercase e exponent) or unsigned 0x hex. */
function isNumeric(text) {
  return /^0x[0-9a-f]+$/i.test(text) || /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/.test(text);
}

const numberIfNumeric = (text) => (isNumeric(text) ? Number(text) : text);

/** A word that may be taken as an option's value: not the terminator, not option-looking. */
const isValueWord = (word) => word !== '--' && !/^--?[^-]/.test(word);

/**
 * Walks the path, creating objects as needed, and returns the object that holds the last part.
 * A non-object value in the way is replaced by a new object.
 */
function parentOf(root, parts) {
  let node = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!hasOwn(node, key) || node[key] === null || typeof node[key] !== 'object') {
      node[key] = {};
    }
    node = node[key];
  }
  return node;
}

/** Plain assignment, used for boolean starting values and for defaults. */
function put(root, parts, value) {
  if (isUnsafePath(parts)) return;
  parentOf(root, parts)[parts[parts.length - 1]] = value;
}

/**
 * Command-line assignment. The first value is stored as is. A later value
 * replaces the old one for boolean options or when the old value is a boolean;
 * otherwise the values are collected into an array in order.
 */
function collect(root, parts, value, replace) {
  if (isUnsafePath(parts)) return;
  const parent = parentOf(root, parts);
  const last = parts[parts.length - 1];
  const current = hasOwn(parent, last) ? parent[last] : undefined;
  if (current === undefined || replace || typeof current === 'boolean') {
    parent[last] = value;
  } else if (Array.isArray(current)) {
    parent[last] = [...current, value];
  } else {
    parent[last] = [current, value];
  }
}

/** True when nothing is stored at `parts` and no non-object value blocks the path. */
function isAbsent(root, parts) {
  let node = root;
  for (let i = 0; i < parts.length; i++) {
    if (!hasOwn(node, parts[i])) return true;
    if (i === parts.length - 1) return false;
    node = node[parts[i]];
    if (node === null || typeof node !== 'object') return false;
  }
  return false;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const list = Array.from(args ?? [], (word) => String(word));

  const stringNames = new Set(toNames(options.string));
  const boolNames = toNames(options.boolean);
  const boolNameSet = new Set(boolNames);
  const boolAll = options.boolean === true;
  const aliasSpec = options.alias && typeof options.alias === 'object' ? options.alias : {};
  const defaults = options.default && typeof options.default === 'object' ? options.default : {};
  const stopEarly = options.stopEarly === true;
  const collectDashDash = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  // Alias groups: names linked directly or through other names are one option.
  const links = new Map();
  const link = (a, b) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!links.has(from)) links.set(from, new Set());
      links.get(from).add(to);
    }
  };
  for (const key of Object.keys(aliasSpec)) {
    for (const target of toNames(aliasSpec[key])) link(key, target);
  }

  const groups = new Map();
  for (const start of links.keys()) {
    if (groups.has(start)) continue;
    const names = [];
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length > 0) {
      const name = stack.pop();
      names.push(name);
      for (const next of links.get(name)) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    const group = {
      names,
      string: names.some((n) => stringNames.has(n)),
      boolean: names.some((n) => boolNameSet.has(n)),
    };
    for (const name of names) groups.set(name, group);
  }

  const groupOf = (name) =>
    groups.get(name) ?? {
      names: [name],
      string: stringNames.has(name),
      boolean: boolNameSet.has(name),
    };

  // Names that count as known for `unknown`: listed in string/boolean or in alias.
  const named = new Set([...stringNames, ...boolNameSet, ...links.keys()]);

  const argv = { _: [] };
  if (collectDashDash) argv['--'] = [];

  const textOf = (group, text) => (group.string ? text : numberIfNumeric(text));

  // Calls `unknown` unless the option is already known. Returns whether to keep it.
  const accept = (known, arg) => known || !unknown || unknown(arg) !== false;

  const assign = (name, value, replace) => {
    for (const member of groupOf(name).names) {
      collect(argv, pathOf(member), value, replace);
    }
  };

  // Boolean options and their aliases start at their default (under the listed name), or false.
  const preset = new Set();
  for (const name of boolNames) {
    if (preset.has(name)) continue;
    const { names } = groupOf(name);
    names.forEach((n) => preset.add(n));
    const listed = boolNames.find((b) => names.includes(b) && hasOwn(defaults, b));
    const initial = listed === undefined ? false : defaults[listed];
    for (const member of names) put(argv, pathOf(member), initial);
  }

  const tail = (rest) => {
    if (collectDashDash) {
      argv['--'] = rest;
    } else {
      for (const word of rest) argv._.push(word);
    }
  };

  let stopped = false;

  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    // The first "--" ends option parsing, even after stopEarly.
    if (arg === '--') {
      tail(list.slice(i + 1));
      break;
    }

    if (stopped) {
      argv._.push(arg);
      continue;
    }

    // Double-dash options.
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');

      if (eq !== -1) {
        // --name=value: everything after the first "=" is the value.
        const name = arg.slice(2, eq);
        const text = arg.slice(eq + 1);
        const group = groupOf(name);
        if (accept(named.has(name), arg)) {
          // Listed booleans become boolean; other names keep the text.
          const value = boolNameSet.has(name) ? text !== 'false' : textOf(group, text);
          assign(name, value, group.boolean);
        }
        continue;
      }

      const negated = /^--no-(.+)$/.exec(arg);
      if (negated) {
        const name = negated[1];
        if (accept(boolAll || named.has(name), arg)) {
          assign(name, false, groupOf(name).boolean);
        }
        continue;
      }

      const name = arg.slice(2);
      const group = groupOf(name);
      const next = list[i + 1];
      let value;

      if (group.boolean || boolAll) {
        // Boolean-like: only an exact true/false is consumed.
        if (next === 'true' || next === 'false') {
          value = next === 'true';
          i++;
        } else {
          value = group.string ? '' : true;
        }
      } else if (next !== undefined && isValueWord(next)) {
        value = textOf(group, next);
        i++;
      } else {
        value = group.string ? '' : true;
      }

      if (accept(boolAll || named.has(name), arg)) assign(name, value, group.boolean);
      continue;
    }

    // Single-dash groups. A lone "-" falls through to the plain-word case.
    if (arg.length > 1 && arg.startsWith('-')) {
      const chars = Array.from(arg.slice(1));
      const last = chars.length - 1;

      for (let k = 0; k <= last; k++) {
        const ch = chars[k];
        const rest = chars.slice(k + 1).join('');
        const group = groupOf(ch);
        const isLetter = /[A-Za-z]/.test(ch);
        let value;
        let takesRest = false;

        if (isLetter && rest.startsWith('=')) {
          value = textOf(group, rest.slice(1));
          takesRest = true;
        } else if (isLetter && /\d\.?$/.test(rest)) {
          value = textOf(group, rest);
          takesRest = true;
        } else if (rest === '-') {
          value = textOf(group, rest);
          takesRest = true;
        } else if (k < last && !/[A-Za-z0-9_]/.test(chars[k + 1])) {
          value = textOf(group, rest);
          takesRest = true;
        } else if (k < last) {
          // Earlier characters in a group never take a next word.
          value = group.string ? '' : true;
        } else {
          // The last character behaves like --name, but never takes an empty word.
          const next = list[i + 1];
          if (group.boolean) {
            if (next === 'true' || next === 'false') {
              value = next === 'true';
              i++;
            } else {
              value = group.string ? '' : true;
            }
          } else if (next !== undefined && next !== '' && isValueWord(next)) {
            value = textOf(group, next);
            i++;
          } else {
            value = group.string ? '' : true;
          }
        }

        if (accept(named.has(ch), arg)) assign(ch, value, group.boolean);
        if (takesRest) break;
      }
      continue;
    }

    // Plain word.
    if (accept(false, arg)) {
      argv._.push(stringNames.has('_') ? arg : numberIfNumeric(arg));
    }
    if (stopEarly) stopped = true;
  }

  // Defaults fill in only options that were not given, under every name in their group.
  for (const key of Object.keys(defaults)) {
    const parts = pathOf(key);
    if (!isAbsent(argv, parts)) continue;
    for (const member of groupOf(key).names) {
      put(argv, pathOf(member), defaults[key]);
    }
  }

  return argv;
}
```