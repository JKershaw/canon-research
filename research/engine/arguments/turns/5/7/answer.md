```javascript
// argv.js — turn command-line words into an object.
// Usage: import parse from './argv.js'; parse(process.argv.slice(2), opts)

const NUMBER_RE = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/; // lowercase e only
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;                       // no sign allowed
const LETTER_RE = /^[a-zA-Z]$/;
const DIGIT_RE = /^[0-9]$/;
const PUNCT_START_RE = /^[^a-zA-Z0-9_]/;                    // anything but a-z, 0-9, _
const PUNCT_ONE_RE = /^[^a-zA-Z0-9_]$/;
const ENDS_IN_NUMBER_RE = /[0-9]\.?$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const unique = (xs) => [...new Set(xs)];

const toList = (x) => {
  if (Array.isArray(x)) return x.map(String);
  if (typeof x === 'string' || typeof x === 'number') return [String(x)];
  return [];
};

const isForbidden = (path) => path.split('.').some((s) => FORBIDDEN.has(s));

const coerce = (s) => (NUMBER_RE.test(s) || HEX_RE.test(s) ? Number(s) : s);

// Can this word be the value of the option before it?
// Empty text only for double-dash options; dashed words only if they start with ---.
const eligible = (w, doubleDash) => {
  if (w === undefined) return false;
  if (w === '') return doubleDash;
  if (w.startsWith('---')) return true;
  return !(w.startsWith('-') && w.length > 1);
};

export default function parse(args, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const input = Array.isArray(args) ? args.map(String) : [];
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const globalBool = o.boolean === true;
  const booleanList = globalBool ? [] : toList(o.boolean);
  const booleanSet = new Set(booleanList);
  const defaults = o.default && typeof o.default === 'object' ? o.default : {};
  const dashOn = o['--'] === true;
  const stopEarly = o.stopEarly === true;

  // Alias table. Each key maps to its own list; lookups do not chain.
  const aliasMap = new Map();
  if (o.alias && typeof o.alias === 'object') {
    for (const k of Object.keys(o.alias)) aliasMap.set(k, toList(o.alias[k]));
  }

  // The names that set together when one of them is typed.
  // A name with its own alias entry uses that entry. Otherwise, if it is listed
  // as an alias, the last option that lists it is used (with that option's list).
  const groupOf = (n) => {
    if (aliasMap.has(n)) return unique([n, ...aliasMap.get(n)]);
    let owner = null;
    for (const [k, list] of aliasMap) if (list.includes(n)) owner = k;
    return owner === null ? [n] : unique([owner, ...aliasMap.get(owner)]);
  };

  const stringSet = new Set();
  for (const s of toList(o.string)) for (const m of groupOf(s)) stringSet.add(m);

  const knownNames = new Set([...stringSet, ...booleanSet]);
  for (const [k, list] of aliasMap) {
    knownNames.add(k);
    for (const x of list) knownNames.add(x);
  }

  const isStr = (n) => stringSet.has(n);
  const isBoolGroup = (n) => groupOf(n).some((m) => booleanSet.has(m));

  const out = {};
  const loose = [];
  const dashWords = [];
  out._ = loose;
  if (dashOn) out['--'] = dashWords;

  const acceptUnknown = (w) => unknown === null || unknown(w) !== false;

  // Decides whether a name's value is kept. Forbidden names are dropped without asking unknown.
  const admit = (name, w, declared) => {
    if (isForbidden(name)) return false;
    if (declared) return true;
    return acceptUnknown(w);
  };

  // Writes one value into the result with collection and nesting rules.
  const put = (path, value, replace) => {
    if (isForbidden(path)) return;
    const parts = path.split('.');
    let obj = out;
    for (const p of parts.slice(0, -1)) {
      if (!hasOwn(obj, p)) obj[p] = {};
      else if (!isPlainObject(obj[p])) {
        throw new TypeError(`--${path} cannot nest under "${p}", which already holds a plain value`);
      }
      obj = obj[p];
    }
    const last = parts[parts.length - 1];
    if (!hasOwn(obj, last)) obj[last] = value;
    else if (replace || obj[last] === true || obj[last] === false) obj[last] = value;
    else if (Array.isArray(obj[last])) obj[last].push(value);
    else obj[last] = [obj[last], value];
  };

  // Writes to every name in the group. Boolean options are replaced by the latest value.
  const setOption = (name, value) => {
    const replace = isBoolGroup(name);
    for (const m of groupOf(name)) {
      if (m === '_') loose.push(value);
      else put(m, value, replace);
    }
  };

  // Writes a default without collecting. Skips the write if a conflict is in the way.
  const setRaw = (path, value) => {
    if (isForbidden(path)) return;
    const parts = path.split('.');
    let obj = out;
    for (const p of parts.slice(0, -1)) {
      if (!hasOwn(obj, p)) obj[p] = {};
      else if (!isPlainObject(obj[p])) return;
      obj = obj[p];
    }
    obj[parts[parts.length - 1]] = value;
  };

  const hasPath = (path) => {
    let obj = out;
    for (const p of path.split('.')) {
      if (!isPlainObject(obj) || !hasOwn(obj, p)) return false;
      obj = obj[p];
    }
    return true;
  };

  // --name, --name=value, --no-name. Returns the index of the last word used.
  const readLong = (w, i) => {
    const body = w.slice(2);
    const eq = body.indexOf('=');
    const hasEq = eq !== -1;
    const name = hasEq ? body.slice(0, eq) : body;

    if (!hasEq && name.length > 3 && name.startsWith('no-')) {
      const target = name.slice(3);
      if (admit(target, w, knownNames.has(target) || globalBool)) setOption(target, false);
      return i;
    }

    const declared = knownNames.has(name) || (globalBool && !hasEq);
    const accept = admit(name, w, declared);
    const str = isStr(name);
    let value;

    if (hasEq) {
      const text = body.slice(eq + 1);
      if (str) value = text;
      else if (booleanSet.has(name)) value = text !== 'false';
      else value = coerce(text);
    } else if (isBoolGroup(name) || globalBool) {
      const nxt = input[i + 1];
      if (nxt === 'true' || nxt === 'false') {
        value = nxt === 'true';
        i++;
      } else {
        value = str ? '' : true;
      }
    } else if (eligible(input[i + 1], true)) {
      const nxt = input[i + 1];
      value = str ? nxt : coerce(nxt);
      i++;
    } else {
      value = str ? '' : true;
    }

    if (accept) setOption(name, value);
    return i;
  };

  // -abc groups. Returns the index of the last word used.
  const readShort = (w, i) => {
    const g = w.slice(1);
    let j = 0;
    while (j < g.length) {
      const ch = g[j];
      const rest = g.slice(j + 1);
      const str = isStr(ch);
      const declared = knownNames.has(ch);
      const attached = (text) => (str ? text : coerce(text));
      const restIsOnePunct = PUNCT_ONE_RE.test(rest);
      const restStartsPunct = PUNCT_START_RE.test(rest);

      // A final - or = is the value of the letter before it.
      if (restIsOnePunct && (rest === '-' || rest === '=')) {
        if (admit(ch, w, declared)) setOption(ch, attached(rest === '-' ? '-' : ''));
        return i;
      }

      // A letter takes the rest when it starts with punctuation or ends in a number.
      if (!restIsOnePunct && rest.length > 0 && LETTER_RE.test(ch) &&
          (restStartsPunct || ENDS_IN_NUMBER_RE.test(rest))) {
        const text = restStartsPunct && rest[0] === '=' ? rest.slice(1) : rest;
        if (admit(ch, w, declared)) setOption(ch, attached(text));
        return i;
      }

      // A digit takes the rest only when it starts with punctuation.
      if (!restIsOnePunct && rest.length > 0 && DIGIT_RE.test(ch) && restStartsPunct) {
        if (admit(ch, w, declared)) setOption(ch, attached(rest));
        return i;
      }

      // Plain option.
      const last = j === g.length - 1;
      if (!last) {
        if (admit(ch, w, declared)) setOption(ch, str ? '' : true);
        j++;
        continue;
      }

      // The last option may take the next word.
      const nxt = input[i + 1];
      let value;
      if (isBoolGroup(ch)) {
        if (nxt === 'true' || nxt === 'false') {
          value = nxt === 'true';
          i++;
        } else {
          value = str ? '' : true;
        }
      } else if (eligible(nxt, false)) {
        value = str ? nxt : coerce(nxt);
        i++;
      } else {
        value = str ? '' : true;
      }
      if (admit(ch, w, declared)) setOption(ch, value);
      j++;
    }
    return i;
  };

  // Main scan.
  let stopped = false;
  let dashSeen = false;
  const pushDash = (w) => (dashOn ? dashWords : loose).push(w);

  for (let i = 0; i < input.length; i++) {
    const w = input[i];

    if (dashSeen) {
      pushDash(w);
      continue;
    }
    if (stopped) {
      if (w === '--') dashSeen = true;
      else loose.push(w);
      continue;
    }
    if (w === '--') {
      dashSeen = true;
      continue;
    }
    if (w.startsWith('--')) {
      i = readLong(w, i);
      continue;
    }
    if (w.length > 1 && w[0] === '-') {
      i = readShort(w, i);
      continue;
    }

    // Loose word.
    if (acceptUnknown(w)) loose.push(isStr('_') ? w : coerce(w));
    if (stopEarly) stopped = true;
  }

  // Booleans not typed get false, or the default given under the name listed last in `boolean`.
  const boolGroups = new Map();
  for (const b of booleanList) {
    const members = groupOf(b);
    boolGroups.set([...members].sort().join('\0'), { members, decider: b });
  }
  for (const { members, decider } of boolGroups.values()) {
    if (members.some((m) => m !== '_' && hasPath(m))) continue;
    let start = false;
    if (hasOwn(defaults, decider)) {
      const d = defaults[decider];
      start = typeof d === 'string' ? coerce(d) : d;
    }
    for (const m of members) if (m !== '_') setRaw(m, start);
  }

  // Other defaults fill every name of an untyped option.
  for (const k of Object.keys(defaults)) {
    if (isBoolGroup(k)) continue;
    const members = groupOf(k).filter((m) => m !== '_');
    if (members.some((m) => hasPath(m))) continue;
    for (const m of members) setRaw(m, defaults[k]);
  }

  return out;
}
```

Choices I made where the definition left room:

- Forbidden names (`__proto__`, `constructor`) are dropped without calling `unknown`. Their values are still consumed according to the normal rules.
- `--no-name` calls `unknown` with the full word when `name` is undeclared, and skips the call when the option is declared or `boolean: true` is set.
- Defaults are applied after parsing, so they never collide with repeated values. A default under a boolean option only counts under the name listed last in `boolean`.
- If two options list the same alias, typing that alias uses the later option's whole alias group.
- A `string` option that is also `boolean` (or any `string` option under `boolean: true`) takes a following `true` or `false` as a real boolean.
- A nested write under a plain value throws a `TypeError`.
- Numbers accept a leading `+`, a trailing `.`, lowercase `e` exponents, and `0x`/`0X` hex without a sign.