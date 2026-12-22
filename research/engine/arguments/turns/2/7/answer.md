```javascript
// parse.js — command-line argument parser (ES module, Node.js built-ins only)

const NUMBER = /^[-+]?(?:0x[0-9a-f]+|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)$/i;
const HEX = /^([-+]?)0x([0-9a-f]+)$/i;
// ASCII punctuation: ! through / , : through @ , [ through ` , { through ~
const PUNCT = /^[!-\/:-@\[-`{-~]/;
const TRAILING_DIGIT = /\d$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isForbidden = (name) => name.split('.').some((seg) => FORBIDDEN.has(seg));
// A word starting with '-' and having more after it is an option. '--' and '-' are not.
const isOptionWord = (w) => w !== undefined && w.length > 1 && w[0] === '-';

// Turn number-looking text into a number; leave everything else as text.
function coerce(text) {
  if (!NUMBER.test(text)) return text;
  const hex = HEX.exec(text);
  if (hex) {
    const n = parseInt(hex[2], 16);
    return hex[1] === '-' ? -n : n;
  }
  return Number(text);
}

function getPath(obj, name) {
  return name.split('.').reduce((cur, key) => (
    cur !== null && typeof cur === 'object' && hasOwn(cur, key) ? cur[key] : undefined
  ), obj);
}

// Store a value at a (possibly dotted) name, collecting repeats into arrays.
function assignPath(obj, name, value, isBoolean) {
  const parts = name.split('.');
  const key = parts.pop();
  let cur = obj;
  for (const part of parts) {
    if (!hasOwn(cur, part) || !isPlainObject(cur[part])) cur[part] = {};
    cur = cur[part];
  }
  if (!hasOwn(cur, key) || cur[key] === undefined) {
    cur[key] = value;
    return;
  }
  const prev = cur[key];
  if (isBoolean || prev === true || prev === false) {
    cur[key] = value;               // boolean options: latest value wins
  } else if (Array.isArray(prev)) {
    prev.push(value);
  } else {
    cur[key] = [prev, value];
  }
}

export default function parse(args, opts) {
  const o = opts ?? {};
  const argv = Array.from(args ?? [], String);

  // Normalise option lists.
  const listOf = (x) => (x === undefined || x === null || typeof x === 'boolean')
    ? []
    : (Array.isArray(x) ? x : [x]).map(String);

  const stringSet = new Set(listOf(o.string));
  const boolSet = new Set(listOf(o.boolean));
  const boolAll = o.boolean === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const stopEarly = Boolean(o.stopEarly);
  const dashOption = Boolean(o['--']);

  // Alias groups: links are symmetric, and a group is everything reachable from a name.
  const adjacency = new Map();
  const aliasNames = new Set();
  const link = (a, b) => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a).add(b);
    adjacency.get(b).add(a);
  };
  for (const [key, target] of Object.entries(o.alias ?? {})) {
    aliasNames.add(key);
    for (const name of listOf(target)) {
      aliasNames.add(name);
      link(key, name);
    }
  }

  const group = (name) => {
    const seen = new Set([name]);
    const queue = [name];
    while (queue.length) {
      const current = queue.pop();
      for (const next of adjacency.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    return [...seen];
  };

  const isKnown = (name) => group(name).some(
    (n) => stringSet.has(n) || boolSet.has(n) || aliasNames.has(n),
  );
  const isString = (name) => group(name).some((n) => stringSet.has(n));
  const isBoolDeclared = (name) => group(name).some((n) => boolSet.has(n));

  // Value for an option written with '=' or attached to a letter.
  const explicitValue = (name, text, isBoolean) => {
    if (isBoolean) return text !== 'false';
    if (isString(name)) return text;
    return coerce(text);
  };

  // Value taken from the following word, if this option takes it.
  // Returns [value, wordsConsumed].
  const takeNext = (name, next, isBoolean) => {
    if (isBoolean) {
      if (next === 'true' || next === 'false') return [next === 'true', 1];
      return [true, 0];
    }
    const canTake = next !== undefined && !isOptionWord(next);
    if (isString(name)) return canTake ? [next, 1] : ['', 0];
    return canTake ? [coerce(next), 1] : [true, 0];
  };

  const out = {};
  const positional = [];
  const dashWords = [];
  let stopped = false;
  let dashMode = false;

  // Apply one option, after the unknown() filter.
  const emit = (name, value, isBoolean, raw) => {
    if (isForbidden(name)) return;
    if (!isKnown(name) && unknown && unknown(raw) === false) return;
    for (const n of group(name)) {
      if (!isForbidden(n)) assignPath(out, n, value, isBoolean);
    }
  };

  let i = 0;
  while (i < argv.length) {
    const w = argv[i];
    i++;

    if (dashMode) {
      dashWords.push(w);
      continue;
    }
    if (stopped) {
      if (w === '--') dashMode = true;
      else positional.push(w);
      continue;
    }
    if (w === '--') {
      dashMode = true;
      continue;
    }

    if (w.startsWith('--')) {
      const body = w.slice(2);
      const eq = body.indexOf('=');

      if (eq >= 0) {
        const name = body.slice(0, eq);
        if (name === '') continue;
        const isBoolean = isBoolDeclared(name);
        emit(name, explicitValue(name, body.slice(eq + 1), isBoolean), isBoolean, w);
      } else if (body.startsWith('no-') && body.length > 3) {
        // --no-name: always false, never takes the next word.
        const name = body.slice(3);
        emit(name, false, isBoolDeclared(name), w);
      } else {
        const name = body;
        const isBoolean = isBoolDeclared(name) || boolAll;
        const [value, used] = takeNext(name, argv[i], isBoolean);
        i += used;
        emit(name, value, isBoolean, w);
      }
      continue;
    }

    if (isOptionWord(w)) {
      // Single-dash group: letters are separate options.
      const body = w.slice(1);
      for (let j = 0; j < body.length; j++) {
        const ch = body[j];
        const rest = body.slice(j + 1);
        const isBoolean = isBoolDeclared(ch);

        if (rest && (PUNCT.test(rest) || TRAILING_DIGIT.test(rest))) {
          // The rest of the group is this letter's value.
          const text = rest[0] === '=' ? rest.slice(1) : rest;
          emit(ch, explicitValue(ch, text, isBoolean), isBoolean, '-' + ch + rest);
          break;
        }

        if (j === body.length - 1) {
          // Last letter: may take the next word.
          const [value, used] = takeNext(ch, argv[i], isBoolean);
          i += used;
          emit(ch, value, isBoolean, '-' + ch);
        } else {
          // Earlier letter: a flag, or empty text if it is a string option.
          emit(ch, isString(ch) ? '' : true, isBoolean, '-' + ch);
        }
      }
      continue;
    }

    // Loose word.
    if (!(unknown && unknown(w) === false)) positional.push(coerce(w));
    if (stopEarly) stopped = true;
  }

  // Defaults fill in only what was not given.
  for (const [key, value] of Object.entries(o.default ?? {})) {
    if (isForbidden(key)) continue;
    const names = group(key).filter((n) => !isForbidden(n));
    const present = names.some((n) => getPath(out, n) !== undefined);
    if (!present) {
      for (const n of names) assignPath(out, n, value, false);
    }
  }

  if (dashOption) out['--'] = dashWords;
  else positional.push(...dashWords);
  out._ = positional;

  return out;
}
```