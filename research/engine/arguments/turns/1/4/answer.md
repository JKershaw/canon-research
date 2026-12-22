This parser follows the familiar `minimist` interface but is stricter where a silent guess could hurt. I couldn't run code here, so it's untested.

```js
const LONG = /^--([^\s=-][^\s=]*)(?:=([\s\S]*))?$/;
const SHORT = /^-[^-\s=]/;
const NEGATIVE_NUMBER = /^-\.?\d/;
const ATTACHED_NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const TRUE_WORDS = new Set(['true', '1', 'yes', 'on']);
const FALSE_WORDS = new Set(['false', '0', 'no', 'off']);

const list = (value) =>
  [value].flat().filter((name) => typeof name === 'string' && name !== '');

/**
 * Turn command-line words into an object.
 *
 * - Positional words in `_` are always strings.
 * - Option values become numbers or booleans only if nothing is lost:
 *   "42" is converted, while "007", "1.50" and very long IDs stay strings.
 * - Names listed in `string` are never converted.
 * - A value that looks like an option must be attached: --grep=-x
 * - Dots in names are literal: --a.b=1 sets result["a.b"].
 * - The names "_" and "__proto__" cannot be set.
 *
 * Throws TypeError if `args` is not an array of strings, or if a declared
 * boolean is given a value that is not recognisably true or false.
 */
export default function parse(args, opts) {
  if (!Array.isArray(args) || !args.every((arg) => typeof arg === 'string')) {
    throw new TypeError('args must be an array of strings');
  }

  const options = opts ?? {};
  const { unknown, stopEarly } = options;
  const keepDoubleDash = Boolean(options['--']);

  // Aliases work in both directions and chain: every name shares one group.
  const groups = new Map();
  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  for (const [name, others] of Object.entries(options.alias ?? {})) {
    const group = new Set([name, ...list(others)].flatMap(namesOf));
    for (const member of group) groups.set(member, group);
  }

  const expand = (names) => new Set(names.flatMap(namesOf));
  const allBooleans = options.boolean === true;
  const strings = expand(list(options.string));
  const booleans = expand(list(options.boolean));
  for (const name of strings) booleans.delete(name); // `string` wins a conflict

  const defaults = Object.entries(options.default ?? {})
    .filter(([, value]) => value !== undefined);

  const declared = new Set([
    ...strings,
    ...booleans,
    ...groups.keys(),
    ...expand(defaults.map(([name]) => name)),
  ]);

  const reserved = new Set(['_', '__proto__']);
  const result = { _: [] };
  if (keepDoubleDash) {
    reserved.add('--');
    result['--'] = [];
  }

  let index = 0;
  let word;     // the argument being parsed
  let rejected; // what `unknown` said about it, so it is asked only once

  const isOption = (text) =>
    text === '--' ||
    LONG.test(text) ||
    (SHORT.test(text) && (!NEGATIVE_NUMBER.test(text) || declared.has(text[1])));

  function set(name, value, known = false) {
    if (unknown && !known && !declared.has(name)) {
      rejected ??= unknown(word) === false;
      if (rejected) return;
    }
    for (const key of namesOf(name)) {
      if (reserved.has(key)) continue;
      const replace =
        !Object.hasOwn(result, key) ||
        typeof value === 'boolean' ||
        typeof result[key] === 'boolean';
      // Flags take the last setting; repeated values collect into an array.
      result[key] = replace ? value : [result[key], value].flat();
    }
  }

  function convert(name, text) {
    if (strings.has(name)) return text;

    if (booleans.has(name)) {
      const lower = text.toLowerCase();
      if (TRUE_WORDS.has(lower)) return true;
      if (FALSE_WORDS.has(lower)) return false;
      throw new TypeError(
        `Option "${name}" expects true or false, got ${JSON.stringify(text)}`,
      );
    }

    if (text === 'true') return true;
    if (text === 'false') return false;
    const number = Number(text);
    return Number.isFinite(number) && String(number) === text ? number : text;
  }

  // Set an option, taking the following word as its value where appropriate.
  function option(name, attached) {
    const known = allBooleans && attached === undefined;
    const isFlag = booleans.has(name) || (allBooleans && !strings.has(name));
    let text = attached;

    if (text === undefined && index + 1 < args.length) {
      const next = args[index + 1];
      const takesNext = isFlag
        ? next === 'true' || next === 'false'
        : !isOption(next);
      if (takesNext) {
        text = next;
        index += 1;
      }
    }

    if (text === undefined) set(name, strings.has(name) ? '' : true, known);
    else set(name, convert(name, text), known);
  }

  // -abc, -n5, -I/usr/include, -k=value
  function shortOptions() {
    const chars = Array.from(word.slice(1));

    for (let i = 0; i < chars.length; i += 1) {
      const name = chars[i];
      const rest = chars.slice(i + 1).join('');

      if (rest === '') return option(name);
      if (rest.startsWith('=')) return option(name, rest.slice(1));

      const hasAttachedValue =
        strings.has(name) ||
        (!booleans.has(name) &&
          ((/\p{L}/u.test(name) && ATTACHED_NUMBER.test(rest)) ||
            !/^[\p{L}\p{N}]/u.test(rest)));
      if (hasAttachedValue) return option(name, rest);

      set(name, true, allBooleans);
    }
  }

  for (; index < args.length; index += 1) {
    word = args[index];
    rejected = undefined;

    if (word === '--') {
      const key = keepDoubleDash ? '--' : '_';
      result[key] = result[key].concat(args.slice(index + 1));
      break;
    }

    const long = LONG.exec(word);
    if (long) {
      const [, name, attached] = long;
      const negated =
        attached === undefined &&
        name.length > 3 &&
        name.startsWith('no-') &&
        !declared.has(name);
      if (negated) set(name.slice(3), false, allBooleans);
      else option(name, attached);
    } else if (isOption(word)) {
      shortOptions();
    } else {
      if (!unknown || unknown(word) !== false) result._.push(word);
      if (stopEarly) {
        // Hand the rest on untouched, including any "--", for a subcommand.
        result._ = result._.concat(args.slice(index + 1));
        break;
      }
    }
  }

  for (const [name, value] of defaults) {
    const names = namesOf(name).filter((key) => !reserved.has(key));
    if (names.some((key) => Object.hasOwn(result, key))) continue;
    for (const key of names) {
      result[key] = Array.isArray(value) ? [...value] : value;
    }
  }

  for (const name of booleans) {
    if (!reserved.has(name) && !Object.hasOwn(result, name)) {
      result[name] = false;
    }
  }

  return result;
}
```

Choices to know about, especially where they differ from `minimist`:

- **Bad booleans throw:** `--force=flase` raises an error instead of quietly counting as true, so catch it at your CLI's entry point.
- **Unset strings are absent:** they aren't set to `''`, so `argv.name ?? fallback` works. Unset booleans are `false`.
- **Negative numbers are values:** `--offset -5` works, and `-5` is treated as a flag only if you declare `5`.
- **`unknown`:** it receives undeclared options and positional words, and returning `false` drops them. It isn't called for words after `--`, or after the stop point with `stopEarly`.