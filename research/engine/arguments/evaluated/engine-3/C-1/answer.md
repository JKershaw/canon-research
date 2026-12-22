```javascript
// Command-line argument parser.
// parse(args, opts) turns a list of words into an object. See the rules implemented below.

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const own = (object, key) => (hasOwn(object, key) ? object[key] : undefined);

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const NUMBER_RE = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;
const isNumeric = (text) => NUMBER_RE.test(text) || HEX_RE.test(text);

const forbidden = (parts) =>
  parts.some((part) => part === '__proto__' || part === 'constructor');

// Turns a name or list of names into a list of non-empty strings.
// Booleans and missing values yield no names.
function names(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return [value].flat(Infinity).filter((name) => typeof name === 'string' && name !== '');
}

// Copies arrays and plain objects so that defaults are never mutated.
function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (!isPlainObject(value)) return value;
  const copy = {};
  for (const key of Object.keys(value)) {
    Object.defineProperty(copy, key, {
      value: clone(value[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return copy;
}

// Builds alias groups. Every name maps to the other members of its group,
// so chains such as a -> b and b -> c all end up in one group.
function buildGroups(alias) {
  const adjacent = new Map();
  const neighbours = (name) => {
    if (!adjacent.has(name)) adjacent.set(name, new Set());
    return adjacent.get(name);
  };
  for (const name of Object.keys(alias)) {
    for (const target of names(alias[name])) {
      if (target === name) continue;
      neighbours(name).add(target);
      neighbours(target).add(name);
    }
  }

  const groups = new Map();
  const visited = new Set();
  for (const start of adjacent.keys()) {
    if (visited.has(start)) continue;
    const members = [];
    const stack = [start];
    visited.add(start);
    while (stack.length > 0) {
      const current = stack.pop();
      members.push(current);
      for (const next of adjacent.get(current)) {
        if (!visited.has(next)) {
          visited.add(next);
          stack.push(next);
        }
      }
    }
    for (const member of members) {
      groups.set(member, members.filter((other) => other !== member));
    }
  }
  return groups;
}

// Sets a (possibly dotted) path to a value, applying the collection rules.
//  - A missing key is set directly.
//  - A boolean current value, or a `replace` flag, is overwritten.
//  - Otherwise the old and new values are collected into an array.
// When an intermediate step is blocked by a scalar, the scalar is kept
// as the first element of an array and the new object is appended to it.
function setKey(root, parts, value, replace) {
  let node = root;
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) {
    const part = parts[i];
    const current = own(node, part);
    if (current === undefined || typeof current === 'boolean') {
      node = node[part] = {};
    } else if (isPlainObject(current)) {
      node = current;
    } else if (Array.isArray(current)) {
      const tail = current[current.length - 1];
      if (isPlainObject(tail)) {
        node = tail;
      } else {
        const fresh = {};
        current.push(fresh);
        node = fresh;
      }
    } else {
      const fresh = {};
      node[part] = [current, fresh];
      node = fresh;
    }
  }

  const key = parts[last];
  const current = own(node, key);
  if (current === undefined || replace || typeof current === 'boolean') {
    node[key] = value;
  } else if (Array.isArray(current)) {
    current.push(value);
  } else {
    node[key] = [current, value];
  }
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const words = Array.from(args ?? [], String);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const keepDashes = Boolean(options['--']);
  const allBools = options.boolean === true;
  const defaults = isPlainObject(options.default) ? options.default : {};
  const groups = buildGroups(isPlainObject(options.alias) ? options.alias : {});
  const groupOf = (name) => groups.get(name) ?? [];

  const bools = new Set(allBools ? [] : names(options.boolean));

  const strings = new Set();
  for (const name of names(options.string)) {
    strings.add(name);
    for (const member of groupOf(name)) strings.add(member);
  }

  // True for a listed boolean, or for any name in a group that contains one.
  const isBoolLike = (name) =>
    bools.has(name) || groupOf(name).some((member) => bools.has(member));

  const argv = { _: [] };

  const assign = (name, value, replace) => {
    const parts = name.split('.');
    if (!forbidden(parts)) setKey(argv, parts, value, replace);
  };

  // True when nothing is set at this name and its path is not blocked.
  const pathFree = (name) => {
    const parts = name.split('.');
    let node = argv;
    for (let i = 0; i < parts.length - 1; i++) {
      const current = own(node, parts[i]);
      if (current === undefined) return true;
      if (!isPlainObject(current)) return false;
      node = current;
    }
    return !hasOwn(node, parts[parts.length - 1]);
  };

  const accept = (name, arg) => {
    if (!unknown) return true;
    const known =
      (allBools && /^--[^=]+$/.test(arg)) ||
      strings.has(name) ||
      bools.has(name) ||
      groups.has(name);
    return known || unknown(arg) !== false;
  };

  // Stores a value under the name and every alias in its group.
  const setArg = (name, raw, arg) => {
    if (!accept(name, arg)) return;
    const value =
      typeof raw === 'string' && !strings.has(name) && isNumeric(raw) ? Number(raw) : raw;
    for (const member of [name, ...groupOf(name)]) {
      assign(member, value, bools.has(member));
    }
  };

  // Listed booleans, and their aliases, get a value before any word is read.
  // Unlisted aliases take the value of the listed boolean they belong to.
  const presets = new Map();
  for (const name of bools) {
    presets.set(
      name,
      hasOwn(defaults, name) && defaults[name] !== undefined ? defaults[name] : false,
    );
  }
  for (const name of bools) {
    for (const member of groupOf(name)) {
      if (!bools.has(member) && !presets.has(member)) {
        presets.set(member, presets.get(name));
      }
    }
  }
  for (const [name, value] of presets) {
    assign(name, clone(value), bools.has(name));
  }

  // Everything after the first "--" is set aside, unconverted.
  const separator = words.indexOf('--');
  const list = separator === -1 ? words : words.slice(0, separator);
  const afterDashes = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < list.length; i++) {
    const arg = list[i];
    const next = list[i + 1];
    const eq = /^--([^=]+)=([\s\S]*)$/.exec(arg);

    if (eq) {
      const name = eq[1];
      const text = eq[2];
      setArg(name, bools.has(name) ? text !== 'false' : text, arg);
    } else if (arg.startsWith('--')) {
      if (arg.startsWith('--no-') && arg.length > 5) {
        setArg(arg.slice(5), false, arg);
      } else {
        const name = arg.slice(2);
        if (
          next !== undefined &&
          !/^(-|--)[^-]/.test(next) &&
          !allBools &&
          !isBoolLike(name)
        ) {
          setArg(name, next, arg);
          i++;
        } else if (next === 'true' || next === 'false') {
          setArg(name, next === 'true', arg);
          i++;
        } else {
          setArg(name, strings.has(name) ? '' : true, arg);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      // A single-dash group sets one option per character.
      const group = arg.slice(1);
      let done = false;

      for (let j = 0; j < group.length - 1; j++) {
        const ch = group[j];
        const tail = group.slice(j + 1);
        const isLetter = /[A-Za-z]/.test(ch);

        if (isLetter && tail[0] === '=') {
          setArg(ch, tail.slice(1), arg);
          done = true;
          break;
        }

        const takesTail =
          tail === '-' ||
          (isLetter && /\d\.?$/.test(tail)) ||
          (j + 2 < group.length && !/\w/.test(group[j + 1]));

        if (takesTail) {
          setArg(ch, tail, arg);
          done = true;
          break;
        }

        setArg(ch, strings.has(ch) ? '' : true, arg);
      }

      if (!done) {
        const ch = group[group.length - 1];
        const following = list[i + 1];
        if (
          following !== undefined &&
          following !== '' &&
          !/^(-|--)[^-]/.test(following) &&
          !isBoolLike(ch)
        ) {
          setArg(ch, following, arg);
          i++;
        } else if (following === 'true' || following === 'false') {
          setArg(ch, following === 'true', arg);
          i++;
        } else {
          setArg(ch, strings.has(ch) ? '' : true, arg);
        }
      }
    } else {
      // A plain word.
      if (!unknown || unknown(arg) !== false) {
        argv._.push(!strings.has('_') && isNumeric(arg) ? Number(arg) : arg);
      }
      if (stopEarly) {
        for (const word of list.slice(i + 1)) argv._.push(word);
        break;
      }
    }
  }

  // Defaults fill only what was not given. Each name in the group gets the
  // value, unconverted. A blocked path is skipped rather than overwritten.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined || forbidden(key.split('.')) || !pathFree(key)) continue;
    for (const name of [key, ...groupOf(key)]) {
      const parts = name.split('.');
      if (!forbidden(parts) && pathFree(name)) {
        setKey(argv, parts, clone(value), false);
      }
    }
  }

  if (keepDashes) {
    argv['--'] = afterDashes.slice();
  } else {
    for (const word of afterDashes) argv._.push(word);
  }

  return argv;
}
```