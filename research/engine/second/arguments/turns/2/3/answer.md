```javascript
// Command-line argument parser (ES module, no dependencies).

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const OPTION_LIKE_RE = /^-{1,2}[^-]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);

const toList = (v) => {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x) => typeof x === 'string');
  return [];
};

const hasPath = (root, name) => {
  let cur = root;
  for (const p of name.split('.')) {
    if (cur === null || typeof cur !== 'object' || !hasOwn(cur, p)) return false;
    cur = cur[p];
  }
  return true;
};

// Store `value` at a possibly dotted name, collecting repeated values.
function setPath(root, name, value, replace) {
  const parts = name.split('.');
  if (parts.length === 1) {
    if (name in Object.prototype) {
      throw new Error(`Reserved option name: "${name}"`);
    }
  } else if (parts.includes('__proto__') || parts.includes('constructor')) {
    return; // silently ignored inside a longer dotted name
  }

  let cur = root;
  for (let k = 0; k < parts.length - 1; k++) {
    const p = parts[k];
    if (!hasOwn(cur, p)) {
      cur[p] = {};
    } else if (cur[p] === null || typeof cur[p] !== 'object') {
      throw new Error(`Cannot set "${name}": "${p}" already holds a non-object value`);
    }
    cur = cur[p];
  }

  const last = parts[parts.length - 1];
  if (!hasOwn(cur, last)) cur[last] = value;
  else if (replace || typeof cur[last] === 'boolean') cur[last] = value;
  else if (Array.isArray(cur[last])) cur[last].push(value);
  else cur[last] = [cur[last], value];
}

/**
 * Parse command-line words into an object.
 * @param {string[]} args
 * @param {object} [opts]
 * @returns {object}
 */
export default function parse(args, opts) {
  const list = Array.isArray(args) ? args : [];
  const o = opts ?? {};
  const at = (k) => (k < list.length ? String(list[k]) : undefined);

  // ---- alias groups (union of linked names) ----
  const groups = new Map();
  const groupOf = (name) => groups.get(name) ?? new Set([name]);
  const link = (a, b) => {
    const sa = groups.get(a) ?? new Set([a]);
    groups.set(a, sa);
    const sb = groups.get(b) ?? new Set([b]);
    groups.set(b, sb);
    if (sa === sb) return;
    for (const x of sb) {
      sa.add(x);
      groups.set(x, sa);
    }
  };
  const aliasNames = new Set();
  const aliasEntries =
    typeof o.alias === 'object' && o.alias ? Object.entries(o.alias) : [];
  for (const [name, targets] of aliasEntries) {
    for (const t of toList(targets)) {
      link(name, t);
      aliasNames.add(name);
      aliasNames.add(t);
    }
  }

  // ---- option classes ----
  const boolAll = o.boolean === true;
  const boolListed = new Set(boolAll ? [] : toList(o.boolean));
  const stringListed = new Set(toList(o.string));
  const expand = (names) => {
    const s = new Set();
    for (const n of names) for (const x of groupOf(n)) s.add(x);
    return s;
  };
  const boolish = expand(boolListed);
  const stringish = expand(stringListed);
  const known = new Set([...boolListed, ...stringListed, ...aliasNames]);

  const unknownFn = typeof o.unknown === 'function' ? o.unknown : null;
  const keep = (arg) => !unknownFn || unknownFn(arg) !== false;

  const canTake = (next) =>
    next !== undefined && next !== '--' && !OPTION_LIKE_RE.test(next);

  const conv = (name, text) =>
    stringish.has(name) || !isNumeric(text) ? text : Number(text);

  // ---- result state ----
  const out = { _: [] };
  const given = new Set();

  const assign = (name, value) => {
    for (const n of groupOf(name)) {
      given.add(n);
      if (n === '_') out._.push(value);
      else setPath(out, n, value, boolish.has(n));
    }
  };

  // Handles "--..." words. Returns how many following words were consumed.
  const parseLong = (word, i) => {
    if (word.startsWith('--=') && word.indexOf('=', 3) !== -1) {
      throw new Error(`Malformed option: ${word}`);
    }

    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const text = body.slice(eq + 1);
      if (!known.has(name) && !keep(word)) return 0;
      if (name === '') return 0;
      assign(name, boolListed.has(name) ? text !== 'false' : conv(name, text));
      return 0;
    }

    const neg = /^no-(.+)$/.exec(body);
    const name = neg ? neg[1] : body;
    const next = at(i + 1);
    let value;
    let took = 0;

    if (neg) {
      value = false;
    } else if (boolAll || boolish.has(name)) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        took = 1;
      } else {
        value = true;
      }
    } else if (canTake(next)) {
      value = conv(name, next);
      took = 1;
    } else {
      value = stringish.has(name) ? '' : true;
    }

    // With boolean: true, no "--name" without "=" counts as unknown.
    if (known.has(name) || boolAll || keep(word)) assign(name, value);
    return took;
  };

  // Handles "-abc" style words. Returns how many following words were consumed.
  const parseShort = (word, i) => {
    const group = word.slice(1);
    let consumed = 0;

    for (let j = 0; j < group.length; j++) {
      const ch = group[j];
      const rest = group.slice(j + 1);
      let value;
      let took = 0;
      let inline = false;

      if (rest === '') {
        const next = at(i + 1);
        if (boolish.has(ch)) {
          if (next === 'true' || next === 'false') {
            value = next === 'true';
            took = 1;
          } else {
            value = true;
          }
        } else if (next !== '' && canTake(next)) {
          value = conv(ch, next);
          took = 1;
        } else {
          value = stringish.has(ch) ? '' : true;
        }
      } else if (
        rest[0] === '=' ||
        /\d\.?$/.test(rest) ||
        rest === '-' ||
        (rest.length > 1 && /^[^A-Za-z0-9_]/.test(rest))
      ) {
        inline = true;
        if (rest[0] === '=') {
          const text = rest.slice(1);
          value = boolListed.has(ch) ? text !== 'false' : conv(ch, text);
        } else {
          value = conv(ch, rest);
        }
      } else {
        value = stringish.has(ch) ? '' : true;
      }

      if (known.has(ch) || keep(word)) assign(ch, value);
      if (took) consumed = took;
      if (inline) break;
    }

    return consumed;
  };

  // ---- main scan ----
  const tail = [];
  let sep = false;
  let stopped = false;

  for (let i = 0; i < list.length; i++) {
    const word = String(list[i]);

    if (sep) {
      tail.push(word);
      continue;
    }
    if (stopped) {
      if (word === '--') sep = true;
      else out._.push(word);
      continue;
    }
    if (word === '--') {
      sep = true;
      continue;
    }
    if (word.startsWith('--')) {
      i += parseLong(word, i);
      continue;
    }
    if (word.length > 1 && word[0] === '-') {
      i += parseShort(word, i);
      continue;
    }

    // Ordinary word.
    if (keep(word)) {
      out._.push(stringish.has('_') || !isNumeric(word) ? word : Number(word));
    }
    if (o.stopEarly) stopped = true;
  }

  if (o['--'] === true) out['--'] = tail;
  else out._.push(...tail);

  // ---- defaults and boolean fill-in ----
  const defs = o.default ?? {};
  const filled = new Set();

  const fill = (name, value) => {
    const group = [...groupOf(name)];
    if (group.some((n) => given.has(n) || filled.has(n) || hasPath(out, n))) return;
    for (const n of group) {
      filled.add(n);
      if (n !== '_') setPath(out, n, value, false);
    }
  };

  // Listed booleans default to false unless a default exists under the listed name.
  for (const name of boolListed) {
    fill(name, hasOwn(defs, name) ? defs[name] : false);
  }

  // Other defaults. Defaults under a boolean's alias are ignored.
  for (const key of Object.keys(defs)) {
    if (key === '_' || boolish.has(key)) continue;
    fill(key, defs[key]);
  }

  return out;
}
```

Choices where the spec left room:
- The first ordinary word under `stopEarly` is handled like any other ordinary word (number conversion and `unknown` apply). Only the words after it are kept as raw strings.
- `--=value` (empty name) is passed to `unknown` if unrecognized, then ignored.
- An option named `no-x` is always read as `--no-x`, as the spec states, even if `no-x` is itself declared.
- `--name=value` and `-n=value` only apply the "false" rule to names listed in `boolean` by their exact name, as the spec states.
- Defaults are not applied when the target path is already present, so a default for `a` will not overwrite a parsed `--a.b`.