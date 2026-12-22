```javascript
/**
 * Command-line argument parser.
 *
 *   parse(args, opts) -> { _: [...], ...options }
 *
 * Every part of `opts` is optional. Undeclared options are accepted.
 * Names that go through `__proto__` or `constructor` are ignored, so typed
 * arguments cannot reach prototypes.
 */

const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor']);
const DECIMAL = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-fA-F]+$/;
const LETTER = /^[A-Za-z]$/;
const ENDS_IN_NUMBER = /-?\d+(?:\.\d*)?(?:e-?\d+)?$/;
const STARTS_WITH_PUNCTUATION = /^\W/;
const LONG_OPTION_WITHOUT_EQUALS = /^--[^=]+$/;

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObjectLike = (value) => value !== null && typeof value === 'object';
const isContainer = (value) => isObjectLike(value) && !Array.isArray(value);

// A string, an array of strings, or nothing. Anything else is ignored.
function nameList(value) {
  return [].concat(value ?? []).filter((item) => typeof item === 'string' && item !== '');
}

function isNumeric(value) {
  return typeof value === 'string' && (DECIMAL.test(value) || HEX.test(value));
}

// A word with a dash and more after it is an option, even "-5".
function isOptionWord(word) {
  return word.length > 1 && word[0] === '-';
}

function isForbidden(name) {
  const segments = name.split('.');
  // Top-level "_" is reserved for the loose-word list.
  return segments[0] === '_' || segments.some((segment) => FORBIDDEN_NAMES.has(segment));
}

export default function parse(args, opts) {
  const options = isObjectLike(opts) ? opts : {};
  const words0 = Array.isArray(args) ? args.map(String) : [];
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = isObjectLike(options.default) ? options.default : {};
  const allBools = options.boolean === true;
  const boolNames = new Set(allBools ? [] : nameList(options.boolean));
  const stringNames = new Set(nameList(options.string));
  const stopEarly = options.stopEarly === true;
  const keepDashes = options['--'] === true;

  // Aliases are symmetric. Each connected set of names forms one group,
  // and every member of a group receives the same value.
  const aliasGraph = new Map();
  const link = (a, b) => {
    for (const [from, to] of [[a, b], [b, a]]) {
      if (!aliasGraph.has(from)) aliasGraph.set(from, new Set());
      aliasGraph.get(from).add(to);
    }
  };
  if (isObjectLike(options.alias)) {
    for (const [name, targets] of Object.entries(options.alias)) {
      for (const target of nameList(targets)) {
        if (name !== '' && name !== target) link(name, target);
      }
    }
  }

  const groupCache = new Map();
  function groupOf(name) {
    if (!aliasGraph.has(name)) return [name];
    if (!groupCache.has(name)) {
      const members = [name];
      const seen = new Set(members);
      for (let i = 0; i < members.length; i++) {
        for (const next of aliasGraph.get(members[i])) {
          if (!seen.has(next)) {
            seen.add(next);
            members.push(next);
          }
        }
      }
      for (const member of members) groupCache.set(member, members);
    }
    return groupCache.get(name);
  }

  const isBoolish = (name) => groupOf(name).some((n) => boolNames.has(n));
  const isStringy = (name) => groupOf(name).some((n) => stringNames.has(n));

  // An option is known when it is named in string, boolean or alias.
  // With boolean: true, every double-dash option without "=" is known.
  const isKnown = (name, arg) =>
    (allBools && LONG_OPTION_WITHOUT_EQUALS.test(arg)) ||
    stringNames.has(name) ||
    boolNames.has(name) ||
    aliasGraph.has(name);

  const result = { _: [] };

  function hasPath(name) {
    let target = result;
    for (const key of name.split('.')) {
      if (!isObjectLike(target) || !hasOwn(target, key)) return false;
      target = target[key];
    }
    return true;
  }

  // Store one value at a (possibly dotted) name. Repeats collect into an
  // array, except that booleans and existing true/false values are replaced.
  function assign(name, value) {
    const keys = name.split('.');
    const last = keys.pop();
    let target = result;
    for (const key of keys) {
      if (!hasOwn(target, key) || !isContainer(target[key])) target[key] = {};
      target = target[key];
    }
    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || isBoolish(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  // Set an option and its aliases. The typed word is offered to `unknown`
  // once per call; a false return drops the value.
  function setOption(name, value, arg) {
    if (isForbidden(name)) return;
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const finalValue = !isStringy(name) && isNumeric(value) ? Number(value) : value;
    for (const member of groupOf(name)) {
      if (!isForbidden(member)) assign(member, finalValue);
    }
  }

  // Declared booleans always appear: as their default, or false.
  const initialised = new Set();
  for (const name of boolNames) {
    if (initialised.has(name)) continue;
    const members = groupOf(name);
    const source = members.find((m) => hasOwn(defaults, m) && defaults[m] !== undefined);
    const value = source === undefined ? false : defaults[source];
    for (const member of members) {
      initialised.add(member);
      if (!isForbidden(member)) assign(member, value);
    }
  }

  // The first "--" splits off the words that are always kept as text.
  const dashAt = words0.indexOf('--');
  const words = dashAt === -1 ? words0 : words0.slice(0, dashAt);
  const afterDashes = dashAt === -1 ? [] : words0.slice(dashAt + 1);

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];
    const next = words[i + 1];

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq > 0) {
        // --name=value. Only a directly declared boolean reads the value as on/off.
        const name = body.slice(0, eq);
        const raw = body.slice(eq + 1);
        setOption(name, boolNames.has(name) ? raw !== 'false' : raw, arg);
      } else if (body.startsWith('no-') && body.length > 3) {
        // --no-name always sets false and never takes a value.
        setOption(body.slice(3), false, arg);
      } else {
        const name = body;
        const boolLike = (allBools || isBoolish(name)) && !isStringy(name);
        const takesNext =
          next !== undefined && !isOptionWord(next) && !allBools && !isBoolish(name);

        if (takesNext) {
          setOption(name, next, arg);
          i++;
        } else if (boolLike && (next === 'true' || next === 'false')) {
          setOption(name, next === 'true', arg);
          i++;
        } else {
          setOption(name, isStringy(name) ? '' : true, arg);
        }
      }
      continue;
    }

    if (isOptionWord(arg)) {
      // A single-dash group. Only the last letter may take the next word.
      const letters = arg.slice(1).split('');
      let valueTaken = false;

      for (let j = 0; j < letters.length - 1; j++) {
        const letter = letters[j];
        const rest = arg.slice(j + 2);
        const isLetter = LETTER.test(letter);

        if (
          isLetter &&
          (rest[0] === '=' || ENDS_IN_NUMBER.test(rest) || STARTS_WITH_PUNCTUATION.test(rest[0]))
        ) {
          setOption(letter, rest[0] === '=' ? rest.slice(1) : rest, arg);
          valueTaken = true;
          break;
        }
        setOption(letter, isStringy(letter) ? '' : true, arg);
      }

      if (!valueTaken) {
        const key = letters[letters.length - 1];
        if (next && !isOptionWord(next) && !isBoolish(key)) {
          setOption(key, next, arg);
          i++;
        } else if (next && (next === 'true' || next === 'false') && isBoolish(key)) {
          setOption(key, next === 'true', arg);
          i++;
        } else {
          setOption(key, isStringy(key) ? '' : true, arg);
        }
      }
      continue;
    }

    // A loose word.
    if (!unknown || unknown(arg) !== false) {
      result._.push(!stringNames.has('_') && isNumeric(arg) ? Number(arg) : arg);
    }
    if (stopEarly) {
      for (let k = i + 1; k < words.length; k++) result._.push(words[k]);
      break;
    }
  }

  if (keepDashes) {
    result['--'] = afterDashes;
  } else {
    for (const word of afterDashes) result._.push(word);
  }

  // Defaults fill in only what was never set, under aliases too.
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined || isForbidden(name) || hasPath(name)) continue;
    for (const member of groupOf(name)) {
      if (!isForbidden(member) && !hasPath(member)) assign(member, value);
    }
  }

  return result;
}
```