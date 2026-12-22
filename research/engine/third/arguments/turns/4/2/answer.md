```javascript
// argv.js: turn the words typed after a command into an options object.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const NUMBER = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?|0x[0-9a-fA-F]+)$/;
const LETTER = /^[A-Za-z]$/;
const WORD_CHAR = /^[A-Za-z0-9_]$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object';
const toList = (v) =>
  v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)];
// One or two dashes followed by a non-dash. "-" and "--" are not option-like.
const isOptionLike = (w) => /^--?[^-]/.test(w);
const hasForbidden = (keys) => keys.some((k) => FORBIDDEN.has(k));

const hasPath = (root, keys) => {
  let node = root;
  for (let k = 0; k < keys.length - 1; k++) {
    if (!hasOwn(node, keys[k]) || !isObject(node[keys[k]])) return false;
    node = node[keys[k]];
  }
  return hasOwn(node, keys[keys.length - 1]);
};

const setPath = (root, keys, value, replace) => {
  let node = root;
  for (let k = 0; k < keys.length - 1; k++) {
    const key = keys[k];
    if (!hasOwn(node, key) || !isObject(node[key])) node[key] = {};
    node = node[key];
  }
  const last = keys[keys.length - 1];
  if (!hasOwn(node, last)) node[last] = value;
  else if (replace || typeof node[last] === 'boolean') node[last] = value;
  else if (Array.isArray(node[last])) node[last].push(value);
  else node[last] = [node[last], value];
};

export default function parse(args = [], opts = {}) {
  const cfg = opts ?? {};
  const words = Array.from(args ?? [], String);
  const strings = new Set(toList(cfg.string));
  const boolNames = [...new Set(toList(cfg.boolean))];
  const boolSet = new Set(boolNames);
  const boolAll = cfg.boolean === true;
  const defaults = isObject(cfg.default) ? cfg.default : {};
  const unknown = typeof cfg.unknown === 'function' ? cfg.unknown : null;
  const stopEarly = cfg.stopEarly === true;
  const dashKey = cfg['--'] === true;

  // Alias groups: every name maps to the Set of all names it is linked to.
  const groups = new Map();
  const groupOf = (n) => groups.get(n) ?? new Set([n]);
  const link = (a, b) => {
    const ga = groupOf(a);
    const gb = groupOf(b);
    if (ga === gb) return;
    for (const n of gb) {
      ga.add(n);
      groups.set(n, ga);
    }
    groups.set(a, ga);
  };
  for (const [name, targets] of Object.entries(cfg.alias ?? {})) {
    for (const t of toList(targets)) link(name, t);
  }

  const knownNames = new Set([...strings, ...boolSet, ...groups.keys()]);
  const group = (n) => [...groupOf(n)];
  const anyIn = (set, n) => group(n).some((x) => set.has(x));
  const isBoolOpt = (n) => anyIn(boolSet, n);
  const isStrOpt = (n) => anyIn(strings, n);
  const coerce = (n, text) =>
    isStrOpt(n) ? text : NUMBER.test(text) ? Number(text) : text;
  const reject = (known, arg) => !known && unknown !== null && unknown(arg) === false;
  const knownLong = (name, hasEq) => knownNames.has(name) || (boolAll && !hasEq);

  const out = {};
  const positional = [];
  const afterDash = [];
  out._ = positional;
  if (dashKey) out['--'] = afterDash;

  const setOpt = (name, value) => {
    const replace = isBoolOpt(name);
    for (const n of group(name)) {
      const keys = n.split('.');
      if (hasForbidden(keys)) continue;
      setPath(out, keys, value, replace);
    }
  };

  // Listed booleans are set before any word is read.
  for (const n of boolNames) {
    setOpt(n, hasOwn(defaults, n) ? defaults[n] : false);
  }

  let stopped = false;
  let dashSeen = false;

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (dashSeen) {
      afterDash.push(arg);
      continue;
    }
    if (arg === '--') {
      dashSeen = true;
      continue;
    }
    if (stopped) {
      positional.push(arg);
      continue;
    }

    // Plain word (includes "" and a lone "-").
    if (!arg.startsWith('-') || arg === '-') {
      if (stopEarly) stopped = true;
      if (unknown !== null && unknown(arg) === false) continue;
      positional.push(coerce('_', arg));
      continue;
    }

    // Long option.
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq > 0) {
        const name = body.slice(0, eq);
        const text = body.slice(eq + 1);
        if (reject(knownLong(name, true), arg)) continue;
        setOpt(name, boolSet.has(name) ? text !== 'false' : coerce(name, text));
        continue;
      }

      if (body.startsWith('no-') && body.length > 3) {
        const name = body.slice(3);
        if (!reject(knownLong(name, false), arg)) setOpt(name, false);
        continue;
      }

      const name = body;
      const takesBool = boolAll || isBoolOpt(name);
      const hasNext = i + 1 < words.length;
      const nxt = hasNext ? words[i + 1] : undefined;
      let value;
      let took = false;

      if (takesBool) {
        if (nxt === 'true' || nxt === 'false') {
          value = nxt === 'true';
          took = true;
        } else {
          value = isStrOpt(name) ? '' : true;
        }
      } else if (hasNext && nxt !== '--' && !isOptionLike(nxt)) {
        value = coerce(name, nxt);
        took = true;
      } else {
        value = isStrOpt(name) ? '' : true;
      }

      const drop = reject(knownLong(name, false), arg);
      if (took) i++;
      if (!drop) setOpt(name, value);
      continue;
    }

    // Single-dash group, e.g. -abc, -n5, -a/b, -5.
    const shorts = arg.slice(1);
    for (let j = 0; j < shorts.length; j++) {
      const c = shorts[j];
      const rest = shorts.slice(j + 1);
      const last = j === shorts.length - 1;
      const next = shorts[j + 1];
      let value;
      let took = false;
      let ended = false;

      if (LETTER.test(c) && rest.startsWith('=')) {
        value = coerce(c, rest.slice(1));
        ended = true;
      } else if (LETTER.test(c) && /\d\.?$/.test(rest)) {
        value = coerce(c, rest);
        ended = true;
      } else if (rest === '-') {
        value = coerce(c, rest);
        ended = true;
      } else if (next !== undefined && !WORD_CHAR.test(next) && j + 2 < shorts.length) {
        value = coerce(c, rest);
        ended = true;
      } else if (last) {
        const hasNext = i + 1 < words.length;
        const nxt = hasNext ? words[i + 1] : undefined;
        if (isBoolOpt(c)) {
          if (nxt === 'true' || nxt === 'false') {
            value = nxt === 'true';
            took = true;
          } else {
            value = isStrOpt(c) ? '' : true;
          }
        } else if (hasNext && nxt !== '' && nxt !== '--' && !isOptionLike(nxt)) {
          value = coerce(c, nxt);
          took = true;
        } else {
          value = isStrOpt(c) ? '' : true;
        }
      } else {
        value = isStrOpt(c) ? '' : true;
      }

      const drop = reject(knownNames.has(c), arg);
      if (took) i++;
      if (!drop) setOpt(c, value);
      if (ended || took) break;
    }
  }

  if (!dashKey) positional.push(...afterDash);

  // Defaults fill options that were not given, without number conversion.
  for (const name of Object.keys(defaults)) {
    const keys = name.split('.');
    if (hasForbidden(keys) || hasPath(out, keys)) continue;
    setOpt(name, defaults[name]);
  }

  return out;
}
```