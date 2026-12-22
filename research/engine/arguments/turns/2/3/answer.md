```javascript
// argv.js — parse command-line words into an options object.

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX_RE = /^([-+]?)0x([0-9a-f]+)$/i;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isForbidden = (name) => name.split('.').some((p) => FORBIDDEN.has(p));
const isOptionWord = (w) => w.length > 1 && w[0] === '-';
const isValueWord = (w) => typeof w === 'string' && !isOptionWord(w);
const toList = (x) => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.map(String) : []);

// Numeric-looking text becomes a number; anything else stays text.
function toValue(s) {
  if (NUMBER_RE.test(s)) return Number(s);
  const h = HEX_RE.exec(s);
  if (h) {
    const n = parseInt(h[2], 16);
    return h[1] === '-' ? -n : n;
  }
  return s;
}

function readPath(obj, name) {
  let node = obj;
  for (const p of name.split('.')) {
    if (!isPlainObj(node) || !hasOwn(node, p)) return undefined;
    node = node[p];
  }
  return node;
}

function writePath(obj, name, value) {
  const parts = name.split('.');
  let node = obj;
  for (let j = 0; j < parts.length - 1; j++) {
    const p = parts[j];
    if (!hasOwn(node, p) || !isPlainObj(node[p])) node[p] = {};
    node = node[p];
  }
  node[parts[parts.length - 1]] = value;
}

// True if writing `name` would not overwrite anything already present.
function isFree(obj, name) {
  const parts = name.split('.');
  let node = obj;
  for (let j = 0; j < parts.length; j++) {
    if (!hasOwn(node, parts[j])) return true;
    if (j === parts.length - 1) return false;
    node = node[parts[j]];
    if (!isPlainObj(node)) return false;
  }
  return false;
}

export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const o = opts ?? {};

  // Alias groups: names linked transitively share one value.
  const graph = new Map();
  const link = (a, b) => {
    if (!graph.has(a)) graph.set(a, new Set());
    graph.get(a).add(b);
  };
  if (isPlainObj(o.alias)) {
    for (const [k, v] of Object.entries(o.alias)) {
      if (isForbidden(k)) continue;
      for (const n of toList(v)) {
        if (n === k || isForbidden(n)) continue;
        link(k, n);
        link(n, k);
      }
    }
  }
  const groupOf = (name) => {
    if (!graph.has(name)) return [name];
    const seen = new Set([name]);
    const queue = [name];
    for (let q = 0; q < queue.length; q++) {
      for (const n of graph.get(queue[q])) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    return [...seen].sort();
  };

  // Declarations. A string declaration wins over a boolean one.
  const strSet = new Set(toList(o.string).flatMap(groupOf));
  const boolSet = new Set(toList(o.boolean).flatMap(groupOf));
  const boolAll = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const dashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const known = new Set([...strSet, ...boolSet, ...graph.keys()]);
  const isStr = (n) => strSet.has(n);
  const isBool = (n) => !strSet.has(n) && boolSet.has(n);

  const out = {};
  const loose = [];
  const dashArr = [];
  const set = new Set(); // group keys set from argv

  const store = (name, value, explicitBool) => {
    const grp = groupOf(name);
    const key = grp[0];
    let next = value;
    if (set.has(key)) {
      const cur = readPath(out, key);
      if (explicitBool || typeof cur === 'boolean' || cur === undefined) next = value;
      else if (Array.isArray(cur)) next = [...cur, value];
      else next = [cur, value];
    }
    set.add(key);
    for (const n of grp) writePath(out, n, next);
  };

  const handleLoose = (w) => {
    if (unknown && unknown(w) === false) return;
    loose.push(toValue(w));
  };

  // Everything from index s on is text. The first `--` is removed; words
  // after it go to the `--` array when enabled, otherwise to `_`.
  const finishTail = (s) => {
    const k = words.indexOf('--', s);
    for (const w of k === -1 ? words.slice(s) : words.slice(s, k)) loose.push(w);
    if (k !== -1) {
      const dest = dashDash ? dashArr : loose;
      for (const w of words.slice(k + 1)) dest.push(w);
    }
  };

  const handleLong = (i) => {
    const w = words[i];
    const body = w.slice(2);
    const eq = body.indexOf('=');
    let name = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);

    let negated = false;
    if (inline === undefined && !known.has(name) && name.startsWith('no-') && name.length > 3) {
      name = name.slice(3);
      negated = true;
    }
    if (name === '') return i + 1;

    const str = isStr(name);
    const bool = !str && (boolSet.has(name) || (boolAll && inline === undefined));
    let value;
    let used = 0;

    if (negated) {
      value = false;
    } else if (inline !== undefined) {
      if (bool) value = inline !== 'false';
      else value = str ? inline : toValue(inline);
    } else if (bool) {
      const nx = words[i + 1];
      if (nx === 'true' || nx === 'false') {
        value = nx === 'true';
        used = 1;
      } else {
        value = true;
      }
    } else if (isValueWord(words[i + 1])) {
      value = str ? words[i + 1] : toValue(words[i + 1]);
      used = 1;
    } else {
      value = str ? '' : true;
    }

    const next = i + 1 + used;
    if (isForbidden(name)) return next;
    if (!known.has(name) && unknown && unknown(w) === false) return next;
    store(name, value, bool);
    return next;
  };

  const handleShort = (i) => {
    const w = words[i];
    const chars = Array.from(w.slice(1));
    const items = [];
    let used = 0;

    for (let j = 0; j < chars.length; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      if (rest === '') {
        // Last letter: may take the next word.
        const nx = words[i + 1];
        let value;
        if (isBool(name)) {
          if (nx === 'true' || nx === 'false') {
            value = nx === 'true';
            used = 1;
          } else {
            value = true;
          }
        } else if (isValueWord(nx)) {
          value = isStr(name) ? nx : toValue(nx);
          used = 1;
        } else {
          value = isStr(name) ? '' : true;
        }
        items.push({ name, value, bool: isBool(name) });
      } else if (/^[^\p{L}\p{N}]/u.test(rest) || /\d$/.test(rest)) {
        // Attached value takes the rest of the group.
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        const value = isBool(name) ? raw !== 'false' : isStr(name) ? raw : toValue(raw);
        items.push({ name, value, bool: isBool(name) });
        break;
      } else {
        items.push({ name, value: isStr(name) ? '' : true, bool: isBool(name) });
      }
    }

    const next = i + 1 + used;
    if (items.some((it) => !known.has(it.name)) && unknown && unknown(w) === false) return next;
    for (const it of items) store(it.name, it.value, it.bool);
    return next;
  };

  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (w === '--') {
      finishTail(i);
      break;
    }
    if (!isOptionWord(w)) {
      handleLoose(w);
      i++;
      if (stopEarly) {
        finishTail(i);
        break;
      }
    } else if (w.startsWith('--')) {
      i = handleLong(i);
    } else {
      i = handleShort(i);
    }
  }

  // Defaults fill in only what argv did not set.
  for (const [name, val] of Object.entries(isPlainObj(o.default) ? o.default : {})) {
    if (isForbidden(name)) continue;
    const grp = groupOf(name);
    if (set.has(grp[0]) || !isFree(out, name)) continue;
    for (const n of grp) {
      if (isFree(out, n)) writePath(out, n, val);
    }
  }

  if (dashDash) out['--'] = dashArr;
  out._ = loose;
  return out;
}
```

Where the spec left things open, I chose:

- **Terminators:** `--` always ends option parsing. Under `stopEarly`, the first `--` anywhere in the tail is removed.
- **`unknown` and text:** `unknown` is not called on words after a terminator or after a `stopEarly` stop, since those are untouched text.
- **Clusters:** For a cluster like `-abc`, `unknown` receives the whole typed token once. If it returns `false`, the whole token and any value it took are dropped.
- **`--no-` names:** `--no-name` is treated literally if `no-name` is itself declared. `--no-name=value` is treated as the literal name `no-name`, not as a negation.
- **`boolean: true`:** Double-dash options without `=` become boolean for parsing and repeat handling. They are still undeclared for `unknown`, because only names count as declared.
- **Conflicts:** If a name is declared both `string` and `boolean`, `string` wins. Dotted names overwrite an existing non-object value at an intermediate path. Defaults never overwrite argv values or anything already present.
- **Forbidden names:** Option names with a `__proto__`, `constructor`, or `prototype` segment are dropped. Their values are still consumed so they don't leak into `_`. This covers `prototype` as well as the two names in the spec.