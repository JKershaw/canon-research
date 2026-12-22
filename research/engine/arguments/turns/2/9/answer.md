```javascript
// Command-line argument parser (minimist-style). Built-ins only.

const NUMBER = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0x[0-9a-f]+)$/i;
const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isBlockedKey = (k) => k === '__proto__' || k === 'constructor';
const toNumberish = (s) => (NUMBER.test(s) ? Number(s) : s);
const isOptionWord = (s) => s.length > 1 && s[0] === '-';
const isValueWord = (s) => s !== undefined && !isOptionWord(s);

export default function parse(args = [], opts = {}) {
  const o = opts ?? {};
  const argv = Array.from(args ?? [], String);
  const list = (v) => (v == null || v === false ? [] : [].concat(v).map(String));

  // Alias graph. Every link works both ways, and groups are transitive.
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    adj.get(a).add(b);
  };
  for (const [key, value] of Object.entries(o.alias ?? {})) {
    for (const alias of list(value)) {
      link(key, alias);
      link(alias, key);
    }
  }
  const groupCache = new Map();
  const group = (name) => {
    if (!groupCache.has(name)) {
      const seen = new Set([name]);
      const stack = [name];
      while (stack.length) {
        for (const next of adj.get(stack.pop()) ?? []) {
          if (!seen.has(next)) {
            seen.add(next);
            stack.push(next);
          }
        }
      }
      groupCache.set(name, [...seen]);
    }
    return groupCache.get(name);
  };

  // Declared types, expanded across alias groups.
  const expand = (names) => new Set(names.flatMap((n) => group(n)));
  const boolAll = o.boolean === true;
  const strings = expand(list(o.string));
  const bools = expand(boolAll ? [] : list(o.boolean));
  // Known = named in string, boolean or alias. Defaults alone do not make an option known.
  const known = new Set([...adj.keys(), ...strings, ...bools]);

  const out = { _: [] };
  const dd = o['--'] === true;
  if (dd) out['--'] = [];

  const hasKey = (name) => {
    let obj = out;
    for (const part of name.split('.')) {
      if (!isPlainObject(obj) || !hasOwn(obj, part)) return false;
      obj = obj[part];
    }
    return true;
  };
  const present = (name) => group(name).some(hasKey);

  const setKey = (name, value, replace = false) => {
    const parts = name.split('.');
    if (parts[0] === '_' || parts.some(isBlockedKey)) return;
    const leaf = parts.pop();
    let obj = out;
    for (const part of parts) {
      if (!hasOwn(obj, part) || !isPlainObject(obj[part])) obj[part] = {};
      obj = obj[part];
    }
    if (!hasOwn(obj, leaf)) obj[leaf] = value;
    else if (replace || bools.has(name) || typeof obj[leaf] === 'boolean') obj[leaf] = value;
    else if (Array.isArray(obj[leaf])) obj[leaf].push(value);
    else obj[leaf] = [obj[leaf], value];
  };
  const setOption = (name, value, replace = false) => {
    for (const n of group(name)) setKey(n, value, replace);
  };

  const keep = (arg) => typeof o.unknown !== 'function' || o.unknown(arg) !== false;
  const accept = (name, arg) => known.has(name) || keep(arg);
  const coerce = (name, text) => (strings.has(name) ? text : toNumberish(text));

  // Works out the value an option takes from the next word.
  // `used` says whether the next word was consumed.
  const fromNext = (name, next, long) => {
    if (strings.has(name)) {
      return isValueWord(next) ? { value: next, used: true } : { value: '', used: false };
    }
    if (bools.has(name) || (long && boolAll)) {
      return next === 'true' || next === 'false'
        ? { value: next === 'true', used: true }
        : { value: true, used: false };
    }
    return isValueWord(next)
      ? { value: toNumberish(next), used: true }
      : { value: true, used: false };
  };

  let stopped = false;
  let afterDash = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    // Words after the first `--`.
    if (afterDash) {
      if (dd) out['--'].push(arg);
      else out._.push(o.stopEarly ? arg : toNumberish(arg));
      continue;
    }
    if (arg === '--') {
      afterDash = true;
      continue;
    }
    // Words after the first loose word when stopEarly is on. These are untouched text.
    if (stopped) {
      out._.push(arg);
      continue;
    }

    if (!isOptionWord(arg)) {
      if (keep(arg)) out._.push(toNumberish(arg));
      if (o.stopEarly) stopped = true;
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      // --no-name always sets false and never takes the next word.
      if (eq < 0 && body.startsWith('no-') && body.length > 3) {
        const name = body.slice(3);
        if (accept(name, arg)) setOption(name, false, true);
        continue;
      }

      // --name=value
      if (eq >= 0) {
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        if (name && accept(name, arg)) {
          setOption(name, bools.has(name) ? raw !== 'false' : coerce(name, raw));
        }
        continue;
      }

      // --name [value]
      const got = fromNext(body, argv[i + 1], true);
      if (got.used) i++;
      if (accept(body, arg)) setOption(body, got.value);
      continue;
    }

    // -abc: letters grouped after one dash.
    const letters = arg.slice(1);
    for (let j = 0; j < letters.length; j++) {
      const name = letters[j];
      const rest = letters.slice(j + 1);

      // The rest is this letter's value when it starts with punctuation or ends in a digit.
      if (rest && (/^[\p{P}\p{S}]/u.test(rest) || /\d$/.test(rest))) {
        const raw = rest[0] === '=' ? rest.slice(1) : rest;
        if (accept(name, arg)) {
          setOption(name, bools.has(name) ? raw !== 'false' : coerce(name, raw));
        }
        break;
      }

      // Earlier letters in the group are just flags.
      if (rest) {
        if (accept(name, arg)) setOption(name, strings.has(name) ? '' : true);
        continue;
      }

      // Only the last letter can take the next word.
      const got = fromNext(name, argv[i + 1], false);
      if (got.used) i++;
      if (accept(name, arg)) setOption(name, got.value);
    }
  }

  // Defaults fill only what was not set. Aliases share the value.
  for (const [name, value] of Object.entries(o.default ?? {})) {
    if (!present(name)) setOption(name, value, true);
  }
  // Declared boolean options default to false.
  for (const name of bools) {
    if (!present(name)) setOption(name, false, true);
  }

  return out;
}
```