This module has not been run, because I have no way to execute code here.

```js
const NUMBER = /^(?:0x[\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const OPTION_LIKE = /^--?[^-]/;

const toNames = (value) => [value].flat().filter((name) => typeof name === 'string');

const isPlainObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value));

const isUnsafe = (part) => part === '__proto__' || part === 'constructor';

const isBooleanWord = (word) => word === 'true' || word === 'false';

// Maps each aliased name to the list of all names for the same option.
function groupAliases(alias) {
  const groups = new Map();
  const namesOf = (name) => groups.get(name) ?? [name];

  for (const [name, others] of Object.entries(alias)) {
    const group = [...new Set([name, ...toNames(others)].flatMap(namesOf))];
    for (const member of group) groups.set(member, group);
  }

  return { groups, namesOf };
}

// The value a single-dash option takes from the rest of its group, if any.
function attachedValue(char, rest) {
  if (/^[A-Za-z]$/.test(char)) {
    if (rest.startsWith('=')) return rest.slice(1);
    if (/\d\.?$/.test(rest)) return rest;
  }
  if (rest === '-' || /^\W./su.test(rest)) return rest;
  return undefined;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBoolean = options.boolean === true;

  const { groups, namesOf } = groupAliases(options.alias ?? {});
  const listedStrings = toNames(options.string);
  const listedBooleans = new Set(toNames(options.boolean));
  const strings = new Set(listedStrings.flatMap(namesOf));
  const booleans = new Set([...listedBooleans].flatMap(namesOf));
  const known = new Set([...groups.keys(), ...listedStrings, ...listedBooleans]);

  const result = { _: [] };

  // Containers created here. Anything else is copied before being written to,
  // so that objects supplied as defaults are never modified.
  const owned = new WeakSet();
  const keep = (container) => {
    owned.add(container);
    return container;
  };
  const own = (container) => {
    if (owned.has(container)) return container;
    return keep(Array.isArray(container) ? [...container] : { ...container });
  };

  // Returns the object at node[key], making one if necessary.
  function descend(node, key, name) {
    const exists = Object.hasOwn(node, key);
    const current = exists ? node[key] : undefined;

    if (isPlainObject(current)) return (node[key] = own(current));

    if (Array.isArray(current)) {
      const list = (node[key] = own(current));
      const index = list.findLastIndex(isPlainObject);
      if (index !== -1) return (list[index] = own(list[index]));
      const added = keep({});
      list.push(added);
      return added;
    }

    const child = keep({});
    const replace = !exists || typeof current === 'boolean' || booleans.has(name);
    node[key] = replace ? child : keep([current, child]);
    return child;
  }

  function set(name, value) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;

    // `_` is always the list of plain words, so it can only be appended to.
    if (path[0] === '_') {
      if (path.length === 1) result._.push(value);
      return;
    }

    let node = result;
    for (let i = 0; i < path.length - 1; i++) {
      node = descend(node, path[i], path.slice(0, i + 1).join('.'));
    }

    const key = path.at(-1);
    if (
      !Object.hasOwn(node, key) ||
      booleans.has(name) ||
      typeof node[key] === 'boolean'
    ) {
      node[key] = value;
    } else {
      node[key] = [node[key], value].flat(Array.isArray(node[key]) ? 1 : 0);
    }
  }

  // 'present': has a value. 'blocked': a parent holds something that is not an
  // object. 'free': can be filled in.
  function state(name) {
    const path = name.split('.');
    const key = path.pop();
    let node = result;

    for (const part of path) {
      if (!Object.hasOwn(node, part)) return 'free';
      let next = node[part];
      if (Array.isArray(next)) next = next.findLast(isPlainObject);
      if (!isPlainObject(next)) return 'blocked';
      node = next;
    }

    return Object.hasOwn(node, key) ? 'present' : 'free';
  }

  const toValue = (name, text) =>
    !strings.has(name) && NUMBER.test(text) ? Number(text) : text;

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const accepts = (arg) => !unknown || unknown(arg) !== false;

  function give(name, value, arg, isKnown = known.has(name)) {
    if (!isKnown && !accepts(arg)) return;
    const converted = typeof value === 'string' ? toValue(name, value) : value;
    for (const member of namesOf(name)) set(member, converted);
  }

  // Booleans start with their default, or false.
  for (const listed of listedBooleans) {
    const names = namesOf(listed);
    const source = names.find(
      (name) => listedBooleans.has(name) && Object.hasOwn(defaults, name),
    );
    const value = source === undefined ? false : defaults[source];
    for (const name of names) {
      if (name !== '_') set(name, value);
    }
  }

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const trailing = end === -1 ? [] : args.slice(end + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--')) {
      const equals = arg.indexOf('=', 2);

      if (equals !== -1) {
        const name = arg.slice(2, equals);
        const text = arg.slice(equals + 1);
        give(name, listedBooleans.has(name) ? text !== 'false' : text, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        give(name, false, arg, allBoolean || known.has(name));
      } else {
        const name = arg.slice(2);
        const isFlag = allBoolean || booleans.has(name);
        let value = emptyValue(name);

        if (isFlag && isBooleanWord(next)) {
          value = next === 'true';
          i++;
        } else if (!isFlag && next !== undefined && !OPTION_LIKE.test(next)) {
          value = next;
          i++;
        }

        give(name, value, arg, allBoolean || known.has(name));
      }
    } else if (arg.length > 1 && arg.startsWith('-')) {
      const chars = [...arg.slice(1)];

      for (let j = 0; j < chars.length; j++) {
        const name = chars[j];
        const rest = chars.slice(j + 1).join('');
        const attached = attachedValue(name, rest);

        if (attached !== undefined) {
          give(name, attached, arg);
          break;
        }

        let value = emptyValue(name);

        if (rest === '') {
          const isFlag = booleans.has(name);
          if (isFlag && isBooleanWord(next)) {
            value = next === 'true';
            i++;
          } else if (!isFlag && next && !OPTION_LIKE.test(next)) {
            value = next;
            i++;
          }
        }

        give(name, value, arg);
      }
    } else {
      if (accepts(arg)) result._.push(toValue('_', arg));

      if (options.stopEarly) {
        result._.push(...words.slice(i + 1));
        break;
      }
    }
  }

  // Fill in the remaining defaults.
  for (const key of Object.keys(defaults)) {
    const names = namesOf(key).filter((name) => name !== '_');
    if (names.some((name) => state(name) === 'present')) continue;

    for (const name of names) {
      if (state(name) === 'free') set(name, defaults[key]);
    }
  }

  if (options['--']) result['--'] = trailing;
  else result._.push(...trailing);

  return result;
}
```

Where your definition left things open, I chose the following:

- **Alias chains:** `{a: 'b', b: 'c'}` makes all three names the same option.
- **A dotted name under a plain value:** `--a 1 --a.b 2` gives `a: [1, {b: 2}]`, so nothing is lost. If `a` is boolean, the object replaces it. A dotted default never changes a value you typed.
- **The `_` name:** `--_ x` appends to the plain words. Dotted names such as `_.x` are ignored, so the array can't be damaged.
- **Unsafe names:** only the `__proto__` or `constructor` name itself is skipped. Its safe aliases are still set.
- **Characters:** "letter" means ASCII A–Z or a–z. Single-dash groups are split by Unicode code point.
- **Defaults:** objects you pass as defaults are copied before anything is written into them.