This is a parser in the style of `minimist`, with no dependencies.

```js
const list = (v) => [v ?? []].flat().filter((x) => typeof x === 'string');
const isNumber = (s) => Number.isFinite(Number(s)) && String(Number(s)) === s;
const convert = (s) => (isNumber(s) ? Number(s) : s);
const isValue = (s) => s !== undefined && (s === '-' || !s.startsWith('-') || isNumber(s));

export default function parse(args, opts = {}) {
  const strings = new Set(list(opts.string));
  const booleans = new Set(list(opts.boolean));
  const allBooleans = opts.boolean === true;
  const defaults = new Map(Object.entries(opts.default ?? {}));

  // Every name maps to the full set of names that mean the same option.
  const groups = new Map();
  const group = (name) => groups.get(name) ?? [name];
  for (const [name, aliases] of Object.entries(opts.alias ?? {})) {
    const merged = new Set([name, ...list(aliases)].flatMap(group));
    for (const n of merged) groups.set(n, merged);
  }
  const names = (name) => [...group(name)];
  const isString = (name) => names(name).some((n) => strings.has(n));
  const isBoolean = (name) => names(name).some((n) => booleans.has(n));
  const isKnown = (name) =>
    names(name).some((n) => strings.has(n) || booleans.has(n) || defaults.has(n) || groups.has(n));

  const out = { _: [] };
  if (opts['--']) out['--'] = [];

  const write = (name, value) => {
    for (const n of names(name)) {
      if (n !== '_' && n !== '__proto__' && !(opts['--'] && n === '--')) out[n] = value;
    }
  };

  const set = (name, raw, arg) => {
    const bare = raw === undefined || typeof raw === 'boolean';
    if (!isKnown(name) && !(allBooleans && bare) && opts.unknown?.(arg) === false) return;

    let value;
    if (isString(name)) value = raw ?? '';
    else if (isBoolean(name)) value = raw === undefined ? true : raw !== false && raw !== 'false';
    else value = raw === undefined ? true : typeof raw === 'string' ? convert(raw) : raw;

    // Repeated options collect into an array. Flags just take the last value.
    if (Object.hasOwn(out, name) && !isBoolean(name)
        && !(typeof value === 'boolean' && typeof out[name] === 'boolean')) {
      value = [out[name], value].flat();
    }
    write(name, value);
  };

  let i = 0;

  // Handles an option whose value, if it has one, is the next word.
  const setFromNext = (name, arg) => {
    const next = args[i + 1];
    const takes = isBoolean(name) ? next === 'true' || next === 'false'
      : (isString(name) || !allBooleans) && isValue(next);
    set(name, takes ? args[++i] : undefined, arg);
  };

  for (; i < args.length; i++) {
    const arg = args[i];
    let match;

    if (arg === '--') {
      (opts['--'] ? out['--'] : out._).push(...args.slice(i + 1));
      break;
    } else if ((match = /^--([^=]+)(?:=([\s\S]*))?$/.exec(arg))) {
      const [, name, value] = match;
      if (value !== undefined) set(name, value, arg);
      else if (name.startsWith('no-') && name.length > 3 && !isKnown(name)) set(name.slice(3), false, arg);
      else setFromNext(name, arg);
    } else if (/^-[^-]/.test(arg) && !isNumber(arg)) {
      for (let j = 1; j < arg.length; j++) {
        const name = arg[j];
        const rest = arg.slice(j + 1);
        if (!rest) {
          setFromNext(name, arg);
        } else if (rest.startsWith('=')) {
          set(name, rest.slice(1), arg);
          break;
        } else if (isString(name) || (!isBoolean(name) && /^[^a-z=]/i.test(rest))) {
          set(name, rest, arg); // attached value: -n5, -I/usr/include
          break;
        } else {
          set(name, undefined, arg);
        }
      }
    } else {
      if (opts.unknown?.(arg) !== false) out._.push(isString('_') ? arg : convert(arg));
      if (opts.stopEarly) {
        out._.push(...args.slice(i + 1));
        break;
      }
    }
  }

  // Fill in whatever was not given: explicit defaults first, then false for booleans.
  for (const [name, value] of defaults) {
    if (!Object.hasOwn(out, name)) write(name, value);
  }
  for (const name of booleans) {
    if (!Object.hasOwn(out, name)) write(name, false);
  }

  return out;
}
```

I haven't run this code, since I have no way to execute it here.

These are the choices I made where the definition was open:

- **Numbers:** a word becomes a number only if it converts back to the same text. `42` becomes a number, while `007`, `1.50` and very long IDs stay strings. Naming `_` in `string` keeps positional words as strings.
- **Flags:** declared booleans default to `false`, and only consume a following `true` or `false`. `--no-x` sets `x` to `false`.
- **`boolean: true`:** no option takes the next word unless it is listed in `string`. `--x=value` and `-n5` still work.
- **Repeats:** repeated values collect into an array. Declared booleans and bare flags take the last value.
- **`unknown`:** returning `false` drops the option or positional word. It may be called more than once for a group such as `-abc`.
- **Safety:** option names `_` and `__proto__` are ignored, and dotted names like `a.b` are kept as plain keys rather than nested objects.