```javascript
// Command-line argument parser: turns the words typed after a command into an object.

const DASH_VALUE = /^(?:-|--)[^-]/;                      // a word that can't be taken as a value
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const ENDS_IN_NUMBER = /-?\d+(?:\.\d*)?(?:e-?\d+)?$/;
const LETTER = /^[A-Za-z]$/;
const WORD_CHAR = /^[A-Za-z0-9_]$/;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isContainer = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function listOf(value) {
  return [].concat(value ?? []).filter((item) => typeof item === 'string' && item !== '');
}

function toValue(text) {
  return NUMBER.test(text) || HEX.test(text) ? Number(text) : text;
}

// Names that would reach an object's prototype are ignored, and the top-level `_` slot is reserved.
function isSafeName(name) {
  const parts = name.split('.');
  return parts[0] !== '_' &&
    parts.every((part) => part !== '__proto__' && part !== 'constructor' && part !== 'prototype');
}

function setPath(target, path, value) {
  let node = target;
  for (let k = 0; k < path.length - 1; k++) {
    const key = path[k];
    if (!hasOwn(node, key) || !isContainer(node[key])) node[key] = {};
    node = node[key];
  }
  node[path[path.length - 1]] = value;
}

export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const config = opts ?? {};

  const booleanAll = config.boolean === true;
  const booleans = new Set(booleanAll ? [] : listOf(config.boolean));
  const strings = new Set(listOf(config.string));
  const defaults = config.default ?? {};
  const unknown = typeof config.unknown === 'function' ? config.unknown : null;
  const stopEarly = config.stopEarly === true;
  const dashDashArray = config['--'] === true;

  // Aliases form groups (union-find). Every name in an alias entry belongs to one group.
  const parent = new Map();
  const root = (name) => {
    let r = name;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r);
    return r;
  };
  const link = (a, b) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const [name, targets] of Object.entries(config.alias ?? {})) {
    if (!parent.has(name)) parent.set(name, name);
    for (const target of listOf(targets)) link(name, target);
  }

  const members = new Map();
  for (const name of parent.keys()) {
    const r = root(name);
    if (!members.has(r)) members.set(r, []);
    members.get(r).push(name);
  }
  const groupMembers = (gid) => members.get(gid) ?? [gid];
  const isBoolOpt = (name) => groupMembers(root(name)).some((m) => booleans.has(m));
  const isStrOpt = (name) => groupMembers(root(name)).some((m) => strings.has(m));
  const isKnown = (name) => booleans.has(name) || strings.has(name) || parent.has(name);

  const result = { _: [] };
  if (dashDashArray) result['--'] = [];

  const current = new Map(); // group id -> current value
  const given = new Set();   // group ids that have been set from the command line

  const write = (gid) => {
    const value = current.get(gid);
    for (const name of groupMembers(gid)) {
      if (isSafeName(name)) setPath(result, name.split('.'), value);
    }
  };

  // Initial values: defaults first, then false for boolean options with no usable default.
  const defaultNames = Object.keys(defaults).filter(
    (name) => isSafeName(name) && defaults[name] !== undefined,
  );
  const gids = new Set(
    [...booleans, ...strings, ...parent.keys(), ...defaultNames].map((name) => root(name)),
  );
  for (const gid of gids) {
    const bool = isBoolOpt(gid);
    // A default given only under an alias of a boolean option has no effect.
    const source = defaultNames.find((name) => root(name) === gid && (!bool || booleans.has(name)));
    if (source !== undefined) {
      current.set(gid, defaults[source]);
      write(gid);
    } else if (bool) {
      current.set(gid, false);
      write(gid);
    }
  }

  const setOption = (name, value) => {
    if (!isSafeName(name)) return;
    const gid = root(name);
    let next = value;
    if (given.has(gid)) {
      const previous = current.get(gid);
      if (isBoolOpt(name) || typeof previous === 'boolean') next = value;
      else if (Array.isArray(previous)) next = [...previous, value];
      else next = [previous, value];
    }
    given.add(gid);
    current.set(gid, next);
    write(gid);
  };

  const accept = (name, token, bareDouble) => {
    if (!unknown || isKnown(name) || (booleanAll && bareDouble)) return true;
    return unknown(token) !== false;
  };

  const commit = (name, value, token, bareDouble = false) => {
    if (accept(name, token, bareDouble)) setOption(name, value);
  };

  const cut = words.indexOf('--');
  const body = cut === -1 ? words : words.slice(0, cut);
  const rest = cut === -1 ? [] : words.slice(cut + 1);

  for (let i = 0; i < body.length; i++) {
    const arg = body[i];
    const next = body[i + 1];

    // Double-dash options.
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq > 2) {
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        const value = booleans.has(name) ? raw !== 'false' : isStrOpt(name) ? raw : toValue(raw);
        commit(name, value, arg);
      } else if (arg.length > 5 && arg.startsWith('--no-')) {
        commit(arg.slice(5), false, arg, true);
      } else {
        const name = arg.slice(2);
        const boolish = booleanAll || isBoolOpt(name);
        let value;
        if (boolish && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else if (!boolish && next !== undefined && !DASH_VALUE.test(next)) {
          value = isStrOpt(name) ? next : toValue(next);
          i++;
        } else {
          value = isStrOpt(name) ? '' : true;
        }
        commit(name, value, arg, true);
      }
      continue;
    }

    // Ordinary words ("-" alone is ordinary).
    if (arg === '-' || !arg.startsWith('-')) {
      const value = strings.has('_') ? arg : toValue(arg);
      if (!unknown || unknown(arg) !== false) result._.push(value);
      if (stopEarly) {
        for (const word of body.slice(i + 1)) result._.push(word);
        break;
      }
      continue;
    }

    // Single-dash group, e.g. -abc, -n5, -a/b/c, -5.
    const group = arg.slice(1);
    const last = group.length - 1;
    for (let j = 0; j <= last; j++) {
      const c = group[j];

      if (j === last) {
        const boolish = isBoolOpt(c);
        let value;
        if (boolish && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else if (!boolish && next && !DASH_VALUE.test(next)) {
          value = isStrOpt(c) ? next : toValue(next);
          i++;
        } else {
          value = isStrOpt(c) ? '' : true;
        }
        commit(c, value, arg);
        break;
      }

      const after = group[j + 1];
      const rest = group.slice(j + 1);
      const letter = LETTER.test(c);

      if (letter && after === '=') {
        const raw = group.slice(j + 2);
        const value = booleans.has(c) ? raw !== 'false' : isStrOpt(c) ? raw : toValue(raw);
        commit(c, value, arg);
        break;
      }
      if (letter && ENDS_IN_NUMBER.test(rest)) {
        commit(c, isStrOpt(c) ? rest : toValue(rest), arg);
        break;
      }
      if (!WORD_CHAR.test(after) && j + 1 < last) {
        commit(c, isStrOpt(c) ? rest : toValue(rest), arg);
        break;
      }
      if (j + 1 === last && after === '-') {
        commit(c, '-', arg);
        break;
      }
      commit(c, isStrOpt(c) ? '' : true, arg);
    }
  }

  if (dashDashArray) {
    for (const word of rest) result['--'].push(word);
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```