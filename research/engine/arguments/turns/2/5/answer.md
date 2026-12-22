```javascript
// Command-line argument parser (minimist-style). Node.js built-ins only.
//
// Choices where the spec leaves room:
// - A declared `boolean` option that never appears gets `false`, unless `default` sets it.
// - Words after a `--` terminator stay as text and are not passed to `unknown`.
// - An option or word rejected by `unknown` is dropped along with any value it consumed.
// - Names containing a `__proto__` or `constructor` segment still consume their value,
//   but are never stored.
// - `default` fills a whole alias group, and only when none of its names were given.

const NUMBER = /^[-+]?(?:0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/i;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const names = (v) =>
  typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
const isOpt = (s) => s.length > 1 && s[0] === '-';
const isBad = (name) => name.split('.').some((p) => FORBIDDEN.has(p));

const toNumber = (s) => {
  const hex = /^([-+]?)0x([0-9a-f]+)$/i.exec(s);
  return hex ? (hex[1] === '-' ? -1 : 1) * parseInt(hex[2], 16) : Number(s);
};

export default function parse(args = [], opts = {}) {
  opts = opts ?? {};
  const words = Array.from(args ?? [], String);
  const allBool = opts.boolean === true;
  const stopEarly = opts.stopEarly === true;
  const terminator = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  // Alias groups: each name is linked to every other name in its group.
  const links = new Map();
  const addLink = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    links.get(a).add(b);
  };
  for (const [key, value] of Object.entries(opts.alias ?? {})) {
    for (const target of names(value)) {
      addLink(key, target);
      addLink(target, key);
    }
  }
  const group = (name) => {
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length) {
      for (const next of links.get(stack.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return seen;
  };
  const expand = (list) => {
    const set = new Set();
    for (const n of names(list)) for (const m of group(n)) set.add(m);
    return set;
  };

  const stringSet = expand(opts.string);
  const boolSet = expand(opts.boolean);
  const isStr = (n) => stringSet.has(n);
  const isBoolDecl = (n) => !isStr(n) && boolSet.has(n);
  const isBoolNext = (n) => !isStr(n) && (allBool || boolSet.has(n));
  const known = (n) => stringSet.has(n) || boolSet.has(n) || links.has(n);

  const coerce = (name, s) => (isStr(name) || !NUMBER.test(s) ? s : toNumber(s));

  const out = { _: [] };
  if (terminator) out['--'] = [];

  // Returns [container, leafKey], creating nested objects for dotted names.
  const place = (obj, name) => {
    const parts = name.split('.');
    const last = parts.pop();
    let cur = obj;
    for (const p of parts) {
      if (!hasOwn(cur, p) || typeof cur[p] !== 'object' || cur[p] === null || Array.isArray(cur[p])) {
        cur[p] = {};
      }
      cur = cur[p];
    }
    return [cur, last];
  };

  const isSet = (obj, name) => {
    let cur = obj;
    for (const p of name.split('.')) {
      if (cur === null || typeof cur !== 'object' || !hasOwn(cur, p)) return false;
      cur = cur[p];
    }
    return true;
  };

  const put = (name, value) => {
    for (const n of group(name)) {
      if (isBad(n)) continue;
      const [cur, key] = place(out, n);
      const prev = hasOwn(cur, key) ? cur[key] : undefined;
      if (prev === undefined || typeof prev === 'boolean' || boolSet.has(n)) {
        cur[key] = value;
      } else if (Array.isArray(prev)) {
        prev.push(value);
      } else {
        cur[key] = [prev, value];
      }
    }
  };

  // Decides what a value-taking option gets from the following word.
  const take = (kind, name, next) => {
    const usable = next !== undefined && !isOpt(next);
    if (kind === 'string') return usable ? { value: next, used: 1 } : { value: '', used: 0 };
    if (kind === 'bool') {
      return next === 'true' || next === 'false'
        ? { value: next === 'true', used: 1 }
        : { value: true, used: 0 };
    }
    return usable ? { value: coerce(name, next), used: 1 } : { value: true, used: 0 };
  };

  // True when an undeclared option is rejected by `unknown`.
  const rejected = (name, argText) => unknown !== null && !known(name) && unknown(argText) === false;

  const loose = (word) => {
    if (unknown && unknown(word) === false) return;
    out._.push(coerce(null, word));
  };

  const longOpt = (word, i) => {
    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      if (rejected(name, word)) return i;
      put(name, isBoolDecl(name) ? text !== 'false' : coerce(name, text));
      return i;
    }

    if (body.startsWith('no-') && body.length > 3) {
      const name = body.slice(3);
      if (!rejected(name, word)) put(name, false);
      return i;
    }

    const kind = isStr(body) ? 'string' : isBoolNext(body) ? 'bool' : 'other';
    const { value, used } = take(kind, body, words[i + 1]);
    if (!rejected(body, word)) put(body, value);
    return i + used;
  };

  const shortOpt = (word, i) => {
    const body = word.slice(1);
    let j = 0;
    while (true) {
      const ch = body[j];
      const rest = body.slice(j + 1);

      // Last letter in the group: it may take the next word.
      if (rest === '') {
        const kind = isStr(ch) ? 'string' : isBoolDecl(ch) ? 'bool' : 'other';
        const { value, used } = take(kind, ch, words[i + 1]);
        if (!rejected(ch, '-' + ch)) put(ch, value);
        return i + used;
      }

      // Attached value: rest starts with punctuation or ends in a digit.
      if (/^[\p{P}\p{S}]/u.test(rest) || /\d$/.test(rest)) {
        const text = rest.startsWith('=') ? rest.slice(1) : rest;
        if (!rejected(ch, '-' + ch + rest)) {
          put(ch, isBoolDecl(ch) ? text !== 'false' : coerce(ch, text));
        }
        return i;
      }

      // Plain grouped flag.
      if (!rejected(ch, '-' + ch)) put(ch, isStr(ch) ? '' : true);
      j++;
    }
  };

  // Mode: 'normal' parses options; 'stopped' keeps words as text after a loose
  // word under stopEarly; 'term' is after a `--` marker.
  let mode = 'normal';
  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (mode === 'term') {
      (terminator ? out['--'] : out._).push(word);
      continue;
    }
    if (mode === 'stopped') {
      if (word === '--') mode = 'term';
      else out._.push(word);
      continue;
    }
    if (word === '--') {
      mode = 'term';
      continue;
    }
    if (!isOpt(word)) {
      loose(word);
      if (stopEarly) mode = 'stopped';
      continue;
    }
    i = word.startsWith('--') ? longOpt(word, i) : shortOpt(word, i);
  }

  // Fill defaults, then false for declared booleans, only where nothing was given.
  const fill = (key, value) => {
    const members = [...group(key)].filter((m) => !isBad(m));
    if (members.length === 0 || members.some((m) => isSet(out, m))) return;
    for (const m of members) {
      const [cur, last] = place(out, m);
      cur[last] = Array.isArray(value) ? [...value] : value;
    }
  };
  for (const [key, value] of Object.entries(opts.default ?? {})) fill(key, value);
  for (const key of boolSet) if (isBoolDecl(key)) fill(key, false);

  return out;
}
```