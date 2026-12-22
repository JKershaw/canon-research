```javascript
export default function parse(args = [], opts = {}) {
  opts = opts ?? {};
  const argv = Array.from(args ?? [], (a) => String(a));

  const toList = (x) => {
    if (x === undefined || x === null || typeof x === 'boolean') return [];
    return [].concat(x).map((v) => String(v));
  };

  const booleanAll = opts.boolean === true;
  const boolDirect = new Set(booleanAll ? [] : toList(opts.boolean));
  const strSet = new Set(toList(opts.string));
  const stopEarly = opts.stopEarly === true;
  const dashOn = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  // Aliases are one-way: setting `key` also sets each name listed under it.
  const aliasMap = new Map();
  for (const [key, targets] of Object.entries(opts.alias ?? {})) {
    for (const t of toList(targets)) {
      if (t === key) continue;
      if (!aliasMap.has(key)) aliasMap.set(key, []);
      const list = aliasMap.get(key);
      if (!list.includes(t)) list.push(t);
    }
  }
  const aliasesOf = (name) => aliasMap.get(name) ?? [];
  const neighborsOf = (name) => {
    const set = new Set(aliasesOf(name));
    for (const [k, vs] of aliasMap) if (vs.includes(name)) set.add(k);
    return [...set];
  };

  // Names that count as string / boolean, including their direct alias neighbours.
  const strNames = new Set(strSet);
  for (const s of strSet) for (const n of neighborsOf(s)) strNames.add(n);
  const boolNames = new Set(boolDirect);
  for (const b of boolDirect) for (const n of neighborsOf(b)) boolNames.add(n);

  // Only names listed in string, boolean or alias make an option known.
  const known = new Set([...strSet, ...boolDirect, ...aliasMap.keys()]);
  for (const vs of aliasMap.values()) for (const v of vs) known.add(v);

  const isStr = (n) => strNames.has(n);
  const isBool = (n) => boolNames.has(n);

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isSafe = (name) =>
    name !== '' &&
    name !== '_' &&
    name.split('.').every((seg) => seg !== '' && seg !== '__proto__' && seg !== 'constructor');

  const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/;
  const HEX = /^0[xX][0-9a-fA-F]+$/;
  const coerce = (s, text) => {
    if (text) return s;
    if (HEX.test(s)) return parseInt(s.slice(2), 16);
    if (NUMBER.test(s)) return Number(s);
    return s;
  };

  const isPunct = (ch) => !/[A-Za-z0-9_]/.test(ch);
  const isDigit = (ch) => /\d/.test(ch);

  // Can `w` be taken as the value of the preceding option?
  const takable = (w, single) => {
    if (w === undefined || w === '--') return false;
    if (w.startsWith('---')) return true;
    if (w.length > 1 && w[0] === '-') return false;
    if (w === '') return !single;
    return true;
  };

  const rejected = (text) => unknown !== null && unknown(text) === false;

  const out = { _: [] };
  if (dashOn) out['--'] = [];

  // Set a value at a (possibly dotted) path, applying the repeat rules.
  function setValue(name, value) {
    const parts = name.split('.');
    let o = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const p = parts[k];
      if (!hasOwn(o, p)) o[p] = {};
      else if (!isObj(o[p])) throw new TypeError(`Conflicting values for "${name}"`);
      o = o[p];
    }
    const last = parts[parts.length - 1];
    if (!hasOwn(o, last)) {
      o[last] = value;
      return;
    }
    const cur = o[last];
    if (isObj(cur)) throw new TypeError(`Conflicting values for "${name}"`);
    if (isBool(name) || typeof cur === 'boolean') o[last] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else o[last] = [cur, value];
  }

  // Assign to a name and the names it lists as aliases.
  function assign(name, value) {
    if (!isSafe(name)) return;
    setValue(name, value);
    for (const a of aliasesOf(name)) if (isSafe(a)) setValue(a, value);
  }

  // Set a default only where nothing has been typed.
  function putDefault(name, value) {
    const parts = name.split('.');
    let o = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const p = parts[k];
      if (!hasOwn(o, p)) o[p] = {};
      else if (!isObj(o[p])) return;
      o = o[p];
    }
    const last = parts[parts.length - 1];
    if (!hasOwn(o, last)) o[last] = Array.isArray(value) ? [...value] : value;
  }

  // A letter with no attached value and no value taken from the next word.
  const plainLetter = (c, cmd) => {
    if (!known.has(c) && rejected(cmd)) return;
    assign(c, isStr(c) ? '' : true);
  };

  // A letter whose value is attached within the same word.
  const attachedLetter = (c, value, cmd) => {
    if (!known.has(c) && rejected(cmd)) return;
    assign(c, coerce(value, isStr(c)));
  };

  // The last letter of a single-dash group, which may take the next word.
  const finalLetter = (c, cmd, i) => {
    const nxt = argv[i + 1];
    let val;
    if (isStr(c)) {
      if (takable(nxt, true)) val = argv[++i];
      else val = '';
    } else if (isBool(c)) {
      if (nxt === 'true' || nxt === 'false') {
        val = nxt === 'true';
        i++;
      } else val = true;
    } else if (takable(nxt, true)) {
      val = coerce(argv[++i], false);
    } else {
      val = true;
    }
    if (!known.has(c) && rejected(cmd)) return i;
    assign(c, val);
    return i;
  };

  // Read a single-dash group such as -abc, -n5, -p/tmp, -k=v. Returns the new index.
  const readGroup = (cmd, i) => {
    const group = cmd.slice(1);
    let j = 0;
    while (j < group.length) {
      const c = group[j];
      const rest = group.slice(j + 1);
      if (rest === '') return finalLetter(c, cmd, i);
      if (rest.length === 1 && isPunct(rest)) {
        if (rest === '-') {
          attachedLetter(c, '-', cmd);
          return i;
        }
        if (rest === '=') {
          attachedLetter(c, '', cmd);
          return i;
        }
        // A trailing punctuation character is an option of its own.
        plainLetter(c, cmd);
        return finalLetter(rest, cmd, i);
      }
      if (isPunct(rest[0]) || (!isDigit(c) && /\d$/.test(rest))) {
        attachedLetter(c, rest[0] === '=' ? rest.slice(1) : rest, cmd);
        return i;
      }
      plainLetter(c, cmd);
      j++;
    }
    return i;
  };

  let stopped = false;
  let dashed = false;
  const pushRaw = (w) => (dashOn ? out['--'].push(w) : out._.push(w));

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (dashed) {
      pushRaw(arg);
      continue;
    }
    if (arg === '--') {
      dashed = true;
      continue;
    }
    if (stopped) {
      out._.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq !== -1) {
        // --name=value
        const name = body.slice(0, eq);
        const val = body.slice(eq + 1);
        if (!isSafe(name)) continue;
        if (!known.has(name) && rejected(arg)) continue;
        if (boolDirect.has(name) && !isStr(name)) assign(name, val !== 'false');
        else assign(name, coerce(val, isStr(name)));
      } else if (body.length > 3 && body.startsWith('no-')) {
        // --no-name: always false, never takes the next word
        const name = body.slice(3);
        if (!isSafe(name)) continue;
        if (!booleanAll && !known.has(name) && rejected(arg)) continue;
        assign(name, false);
      } else {
        // --name [value]
        const name = body;
        const nxt = argv[i + 1];
        let val;
        if (isStr(name)) {
          if (booleanAll) {
            if (nxt === 'true' || nxt === 'false') {
              val = nxt === 'true';
              i++;
            } else val = '';
          } else if (takable(nxt, false)) {
            val = argv[++i];
          } else val = '';
        } else if (booleanAll || isBool(name)) {
          if (nxt === 'true' || nxt === 'false') {
            val = nxt === 'true';
            i++;
          } else val = true;
        } else if (takable(nxt, false)) {
          val = coerce(argv[++i], false);
        } else {
          val = true;
        }
        if (!isSafe(name)) continue;
        if (!booleanAll && !known.has(name) && rejected(arg)) continue;
        assign(name, val);
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      i = readGroup(arg, i);
    } else {
      // Loose word
      if (!rejected(arg)) out._.push(coerce(arg, strSet.has('_')));
      if (stopEarly) stopped = true;
    }
  }

  // Defaults: applied only where nothing was typed.
  const defaults = opts.default ?? {};
  for (const key of Object.keys(defaults)) {
    if (!isSafe(key)) continue;
    // A boolean's default counts only under the name listed in `boolean`.
    if (isBool(key) && !boolDirect.has(key)) continue;
    for (const n of [key, ...aliasesOf(key)]) {
      if (isSafe(n)) putDefault(n, defaults[key]);
    }
  }
  // Untyped booleans are false, including their aliases.
  for (const b of boolDirect) {
    for (const n of [b, ...neighborsOf(b)]) {
      if (isSafe(n)) putDefault(n, false);
    }
  }

  return out;
}
```