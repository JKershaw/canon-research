```javascript
// Command-line argument parser: turns the words typed after a command into an object.
// Built-ins only. Behaviour follows the rules in the module definition.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const HAS = Object.prototype.hasOwnProperty;
const DEC_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/; // small "e" only
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;                       // unsigned hex only
const LETTER_RE = /^\p{L}$/u;
const DIGIT_RE = /^[0-9]$/;

const hasOwn = (obj, key) => HAS.call(obj, key);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isLetter = (ch) => LETTER_RE.test(ch);
const isDigit = (ch) => DIGIT_RE.test(ch);
const isAlnum = (ch) => isLetter(ch) || isDigit(ch);
// Punctuation: anything that is not a letter, digit or underscore (spaces count).
const isPunct = (ch) => !isAlnum(ch) && ch !== '_';
// A word that is read as an option. "-5" is an option; "---x" is not; a lone "-" is not.
const isOptionWord = (w) => w.length > 1 && w[0] === '-' && !w.startsWith('---');

function toList(v) {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === 'string' || typeof v === 'number') return [String(v)];
  return [];
}

// Number conversion for values and loose words.
function toValue(s) {
  if (HEX_RE.test(s)) return parseInt(s.slice(2), 16);
  if (DEC_RE.test(s)) return Number(s);
  return s;
}

export default function parse(args = [], opts = {}) {
  const list = Array.isArray(args) ? args.map(String) : [];
  const o = opts !== null && typeof opts === 'object' ? opts : {};

  const stringSet = new Set(toList(o.string));
  const booleanSet = new Set(toList(o.boolean));
  const boolAll = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const ddOn = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const defaults = o.default !== null && typeof o.default === 'object' ? o.default : {};

  // Aliases are directed and do not chain: key -> its own list of alias names.
  const aliasMap = new Map();
  if (o.alias !== null && typeof o.alias === 'object') {
    for (const [name, targets] of Object.entries(o.alias)) {
      aliasMap.set(name, toList(targets));
    }
  }
  const aliasTargets = new Set();
  const boolAliases = new Set(); // names that are aliases of a declared boolean
  const strAliases = new Set();  // names that are aliases of a declared string
  for (const [name, targets] of aliasMap) {
    for (const t of targets) {
      aliasTargets.add(t);
      if (booleanSet.has(name)) boolAliases.add(t);
      if (stringSet.has(name)) strAliases.add(t);
    }
  }

  const isBool = (n) => booleanSet.has(n) || boolAliases.has(n);
  const isStr = (n) => stringSet.has(n) || strAliases.has(n);
  const isKnown = (n) =>
    stringSet.has(n) || booleanSet.has(n) || aliasMap.has(n) || aliasTargets.has(n);
  const group = (n) => [n, ...(aliasMap.get(n) || [])];
  // Value for an option typed with nothing after it.
  const noValue = (n) => (isStr(n) && !isBool(n) ? '' : true);
  // Whether an undeclared name is kept (unknown may reject it).
  const keep = (tok, known) => known || unknown === null || unknown(tok) !== false;

  const out = {};
  out._ = [];
  const dd = [];
  if (ddOn) out['--'] = dd;
  const restDest = ddOn ? dd : out._;

  // Writes a parsed value, handling dotted names, repeats and forbidden names.
  const setOption = (obj, path, value) => {
    const segs = path.split('.');
    if (segs.some((s) => FORBIDDEN.has(s))) return;
    let cur = obj;
    for (let x = 0; x < segs.length - 1; x++) {
      const s = segs[x];
      if (!hasOwn(cur, s)) cur[s] = {};
      else if (!isObj(cur[s])) {
        throw new TypeError(
          `Option "${path}" conflicts with the plain value already set for "${segs.slice(0, x + 1).join('.')}"`
        );
      }
      cur = cur[s];
    }
    const leaf = segs[segs.length - 1];
    if (!hasOwn(cur, leaf)) {
      cur[leaf] = value;
      return;
    }
    const prev = cur[leaf];
    if (isObj(prev)) {
      throw new TypeError(`Option "${path}" conflicts with nested options already set under it`);
    }
    if (isBool(path) || typeof prev === 'boolean') cur[leaf] = value;
    else if (Array.isArray(prev)) prev.push(value);
    else cur[leaf] = [prev, value];
  };

  // Writes a default only where nothing has been typed.
  const setDefault = (obj, path, value) => {
    const segs = path.split('.');
    if (segs.some((s) => FORBIDDEN.has(s))) return;
    let cur = obj;
    for (let x = 0; x < segs.length - 1; x++) {
      const s = segs[x];
      if (!hasOwn(cur, s)) cur[s] = {};
      else if (!isObj(cur[s])) return; // a typed plain value wins
      cur = cur[s];
    }
    const leaf = segs[segs.length - 1];
    if (!hasOwn(cur, leaf)) cur[leaf] = value;
  };

  // Looks at the word after option at index i and decides whether it is the value.
  // Returns { value } if taken, or null if not.
  const takeNext = (i, name, isDouble) => {
    if (i + 1 >= list.length) return null;
    const w = list[i + 1];
    if (isBool(name) || (boolAll && isDouble)) {
      if (w === 'true') return { value: true };
      if (w === 'false') return { value: false };
      return null;
    }
    if (isOptionWord(w)) return null;
    if (w === '' && !isDouble) return null;
    return { value: isStr(name) ? w : toValue(w) };
  };

  // Double-dash words: --name, --name=value, --no-name, --name value.
  const parseLong = (i) => {
    const tok = list[i];
    const eq = tok.indexOf('=');

    if (eq !== -1) {
      const name = tok.slice(2, eq);
      const raw = tok.slice(eq + 1);
      let value;
      if (booleanSet.has(name)) value = raw !== 'false';
      else if (isStr(name)) value = raw;
      else value = toValue(raw);
      if (keep(tok, isKnown(name))) {
        for (const t of group(name)) setOption(out, t, value);
      }
      return i;
    }

    if (tok.startsWith('--no-')) {
      const name = tok.slice(5);
      if (keep(tok, isKnown(name) || boolAll)) {
        for (const t of group(name)) setOption(out, t, false);
      }
      return i;
    }

    const name = tok.slice(2);
    const known = isKnown(name) || boolAll;
    const taken = takeNext(i, name, true);
    const value = taken ? taken.value : noValue(name);
    if (keep(tok, known)) {
      for (const t of group(name)) setOption(out, t, value);
    }
    return taken ? i + 1 : i;
  };

  // Single-dash groups: -abc, -n5, -p/tmp, -k=v, -1.5, -p/, -a_b, and so on.
  const parseShort = (i) => {
    const tok = list[i];
    const chars = Array.from(tok.slice(1));
    let j = i;

    const emit = (name, value) => {
      if (keep(tok, isKnown(name))) {
        for (const t of group(name)) setOption(out, t, value);
      }
    };

    let k = 0;
    while (k < chars.length) {
      const c = chars[k];
      const after = chars.slice(k + 1);

      // Last character of the group.
      if (after.length === 0) {
        if (isPunct(c)) {
          emit(c, noValue(c));
        } else {
          const taken = takeNext(i, c, false);
          if (taken) {
            emit(c, taken.value);
            j = i + 1;
          } else {
            emit(c, noValue(c));
          }
        }
        break;
      }

      const rest = after.join('');

      // A single trailing punctuation character (other than - or =) is its own option.
      if (after.length === 1 && isPunct(rest) && rest !== '-' && rest !== '=') {
        emit(c, noValue(c));
        emit(rest, noValue(rest));
        break;
      }

      if (isAlnum(c)) {
        // Rest starts with punctuation: it becomes the value (one leading = dropped).
        if (isPunct(after[0])) {
          const v = rest[0] === '=' ? rest.slice(1) : rest;
          emit(c, isStr(c) ? v : toValue(v));
          break;
        }
        // A letter whose rest ends in a number takes the whole rest.
        if (isLetter(c) && isDigit(after[after.length - 1])) {
          emit(c, isStr(c) ? rest : toValue(rest));
          break;
        }
      }

      // Earlier options in the group are simply set.
      emit(c, noValue(c));
      k++;
    }
    return j;
  };

  let stopped = false;
  let afterDD = false;

  for (let i = 0; i < list.length; i++) {
    const w = list[i];

    if (afterDD) {
      restDest.push(w);
      continue;
    }
    if (w === '--') {
      afterDD = true;
      continue;
    }
    if (stopped) {
      out._.push(w);
      continue;
    }

    if (w.length > 1 && w[0] === '-') {
      i = w[1] === '-' ? parseLong(i) : parseShort(i);
      continue;
    }

    // Loose word.
    if (!unknown || unknown(w) !== false) {
      out._.push(isStr('_') ? w : toValue(w));
    }
    if (stopEarly) stopped = true;
  }

  // Defaults: a default under a boolean's alias is ignored.
  for (const [name, value] of Object.entries(defaults)) {
    if (boolAliases.has(name) && !booleanSet.has(name)) continue;
    for (const t of group(name)) setDefault(out, t, value);
  }

  // Untyped booleans without a default are false, aliases included.
  for (const name of booleanSet) {
    for (const t of group(name)) setDefault(out, t, false);
  }

  return out;
}
```