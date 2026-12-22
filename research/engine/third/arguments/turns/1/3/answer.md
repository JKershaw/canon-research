```javascript
const NUMBER = /^([-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?|0x[\da-fA-F]+)$/;
const OPTION_LIKE = /^--?[^-]/;

const list = (v) => [v ?? []].flat().filter((s) => typeof s === 'string' && s);
const safe = (name) => !name.split('.').some((p) => p === '__proto__' || p === 'constructor');
const isObject = (v) => v !== null && typeof v === 'object';

export default function parse(args, opts = {}) {
  const { alias = {}, default: defaults = {}, stopEarly, unknown } = opts;
  const allBool = opts.boolean === true;
  const strings = new Set(list(opts.string));
  const bools = new Set(list(opts.boolean));
  const known = new Set([...strings, ...bools]);

  // Every name maps to the set of all names for the same option.
  const groups = new Map();
  const names = (name) => [...(groups.get(name) ?? [name])];
  for (const [key, value] of Object.entries(alias)) {
    const group = new Set([key, ...list(value)].flatMap(names));
    for (const name of group) {
      groups.set(name, group);
      known.add(name);
    }
  }
  const isBool = (name) => names(name).some((n) => bools.has(n));
  const isString = (name) => names(name).some((n) => strings.has(n));

  const result = { _: [] };

  // The value at a dotted name, following own properties only.
  const get = (name) =>
    name.split('.').reduce((o, p) => (isObject(o) && Object.hasOwn(o, p) ? o[p] : undefined), result);

  // True if filling this name would overwrite something.
  const taken = (name) => {
    let o = result;
    for (const part of name.split('.')) {
      if (!isObject(o)) return true;
      if (!Object.hasOwn(o, part)) return false;
      o = o[part];
    }
    return true;
  };

  const assign = (name, value) => {
    if (!safe(name)) return;
    const path = name.split('.');
    const last = path.pop();
    let o = result;
    for (const part of path) {
      if (!Object.hasOwn(o, part) || !isObject(o[part])) o[part] = {};
      o = o[part];
    }
    o[last] = value;
  };
  const assignAll = (name, value) => {
    if (safe(name)) names(name).forEach((n) => assign(n, value));
  };

  const convert = (name, value) =>
    typeof value === 'string' && NUMBER.test(value) && !isString(name) ? Number(value) : value;

  const add = (name, raw) => {
    const value = convert(name, raw);
    const old = get(name);
    const replace = old === undefined || typeof old === 'boolean' || isBool(name);
    assignAll(name, replace ? value : [].concat(old, value));
  };
  const empty = (name) => (isString(name) ? '' : true);

  // Reports whether an option should be kept.
  const accept = (name, arg, implicit = false) =>
    implicit || !unknown || known.has(name) || unknown(arg) !== false;

  for (const name of bools) {
    const source = names(name).find((n) => bools.has(n) && Object.hasOwn(defaults, n));
    assignAll(name, source === undefined ? false : defaults[source]);
  }

  const end = args.indexOf('--');
  const words = end < 0 ? args : args.slice(0, end);
  const after = end < 0 ? [] : args.slice(end + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];
    let match;

    if ((match = arg.match(/^--([^=]+)=([\s\S]*)$/))) {
      const [, name, value] = match;
      if (accept(name, arg)) add(name, bools.has(name) ? value !== 'false' : value);
    } else if ((match = arg.match(/^--no-([\s\S]+)/))) {
      if (accept(match[1], arg, allBool)) add(match[1], false);
    } else if ((match = arg.match(/^--([\s\S]+)/))) {
      const name = match[1];
      const keep = accept(name, arg, allBool);
      const boolean = allBool || isBool(name);
      let value = empty(name);
      if (boolean ? next === 'true' || next === 'false' : next !== undefined && !OPTION_LIKE.test(next)) {
        value = boolean ? next === 'true' : next;
        i++;
      }
      if (keep) add(name, value);
    } else if (/^-[^-]/.test(arg)) {
      for (let j = 1; j < arg.length; j++) {
        const name = arg[j];
        const rest = arg.slice(j + 1);
        const letter = /[a-z]/i.test(name);
        const keep = accept(name, arg);
        let value;

        if (letter && rest.startsWith('=')) value = rest.slice(1);
        else if ((letter && /\d\.?$/.test(rest)) || rest === '-' || /^\W[\s\S]/.test(rest)) value = rest;

        const attached = value !== undefined;
        if (!attached) {
          value = empty(name);
          if (!rest) {
            const boolean = isBool(name);
            if (boolean ? next === 'true' || next === 'false' : next && !OPTION_LIKE.test(next)) {
              value = boolean ? next === 'true' : next;
              i++;
            }
          }
        }
        if (keep) add(name, value);
        if (attached) break;
      }
    } else {
      if (!unknown || unknown(arg) !== false) {
        result._.push(stopEarly ? arg : convert('_', arg));
      }
      if (stopEarly) {
        // The first plain word is converted like any other; the rest stay text.
        if (result._.at(-1) === arg) result._[result._.length - 1] = convert('_', arg);
        result._.push(...words.slice(i + 1));
        break;
      }
    }
  }

  for (const [name, value] of Object.entries(defaults)) {
    if (!isBool(name) && !names(name).some(taken)) assignAll(name, value);
  }

  if (opts['--']) result['--'] = after;
  else result._.push(...after);

  return result;
}
```

Choices I made where the definition was open:

- **Aliases** are symmetric and transitive, so linked names form one group.
- **`stopEarly`** converts the first plain word as usual (a number becomes a number). Only the words after it stay as unconverted text.
- **Conflicting dotted names:** given `--a 1 --a.b 2`, the later option replaces `1` with an object. A default never overwrites a value you typed.
- **Unsafe names:** dotted paths only follow an object's own properties, so a name like `toString.x` can't modify built-ins.

I haven't run this code, as I have no way to execute anything here.