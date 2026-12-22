```javascript
/**
 * Parse command-line words into an object.
 *
 * Choices made where the spec leaves room:
 * - Long options: `--name value`, `--name=value`, `--no-name` (declared booleans only).
 * - Short options: `-x value`, `-xvalue`, `-x=value`. A cluster like `-abc` sets
 *   each letter. A value-taking letter ends the cluster and takes the rest of it.
 * - `-` and negative numbers (`-5`) are plain words, not options.
 * - Words that belong to no option go to `_` as strings. Only option values are
 *   type-converted.
 * - A number is produced only when it prints back exactly as written, so `8080`
 *   becomes 8080, while `007` and `1.50` stay strings.
 * - `string` options take the next word unless it looks like an option (`--x`,
 *   `-x`). With no value at all they become ''. Booleans never consume a word.
 * - Undeclared options are boolean unless written `--name=value`. A default
 *   determines the kind: a boolean default makes a boolean, a number default makes
 *   a converted value option, and any other default makes a string option.
 * - Repeated options accumulate into an array. A single occurrence is a scalar.
 * - Declared booleans default to false unless `default` says otherwise. Strings
 *   are absent unless given or defaulted.
 * - `unknown(flag)` is called with `--name` or `-x` for each undeclared option.
 *   Returning `false` drops that option.
 * - `opts['--']: true` puts words after `--` in `result['--']`. Otherwise they go
 *   to `_`. The `--` token itself is never kept.
 * - Keys are written with `defineProperty`, so names like `__proto__` cannot
 *   pollute the prototype.
 */

const LONG = /^--[^=]/;
const SHORT = /^-[A-Za-z]/;
const FALSY = /^(|0|false|no|off)$/i;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

const toList = (v) =>
  v === undefined || v === null || typeof v === 'boolean'
    ? []
    : [].concat(v).map(String);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const put = (obj, key, value) =>
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

const looksLikeOption = (w) => w === '--' || LONG.test(w) || SHORT.test(w);

function coerce(s) {
  if (NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && String(n) === s) return n;
  }
  return s;
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) throw new TypeError('parse: args must be an array');
  const o = opts ?? {};
  const unknown = o.unknown;
  if (unknown !== undefined && typeof unknown !== 'function') {
    throw new TypeError('parse: opts.unknown must be a function');
  }

  const defaults = o.default ?? {};
  const allBools = o.boolean === true;
  const stopEarly = Boolean(o.stopEarly);
  const keepDashDash = Boolean(o['--']);

  // Alias groups: each name maps to the Set of all names linked to it.
  const groups = new Map();
  const groupOf = (name) => {
    let g = groups.get(name);
    if (g === undefined) {
      g = new Set([name]);
      groups.set(name, g);
    }
    return g;
  };
  for (const [name, targets] of Object.entries(o.alias ?? {})) {
    for (const target of toList(targets)) {
      const a = groupOf(name);
      const b = groupOf(target);
      if (a !== b) {
        for (const n of b) {
          a.add(n);
          groups.set(n, a);
        }
      }
    }
  }
  const aliasesOf = (name) => [...(groups.get(name) ?? [name])];
  const canon = (name) => (groups.has(name) ? [...groups.get(name)][0] : name);

  const declaredString = new Set(toList(o.string));
  const declaredBool = new Set(toList(o.boolean));
  for (const name of declaredString) {
    if (aliasesOf(name).some((n) => declaredBool.has(n))) {
      throw new TypeError(`parse: "${name}" is declared as both string and boolean`);
    }
  }

  const isDeclared = (name) =>
    aliasesOf(name).some(
      (n) => declaredString.has(n) || declaredBool.has(n) || hasOwn(defaults, n),
    );

  // How a name is parsed: 'string', 'boolean', 'value' (converted), or 'unknown'.
  const kindOf = (name) => {
    const names = aliasesOf(name);
    if (names.some((n) => declaredString.has(n))) return 'string';
    if (allBools || names.some((n) => declaredBool.has(n))) return 'boolean';
    const key = names.find((n) => hasOwn(defaults, n));
    if (key !== undefined) {
      const v = defaults[key];
      if (typeof v === 'boolean') return 'boolean';
      if (typeof v === 'number') return 'value';
      return 'string';
    }
    return 'unknown';
  };

  const result = {};
  const seen = new Set();

  // First assignment replaces the default. Later ones accumulate.
  const assign = (name, value) => {
    const key = canon(name);
    const first = !seen.has(key);
    seen.add(key);
    for (const n of aliasesOf(name)) {
      if (first) {
        put(result, n, value);
      } else {
        const cur = result[n];
        put(result, n, Array.isArray(cur) ? [...cur, value] : [cur, value]);
      }
    }
  };

  for (const name of declaredBool) {
    for (const n of aliasesOf(name)) put(result, n, false);
  }
  for (const [key, value] of Object.entries(defaults)) {
    for (const n of aliasesOf(key)) put(result, n, value);
  }

  const word = (k) => (k < args.length ? String(args[k]) : undefined);

  // Each take* function returns the index of the next unconsumed word.
  const takeLong = (tok, i) => {
    const eq = tok.indexOf('=');
    const name = eq === -1 ? tok.slice(2) : tok.slice(2, eq);
    const inline = eq === -1 ? undefined : tok.slice(eq + 1);
    const base = name.startsWith('no-') ? name.slice(3) : undefined;

    if (inline === undefined && base && !isDeclared(name) && kindOf(base) === 'boolean') {
      assign(base, false);
      return i + 1;
    }
    if (!isDeclared(name) && unknown?.(`--${name}`) === false) return i + 1;

    const kind = kindOf(name);
    if (kind === 'boolean') {
      assign(name, inline === undefined ? true : !FALSY.test(inline));
      return i + 1;
    }
    if (kind === 'unknown' && inline === undefined) {
      assign(name, true);
      return i + 1;
    }

    const convert = kind === 'string' ? (s) => s : coerce;
    if (inline !== undefined) {
      assign(name, convert(inline));
      return i + 1;
    }
    const next = word(i + 1);
    if (next !== undefined && !looksLikeOption(next)) {
      assign(name, convert(next));
      return i + 2;
    }
    // A value option with no value keeps its default.
    if (kind === 'string') assign(name, '');
    return i + 1;
  };

  const takeShort = (tok, i) => {
    const body = tok.slice(1);
    for (let j = 0; j < body.length; j++) {
      const ch = body[j];
      const rest = body.slice(j + 1);
      const attached = rest.startsWith('=') ? rest.slice(1) : undefined;

      if (!isDeclared(ch) && unknown?.(`-${ch}`) === false) {
        if (attached !== undefined) break;
        continue;
      }

      const kind = kindOf(ch);
      if (kind === 'boolean') {
        if (attached !== undefined) {
          assign(ch, !FALSY.test(attached));
          break;
        }
        assign(ch, true);
        continue;
      }
      if (kind === 'unknown') {
        if (attached !== undefined) {
          assign(ch, coerce(attached));
          break;
        }
        assign(ch, true);
        continue;
      }

      // string or value: the rest of the cluster, or the next word, is the value.
      const convert = kind === 'string' ? (s) => s : coerce;
      if (attached !== undefined || rest !== '') {
        assign(ch, convert(attached ?? rest));
        return i + 1;
      }
      const next = word(i + 1);
      if (next !== undefined && !looksLikeOption(next)) {
        assign(ch, convert(next));
        return i + 2;
      }
      if (kind === 'string') assign(ch, '');
      return i + 1;
    }
    return i + 1;
  };

  const positional = [];
  let dashdash = [];
  let i = 0;
  while (i < args.length) {
    const tok = String(args[i]);

    if (tok === '--') {
      const tail = args.slice(i + 1).map(String);
      if (keepDashDash) dashdash = tail;
      else positional.push(...tail);
      break;
    }

    if (!looksLikeOption(tok)) {
      if (stopEarly) {
        positional.push(...args.slice(i).map(String));
        break;
      }
      positional.push(tok);
      i++;
    } else if (tok.startsWith('--')) {
      i = takeLong(tok, i);
    } else {
      i = takeShort(tok, i);
    }
  }

  put(result, '_', positional);
  if (keepDashDash) put(result, '--', dashdash);
  return result;
}
```