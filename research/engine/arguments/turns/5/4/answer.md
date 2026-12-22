```javascript
/**
 * Command-line argument parser.
 *
 *   parse(args, opts) -> object
 *
 *   args  array of strings: the words typed after a command
 *   opts  optional { string, boolean, alias, default, stopEarly, '--', unknown }
 *
 * Uses only the language itself; no Node.js modules are needed.
 */

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// Option names that would reach into prototypes are ignored entirely.
const UNSAFE_SEGMENTS = new Set(['__proto__', 'constructor']);
const isUnsafe = (name) => name.split('.').some((segment) => UNSAFE_SEGMENTS.has(segment));

// Signed or unsigned decimals (with optional point and small-e exponent), or unsigned 0x hex.
const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const looksNumeric = (text) => DECIMAL.test(text) || HEX.test(text);

const isLetter = (ch) => /^[A-Za-z]$/.test(ch);
// Inside a single-dash group, only a-z, A-Z, 0-9 and underscore are not punctuation.
const isPlainChar = (ch) => /^[A-Za-z0-9_]$/.test(ch);

// Turns a string, boolean or alias value into a list of usable names.
function toNameList(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  const items = Array.isArray(value) ? value : [value];
  return items.filter((item) => typeof item === 'string' && item !== '' && !isUnsafe(item));
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const input = Array.isArray(args) ? args.map(String) : [];
  const allBools = options.boolean === true;
  const unknownFn = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const dashDashOn = Boolean(options['--']);
  const defaults = isObject(options.default) ? options.default : {};

  // ---- declarations ---------------------------------------------------------

  const boolOrder = allBools ? [] : toNameList(options.boolean);
  const boolNames = new Set(boolOrder);
  const stringNames = toNameList(options.string);

  // Each alias key links directly to its listed names. Links do not chain.
  const aliasSpec = isObject(options.alias) ? options.alias : {};
  const aliases = new Map();
  for (const key of Object.keys(aliasSpec)) {
    if (isUnsafe(key)) continue;
    aliases.set(key, toNameList(aliasSpec[key]).filter((name) => name !== key));
  }

  // All names set together when `name` is typed. A name with its own alias entry
  // uses that entry. Otherwise the last option listing it is the owner, and the
  // owner's whole list comes along.
  const groupCache = new Map();
  function groupOf(name) {
    if (groupCache.has(name)) return groupCache.get(name);
    let members;
    if (aliases.has(name)) {
      members = [name, ...aliases.get(name)];
    } else {
      let owner;
      for (const [key, names] of aliases) if (names.includes(name)) owner = key;
      members = owner === undefined ? [name] : [name, owner, ...aliases.get(owner)];
    }
    const group = [...new Set(members)];
    groupCache.set(name, group);
    return group;
  }

  const strings = new Set();
  for (const name of stringNames) for (const member of groupOf(name)) strings.add(member);

  const declared = new Set([...stringNames, ...boolNames, ...aliases.keys()]);
  for (const names of aliases.values()) for (const name of names) declared.add(name);

  const isStr = (name) => strings.has(name);
  const isBoolName = (name) => groupOf(name).some((member) => boolNames.has(member));
  const isKnown = (name) => declared.has(name);

  const convert = (text, name) => (!isStr(name) && looksNumeric(text) ? Number(text) : text);

  // Can `word` be taken as the value of the option just before it?
  const takesValue = (word, doubleDash) => {
    if (word === undefined) return false;
    if (word === '') return doubleDash;
    if (word.length > 1 && word[0] === '-' && !word.startsWith('---')) return false;
    return true;
  };

  // ---- storing --------------------------------------------------------------

  const argv = { _: [] };

  function store(name, value) {
    if (name === '_') {
      argv._.push(value);
      return;
    }
    if (isUnsafe(name)) return;

    const path = name.split('.');
    const leaf = path.pop();
    let node = argv;
    for (const segment of path) {
      if (!hasOwn(node, segment)) {
        node[segment] = {};
      } else if (!isObject(node[segment])) {
        throw new Error(
          `Option "${name}" cannot be nested under "${segment}", which already has a plain value`,
        );
      }
      node = node[segment];
    }

    if (!hasOwn(node, leaf)) {
      node[leaf] = value;
      return;
    }
    const current = node[leaf];
    if (isBoolName(name) || typeof current === 'boolean') node[leaf] = value;
    else if (Array.isArray(current)) current.push(value);
    else node[leaf] = [current, value];
  }

  // Asks `unknown` about an undeclared option. `token` is the word exactly as typed.
  function accept(name, token) {
    if (!unknownFn || isKnown(name)) return true;
    if (allBools && token.startsWith('--') && !token.includes('=')) return true;
    return unknownFn(token) !== false;
  }

  function emit(name, value, token) {
    if (!accept(name, token)) return;
    for (const member of groupOf(name)) store(member, value);
  }

  // ---- reading the words ------------------------------------------------------

  // Words after the first `--` are never options and are never passed to `unknown`.
  const dashDash = input.indexOf('--');
  const head = dashDash === -1 ? input : input.slice(0, dashDash);
  const tail = dashDash === -1 ? [] : input.slice(dashDash + 1);

  for (let i = 0; i < head.length; i++) {
    const arg = head[i];
    const next = head[i + 1];

    // Double-dash options.
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq > 0) {
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        emit(name, boolNames.has(name) ? raw !== 'false' : convert(raw, name), arg);
      } else if (body.length > 3 && body.startsWith('no-')) {
        emit(body.slice(3), false, arg);
      } else {
        const boolish = allBools || isBoolName(body);
        if (!boolish && takesValue(next, true)) {
          emit(body, convert(next, body), arg);
          i++;
        } else if (boolish && (next === 'true' || next === 'false')) {
          emit(body, next === 'true', arg);
          i++;
        } else {
          emit(body, isStr(body) ? '' : true, arg);
        }
      }
      continue;
    }

    // Single-dash groups.
    if (arg.length > 1 && arg[0] === '-') {
      const chars = Array.from(arg.slice(1));
      const last = chars.length - 1;
      let finished = false;

      for (let j = 0; j < last; j++) {
        const ch = chars[j];
        const single = j + 1 === last; // the rest is exactly one character
        const rest = chars.slice(j + 1).join('');

        if (single && chars[last] === '-') {
          emit(ch, '-', arg);
          continue;
        }
        if (single && chars[last] === '=') {
          emit(ch, '', arg);
          finished = true;
          break;
        }
        if (isLetter(ch) && chars[j + 1] === '=') {
          emit(ch, convert(rest.slice(1), ch), arg);
          finished = true;
          break;
        }
        if (isLetter(ch) && /\d\.?$/.test(rest)) {
          emit(ch, convert(rest, ch), arg);
          finished = true;
          break;
        }
        if (!single && !isPlainChar(chars[j + 1])) {
          emit(ch, convert(rest, ch), arg);
          finished = true;
          break;
        }
        emit(ch, isStr(ch) ? '' : true, arg);
      }

      // Only the last letter can take the next word.
      const key = chars[last];
      if (!finished && key !== '-') {
        if (takesValue(next, false) && !isBoolName(key)) {
          emit(key, convert(next, key), arg);
          i++;
        } else if ((next === 'true' || next === 'false') && isBoolName(key)) {
          emit(key, next === 'true', arg);
          i++;
        } else {
          emit(key, isStr(key) ? '' : true, arg);
        }
      }
      continue;
    }

    // A loose word.
    if (!unknownFn || unknownFn(arg) !== false) argv._.push(convert(arg, '_'));
    if (stopEarly) {
      argv._.push(...head.slice(i + 1));
      break;
    }
  }

  if (dashDashOn) argv['--'] = tail;
  else argv._.push(...tail);

  // ---- defaults and booleans that were never typed ---------------------------

  const isTyped = (name) => {
    if (name === '_') return true;
    let node = argv;
    for (const segment of name.split('.')) {
      if (!isObject(node) || !hasOwn(node, segment)) return false;
      node = node[segment];
    }
    return true;
  };

  // Writes a default without disturbing anything already in the way.
  const setDefault = (name, value) => {
    if (name === '_' || isUnsafe(name)) return;
    const path = name.split('.');
    const leaf = path.pop();
    let node = argv;
    for (const segment of path) {
      if (!hasOwn(node, segment)) node[segment] = {};
      else if (!isObject(node[segment])) return;
      node = node[segment];
    }
    node[leaf] = value;
  };

  const idOf = (group) => group.slice().sort().join('\u0000');
  const toBoolStart = (value) => (typeof value === 'string' && looksNumeric(value) ? Number(value) : value);
  const settled = new Set();

  // Boolean options start as false, or as their default under the name listed in
  // `boolean`. When several names of one option are listed, the last one decides.
  for (const name of boolOrder) {
    const group = groupOf(name);
    const id = idOf(group);
    if (settled.has(id)) continue;
    settled.add(id);
    if (group.some((member) => isTyped(member))) continue;

    let owner;
    for (const listed of boolOrder) if (group.includes(listed)) owner = listed;
    const hasDefault = owner !== undefined && hasOwn(defaults, owner) && defaults[owner] !== undefined;
    const start = hasDefault ? toBoolStart(defaults[owner]) : false;
    for (const member of group) setDefault(member, start);
  }

  // Other defaults fill every name of their option when that option was not typed.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (key === '_' || isUnsafe(key) || value === undefined) continue;

    const group = groupOf(key);
    if (group.some((member) => boolNames.has(member))) continue;

    const id = idOf(group);
    if (settled.has(id)) continue;
    settled.add(id);
    if (group.some((member) => isTyped(member))) continue;

    for (const member of group) setDefault(member, Array.isArray(value) ? [...value] : value);
  }

  return argv;
}
```

The spec leaves some cases open, so I chose these:

- Uppercase letters count as plain letters, so `-aB` sets `a` and `B` and does not treat `B` as punctuation.
- The `=` form is checked before the `--no-` prefix, so `--no-x=5` sets `no-x` to 5.
- Exponents accept an optional sign after `e` (`1e+5` is a number).
- A nested option under `_` (for example `--_.x`) raises an error, the same as any other plain-then-nested conflict.
- Ignored `__proto__` and `constructor` options still consume their values and still go to `unknown`. They just never reach the result.