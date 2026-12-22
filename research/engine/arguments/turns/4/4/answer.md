```javascript
// parse.js: turns the words typed after a command into an options object.

const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Names that would reach into object prototypes are ignored everywhere.
const isForbidden = (name) =>
  name.split('.').some((seg) => seg === '__proto__' || seg === 'constructor');

// A dotted name becomes a path. Single characters are never split.
const pathOf = (name) => (name.length === 1 ? [name] : name.split('.'));

const toValue = (text) => (DECIMAL.test(text) || HEX.test(text) ? Number(text) : text);

const toNames = (x) =>
  x === undefined || x === null
    ? []
    : [].concat(x).filter((s) => typeof s === 'string' && s !== '' && !isForbidden(s));

// A word that starts with a dash and has more after it is an option.
// Words starting with three or more dashes may be values.
const isOptionWord = (w) => w.length > 1 && w[0] === '-' && !w.startsWith('---');

// Stores value at path, creating nested objects. Repeated values collect into
// an array, and a boolean or a replaceable option takes the latest value.
function setKey(obj, path, value, replace) {
  let o = obj;
  for (let i = 0; i < path.length - 1; i++) {
    const k = path[i];
    if (!hasOwn(o, k)) o[k] = {};
    else if (!isPlainObject(o[k])) {
      throw new TypeError(
        `option "${path.join('.')}" conflicts with the plain value of "${path.slice(0, i + 1).join('.')}"`,
      );
    }
    o = o[k];
  }
  const last = path[path.length - 1];
  const cur = hasOwn(o, last) ? o[last] : undefined;
  if (cur === undefined) o[last] = value;
  else if (isPlainObject(cur)) {
    throw new TypeError(`option "${path.join('.')}" conflicts with nested options`);
  } else if (typeof cur === 'boolean' || (replace && !(o === obj && last === '_'))) {
    o[last] = value;
  } else if (Array.isArray(cur)) cur.push(value);
  else o[last] = [cur, value];
}

// True when nothing is stored at path yet and no plain value blocks it.
function isFree(obj, path) {
  let o = obj;
  for (let i = 0; i < path.length; i++) {
    if (!hasOwn(o, path[i])) return true;
    if (i === path.length - 1) return false;
    if (!isPlainObject(o[path[i]])) return false;
    o = o[path[i]];
  }
  return false;
}

export default function parse(args, opts) {
  const words = Array.from(args || [], String);
  const o = opts || {};
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const stopEarly = Boolean(o.stopEarly);
  const dashDash = o['--'] === true;
  const allBools = o.boolean === true;
  const defaults = o.default || {};
  const defaultOf = (name) => (hasOwn(defaults, name) ? defaults[name] : undefined);

  const boolNames = allBools ? [] : toNames(o.boolean);
  const stringNames = toNames(o.string);

  // Alias table. Each key's entry is written fresh, so aliases never chain.
  const aliases = new Map();
  const aliasSrc = o.alias || {};
  for (const key of Object.keys(aliasSrc)) {
    if (isForbidden(key)) continue;
    const targets = toNames(aliasSrc[key]).filter((t) => t !== key);
    aliases.set(key, targets);
    for (const x of targets) {
      aliases.set(x, [key, ...targets.filter((y) => y !== x)]);
    }
  }
  const aliasOf = (name) => aliases.get(name) || [];

  const boolDeclared = new Set(boolNames);
  const strSet = new Set(stringNames);
  for (const s of stringNames) for (const a of aliasOf(s)) strSet.add(a);

  const isStr = (name) => strSet.has(name);
  const boolish = (name) =>
    boolDeclared.has(name) || aliasOf(name).some((a) => boolDeclared.has(a));
  const declared = (name) => boolDeclared.has(name) || strSet.has(name) || aliases.has(name);
  const dblKnown = (name) => declared(name) || allBools;
  // Undeclared options go to unknown(arg); a false return drops them.
  const keep = (arg, known) => known || !unknown || unknown(arg) !== false;

  const result = { _: [] };
  if (dashDash) result['--'] = [];

  const setOpt = (name, value, replace) => {
    for (const n of [name, ...aliasOf(name)]) setKey(result, pathOf(n), value, replace);
  };

  // Boolean options start out false (or their default), under their aliases too.
  for (const name of boolNames) {
    if (name === '_') continue;
    const v = defaultOf(name);
    setOpt(name, v === undefined ? false : v, true);
  }

  const sep = words.indexOf('--');
  const head = sep === -1 ? words : words.slice(0, sep);
  const tail = sep === -1 ? [] : words.slice(sep + 1);

  let i = 0;
  while (i < head.length) {
    const arg = head[i];
    const next = head[i + 1]; // undefined when there is no next word

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq > 0) {
        // --name=value: the value is used as given
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        i += 1;
        if (!isForbidden(name) && keep(arg, declared(name))) {
          const value = boolDeclared.has(name)
            ? raw !== 'false'
            : isStr(name)
              ? raw
              : toValue(raw);
          setOpt(name, value, boolish(name));
        }
        continue;
      }

      if (body.length > 3 && body.startsWith('no-')) {
        // --no-name: always false, never takes the next word
        const name = body.slice(3);
        i += 1;
        if (!isForbidden(name) && keep(arg, dblKnown(name))) {
          setOpt(name, false, boolish(name));
        }
        continue;
      }

      // --name [value]
      const name = body;
      const boolKey = boolish(name) || allBools;
      let value;
      let took = false;
      if (next !== undefined && boolKey && (next === 'true' || next === 'false')) {
        value = next === 'true';
        took = true;
      } else if (next !== undefined && !boolKey && !isOptionWord(next)) {
        value = isStr(name) ? next : toValue(next);
        took = true;
      } else {
        value = isStr(name) ? '' : true;
      }
      i += took ? 2 : 1;
      if (!isForbidden(name) && keep(arg, dblKnown(name))) {
        setOpt(name, value, boolish(name));
      }
      continue;
    }

    if (arg.length > 1 && arg[0] === '-') {
      // -abc: each letter is an option. A letter may take the rest of the group
      // as its value, and only the last one may take the next word.
      const group = arg.slice(1);
      const flag = (c) => {
        if (keep(arg, declared(c))) setOpt(c, isStr(c) ? '' : true, boolish(c));
      };
      const attach = (c, raw) => {
        if (keep(arg, declared(c))) setOpt(c, isStr(c) ? raw : toValue(raw), boolish(c));
      };

      let took = false;
      let pos = 0;
      while (pos < group.length) {
        const c = group[pos];
        const rest = group.slice(pos + 1);

        if (rest === '') {
          // The last option may take the next word
          const boolKey = boolish(c);
          let value;
          if (next !== undefined && boolKey && (next === 'true' || next === 'false')) {
            value = next === 'true';
            took = true;
          } else if (next !== undefined && next !== '' && !boolKey && !isOptionWord(next)) {
            value = isStr(c) ? next : toValue(next);
            took = true;
          } else {
            value = isStr(c) ? '' : true;
          }
          if (keep(arg, declared(c))) setOpt(c, value, boolKey);
          break;
        }

        if (rest.length === 1 && /\W/.test(rest) && rest !== '-' && rest !== '=') {
          // A lone punctuation mark at the very end is an option of its own
          flag(c);
          pos += 1;
        } else if (/^\W/.test(rest)) {
          // Punctuation starts the value. A leading "=" is dropped.
          attach(c, rest[0] === '=' ? rest.slice(1) : rest);
          break;
        } else if (/[A-Za-z]/.test(c) && /\d$/.test(rest)) {
          // A letter takes the rest when it ends in a number
          attach(c, rest);
          break;
        } else {
          flag(c);
          pos += 1;
        }
      }
      i += took ? 2 : 1;
      continue;
    }

    // A loose word
    i += 1;
    if (keep(arg, false)) result._.push(isStr('_') ? arg : toValue(arg));
    if (stopEarly) {
      // Everything after the first loose word is kept as text
      for (; i < head.length; i++) result._.push(head[i]);
      break;
    }
  }

  // Words after the first "--" are kept as text
  const dest = dashDash ? result['--'] : result._;
  for (const w of tail) dest.push(w);

  // Defaults fill in anything not typed. Boolean defaults count only under
  // their declared name, so they were handled above.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined || isForbidden(key) || boolish(key)) continue;
    for (const n of [key, ...aliasOf(key)]) {
      if (isFree(result, pathOf(n))) setKey(result, pathOf(n), value, false);
    }
  }

  return result;
}
```