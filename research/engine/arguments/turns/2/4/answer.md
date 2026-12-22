```javascript
/**
 * Command-line argument parser.
 *
 * Where the definition left room, this module chooses:
 *  - A declared `boolean` option that never appears is set to false, unless
 *    `default` says otherwise, so flags always hold a real boolean.
 *  - A declared `string` option that never appears is left out of the result.
 *  - Words after `--` are kept as text and never turned into numbers.
 *  - After a stopping word (`stopEarly`), later words are kept as text and are
 *    not shown to `unknown`.
 *  - `--no-name` sets false without consulting `unknown`.
 *  - A name with a `__proto__` or `constructor` segment is dropped, but its
 *    value is still consumed so it can never become a loose word.
 *  - Aliased names share one value, and every name in an alias group is set together.
 */

const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor']);
const HEX_RE = /^([-+]?)0x([0-9a-f]+)$/i;
const DECIMAL_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const PUNCT_START_RE = /^[\p{P}\p{S}]/u;
const ENDS_IN_DIGIT_RE = /\d$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Turn numeric-looking text into a number. Anything else stays as text. */
function toValue(text) {
  const hex = HEX_RE.exec(text);
  if (hex) {
    const n = parseInt(hex[2], 16);
    return hex[1] === '-' ? -n : n;
  }
  return DECIMAL_RE.test(text) ? Number(text) : text;
}

/** A word that starts with a dash and has more after it is an option. */
const isOptionLike = (word) => word.length > 1 && word[0] === '-';

const isForbidden = (name) => name.split('.').some((part) => FORBIDDEN_NAMES.has(part));

const namesOf = (value) =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];

const copyDefault = (value) =>
  value !== null && typeof value === 'object' ? structuredClone(value) : value;

/**
 * Map every alias name to the full list of names it belongs with (itself included).
 */
function buildAliasGroups(alias) {
  const parent = new Map();

  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    let root = name;
    while (parent.get(root) !== root) root = parent.get(root);
    return root;
  };

  const join = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  if (alias && typeof alias === 'object') {
    for (const [key, targets] of Object.entries(alias)) {
      find(key);
      if (targets == null) continue;
      for (const target of [].concat(targets)) join(key, String(target));
    }
  }

  const byRoot = new Map();
  for (const name of parent.keys()) {
    const root = find(name);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(name);
  }

  const groups = new Map();
  for (const members of byRoot.values()) {
    for (const name of members) groups.set(name, members);
  }
  return groups;
}

export default function parse(args, opts) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const options = opts && typeof opts === 'object' ? opts : {};
  const stopEarly = options.stopEarly === true;
  const keepDashes = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const aliasGroups = buildAliasGroups(options.alias);
  const groupOf = (name) => aliasGroups.get(name) ?? [name];

  const stringNames = new Set();
  const booleanNames = new Set();
  for (const name of namesOf(options.string)) {
    for (const member of groupOf(name)) stringNames.add(member);
  }
  for (const name of namesOf(options.boolean)) {
    for (const member of groupOf(name)) booleanNames.add(member);
  }

  // Only names listed in string, boolean or alias are known. Names that only
  // appear in `default` still go to `unknown`.
  const known = new Set([...aliasGroups.keys(), ...stringNames, ...booleanNames]);
  const isBoolean = (name) => booleanNames.has(name);
  const isString = (name) => stringNames.has(name) && !booleanNames.has(name);

  const out = {};
  const loose = [];
  const seen = new Set();
  let stopped = false;

  /** Find the object and key for a (possibly dotted) name, creating parents. */
  function locate(path) {
    const parts = path.split('.');
    if (parts.some((part) => FORBIDDEN_NAMES.has(part))) return null;
    let obj = out;
    for (const part of parts.slice(0, -1)) {
      if (
        !hasOwn(obj, part) ||
        obj[part] === null ||
        typeof obj[part] !== 'object' ||
        Array.isArray(obj[part])
      ) {
        obj[part] = {};
      }
      obj = obj[part];
    }
    return { obj, key: parts[parts.length - 1] };
  }

  /** Store a value typed on the command line. Repeats collect into an array. */
  function put(path, value) {
    const spot = locate(path);
    if (!spot) return;
    const { obj, key } = spot;
    if (!seen.has(path)) {
      seen.add(path);
      obj[key] = value;
      return;
    }
    const current = hasOwn(obj, key) ? obj[key] : undefined;
    if (isBoolean(path) || typeof current === 'boolean' || current === undefined) {
      obj[key] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      obj[key] = [current, value];
    }
  }

  const setOption = (name, value) => {
    for (const member of groupOf(name)) put(member, value);
  };

  /** Ask `unknown` about an undeclared option. Known options are never asked. */
  const accept = (name, typed) => !unknown || known.has(name) || unknown(typed) !== false;

  /** A loose word: `unknown` may drop it. Otherwise it goes into `_`. */
  const takeWord = (arg) => {
    if (unknown && unknown(arg) === false) return;
    loose.push(toValue(arg));
    if (stopEarly) stopped = true;
  };

  // Defaults. Declared booleans default to false unless `default` gives a value.
  const defaults = new Map();
  if (options.default && typeof options.default === 'object') {
    for (const [name, value] of Object.entries(options.default)) {
      for (const member of groupOf(name)) defaults.set(member, value);
    }
  }
  for (const name of booleanNames) {
    if (!defaults.has(name)) defaults.set(name, false);
  }
  for (const [path, value] of defaults) {
    const spot = locate(path);
    if (spot) spot.obj[spot.key] = copyDefault(value);
  }

  let tail = null; // words after `--`, kept as text

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const hasNext = i + 1 < argv.length;
    const next = hasNext ? argv[i + 1] : undefined;

    if (stopped) {
      if (arg === '--') {
        tail = argv.slice(i + 1);
        break;
      }
      loose.push(arg);
      continue;
    }

    if (arg === '--') {
      tail = argv.slice(i + 1);
      break;
    }

    // Long option: --name, --name=value, --no-name
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);

      if (name === '') {
        takeWord(arg);
        continue;
      }

      if (eq !== -1) {
        const raw = body.slice(eq + 1);
        let value;
        if (isBoolean(name)) value = raw !== 'false';
        else if (isString(name)) value = raw;
        else value = toValue(raw);
        if (!isForbidden(name) && accept(name, arg)) setOption(name, value);
        continue;
      }

      if (!known.has(name) && name.startsWith('no-') && name.length > 3) {
        const target = name.slice(3);
        if (!isForbidden(target)) setOption(target, false);
        continue;
      }

      let value;
      if (isBoolean(name) || allBooleans) {
        if (hasNext && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (hasNext && !isOptionLike(next)) {
        i++;
        value = isString(name) ? next : toValue(next);
      } else {
        value = isString(name) ? '' : true;
      }
      if (!isForbidden(name) && accept(name, arg)) setOption(name, value);
      continue;
    }

    // Short options: -a, -abc, -n5, -p/tmp, -k=v
    if (arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k++) {
        const ch = arg[k];
        const rest = arg.slice(k + 1);

        // A letter takes the rest of the group as its value.
        if (rest && (PUNCT_START_RE.test(rest) || ENDS_IN_DIGIT_RE.test(rest))) {
          const raw = rest[0] === '=' ? rest.slice(1) : rest;
          let value;
          if (isBoolean(ch)) value = raw !== 'false';
          else if (isString(ch)) value = raw;
          else value = toValue(raw);
          if (!isForbidden(ch) && accept(ch, '-' + arg.slice(k))) setOption(ch, value);
          break;
        }

        const isLast = k === arg.length - 1;
        let value;
        if (!isLast) {
          value = isString(ch) ? '' : true;
        } else if (isBoolean(ch)) {
          if (hasNext && (next === 'true' || next === 'false')) {
            value = next === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (hasNext && !isOptionLike(next)) {
          i++;
          value = isString(ch) ? next : toValue(next);
        } else {
          value = isString(ch) ? '' : true;
        }
        if (!isForbidden(ch) && accept(ch, '-' + ch)) setOption(ch, value);
      }
      continue;
    }

    takeWord(arg);
  }

  const rest = tail ?? [];
  if (keepDashes) {
    out['--'] = rest;
    out._ = loose;
  } else {
    out._ = loose.concat(rest);
  }
  return out;
}
```