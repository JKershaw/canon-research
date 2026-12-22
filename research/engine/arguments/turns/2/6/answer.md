```javascript
/**
 * Command-line argument parser.
 *
 * parse(args, opts) turns the words typed after a command into an object.
 *
 * Choices where the definition left room:
 *  - A declared `boolean` option with no value given defaults to false.
 *    A declared `string` option is left out unless given or defaulted.
 *  - Words after `--` are kept as plain text and are never passed to `unknown`.
 *  - `--no-x` is a negation unless `no-x` is itself a declared option.
 *  - `_` and `--` are reserved output keys that options cannot overwrite.
 *  - Alias links are transitive. Every member of an alias group shares the
 *    same string/boolean type, value and default.
 *  - Defaults are applied after parsing, so they never collide with
 *    repeated-value collection.
 */

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX_RE = /^0x[0-9a-f]+$/i;
const PUNCTUATION_START_RE = /^[\p{P}\p{S}]/u;
const ENDS_IN_DIGIT_RE = /\d$/;
const RESERVED_KEYS = new Set(['_', '--']);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isForbiddenName = (name) =>
  name.split('.').some((part) => part === '__proto__' || part === 'constructor');
const isOptionWord = (word) => word.length > 1 && word[0] === '-';
const listOf = (value) =>
  value === undefined || value === null || typeof value === 'boolean'
    ? []
    : [].concat(value).map(String);

function toNumberIfNumeric(text) {
  return NUMBER_RE.test(text) || HEX_RE.test(text) ? Number(text) : text;
}

function hasPath(root, path) {
  let target = root;
  for (const key of path) {
    if (!isPlainObject(target) || !hasOwn(target, key)) return false;
    target = target[key];
  }
  return true;
}

// Writes a value at a (possibly nested) path.
// With `replace` false, repeated values collect into an array, except that an
// existing boolean value is replaced by the latest one.
function writeValue(root, path, value, replace) {
  if (RESERVED_KEYS.has(path[0])) return;
  let target = root;
  for (const key of path.slice(0, -1)) {
    if (!hasOwn(target, key) || !isPlainObject(target[key])) target[key] = {};
    target = target[key];
  }
  const last = path[path.length - 1];
  if (replace || !hasOwn(target, last) || typeof target[last] === 'boolean') {
    target[last] = value;
  } else if (Array.isArray(target[last])) {
    target[last].push(value);
  } else {
    target[last] = [target[last], value];
  }
}

export default function parse(args, opts) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const options = isPlainObject(opts) ? opts : {};
  const stopEarly = Boolean(options.stopEarly);
  const collectDashDash = Boolean(options['--']);
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBoolean = options.boolean === true;
  const defaults = isPlainObject(options.default) ? options.default : {};

  // Alias graph: names linked directly or through other names share a group.
  const graph = new Map();
  const linkNode = (name) => {
    if (!graph.has(name)) graph.set(name, new Set());
    return graph.get(name);
  };
  if (isPlainObject(options.alias)) {
    for (const [from, targets] of Object.entries(options.alias)) {
      for (const to of listOf(targets)) {
        if (isForbiddenName(from) || isForbiddenName(to)) continue;
        linkNode(from).add(to);
        linkNode(to).add(from);
      }
    }
  }
  const groupOf = (name) => {
    const seen = new Set([name]);
    const pending = [name];
    while (pending.length > 0) {
      for (const next of graph.get(pending.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          pending.push(next);
        }
      }
    }
    return [...seen];
  };

  // Declared names. Only names listed in string, boolean or alias are "known".
  const known = new Set([
    ...listOf(options.string),
    ...listOf(options.boolean),
    ...graph.keys(),
  ]);
  const stringNames = new Set();
  const booleanNames = new Set();
  for (const name of listOf(options.string)) {
    if (isForbiddenName(name)) continue;
    for (const member of groupOf(name)) stringNames.add(member);
  }
  for (const name of listOf(options.boolean)) {
    if (isForbiddenName(name)) continue;
    for (const member of groupOf(name)) booleanNames.add(member);
  }

  const isStringOpt = (name) => stringNames.has(name);
  // A double-dash option without "=" is boolean when `boolean: true` is set.
  // Single-dash options and "--name=value" are boolean only when declared.
  const isBooleanOpt = (name, bareDoubleDash) =>
    !stringNames.has(name) &&
    (booleanNames.has(name) || (bareDoubleDash && allBoolean));
  const kindOf = (name, isBool) =>
    isStringOpt(name) ? 'string' : isBool ? 'boolean' : 'plain';

  const result = { _: [] };
  if (collectDashDash) result['--'] = [];

  // Stores an option value (for the name and every alias), after the unknown check.
  const finish = (name, value, word, replace) => {
    if (!known.has(name) && unknown && unknown(word) === false) return;
    if (isForbiddenName(name)) return;
    for (const member of groupOf(name)) {
      writeValue(result, member.split('.'), value, replace);
    }
  };

  // Reads the word after an option, if that word can serve as its value.
  const readValue = (index, kind) => {
    const next = argv[index];
    if (next === undefined || isOptionWord(next)) {
      return { value: kind === 'string' ? '' : true, used: 0 };
    }
    if (kind === 'string') return { value: next, used: 1 };
    if (kind === 'boolean') {
      if (next === 'true' || next === 'false') {
        return { value: next === 'true', used: 1 };
      }
      return { value: true, used: 0 };
    }
    return { value: toNumberIfNumeric(next), used: 1 };
  };

  // Handles "--name", "--name=value" and "--no-name".
  // Returns the index of the next unread word.
  const parseLong = (index) => {
    const word = argv[index];
    const body = word.slice(2);
    const equals = body.indexOf('=');

    if (equals !== -1) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      const isBool = isBooleanOpt(name, false);
      const value = isBool
        ? text !== 'false'
        : isStringOpt(name)
          ? text
          : toNumberIfNumeric(text);
      finish(name, value, word, isBool);
      return index + 1;
    }

    if (body.length > 3 && body.startsWith('no-') && !known.has(body)) {
      finish(body.slice(3), false, word, true);
      return index + 1;
    }

    const isBool = isBooleanOpt(body, true);
    const { value, used } = readValue(index + 1, kindOf(body, isBool));
    finish(body, value, word, isBool);
    return index + 1 + used;
  };

  // Handles a single-dash group such as "-abc", "-n5", "-p/tmp" or "-k=v".
  // Returns the index of the next unread word.
  const parseShort = (index) => {
    const word = argv[index];
    const chars = Array.from(word.slice(1));

    for (let j = 0; j < chars.length; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isBool = isBooleanOpt(name, false);

      if (rest !== '' && (PUNCTUATION_START_RE.test(rest) || ENDS_IN_DIGIT_RE.test(rest))) {
        // The rest of the group is this letter's value.
        const text = rest[0] === '=' ? rest.slice(1) : rest;
        const value = isStringOpt(name)
          ? text
          : isBool
            ? text !== 'false'
            : toNumberIfNumeric(text);
        finish(name, value, word, isBool);
        return index + 1;
      }

      if (j === chars.length - 1) {
        // Only the last letter can take the next word.
        const { value, used } = readValue(index + 1, kindOf(name, isBool));
        finish(name, value, word, isBool);
        return index + 1 + used;
      }

      finish(name, isStringOpt(name) ? '' : true, word, isBool);
    }

    return index + 1;
  };

  // Words after "--" are kept as text. They go to the "--" array if that option
  // is on, and to "_" otherwise.
  const takeRest = (from) => {
    const target = collectDashDash ? result['--'] : result._;
    for (let k = from; k < argv.length; k++) target.push(argv[k]);
  };

  // After the first loose word with stopEarly: the words stay as text. The first
  // "--" among them is removed, and the words after it follow the "--" rule.
  const takeRestAfterStop = (from) => {
    const dash = argv.indexOf('--', from);
    const end = dash === -1 ? argv.length : dash;
    for (let k = from; k < end; k++) result._.push(argv[k]);
    if (dash !== -1) takeRest(dash + 1);
  };

  let index = 0;
  while (index < argv.length) {
    const word = argv[index];

    if (word === '--') {
      takeRest(index + 1);
      break;
    }

    if (word.startsWith('--') && word.length > 2) {
      index = parseLong(index);
    } else if (isOptionWord(word)) {
      index = parseShort(index);
    } else {
      index += 1;
      if (!unknown || unknown(word) !== false) {
        result._.push(toNumberIfNumeric(word));
      }
      if (stopEarly) {
        takeRestAfterStop(index);
        break;
      }
    }
  }

  // Defaults fill in only what the arguments did not set.
  for (const key of Object.keys(defaults)) {
    const value = defaults[key];
    if (value === undefined || isForbiddenName(key)) continue;
    if (hasPath(result, key.split('.'))) continue;
    for (const member of groupOf(key)) {
      const path = member.split('.');
      if (!hasPath(result, path)) writeValue(result, path, value, true);
    }
  }

  // Declared boolean options default to false.
  for (const name of booleanNames) {
    const path = name.split('.');
    if (!hasPath(result, path)) writeValue(result, path, false, true);
  }

  return result;
}
```