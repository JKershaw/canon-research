You are helping to write the description of an existing program. The description should be just long enough that a builder who reads only the description would make a program that behaves the same way.

You will see the description so far, the real program, and some programs that builders made from the description. Find behaviour that somebody using the program would notice, where the real program does something the description does not say and a builder might do differently. Look for two things:

- places where the builds behave differently from the real program or from each other
- things the real program does that none of the builds do. Think about what it is careful about and why.

Skip anything the description already says. Skip anything only a programmer would notice, such as names inside the code or the wording of messages. If there is little worth asking, ask little. Ask at most 15 questions, the most important first.

For each question give:

- `ask`: the question, worded for a person who has not read any code.
- `line`: one plain sentence for the description that states what the real program does. State the behaviour in general, as an owner would, and leave out details that do not matter.
- `probe`: the body of a JavaScript function that receives `(parse)`, the function that this program exports. It returns a short string saying what this program does. It must return a different string for a program that follows the line than for one that does not.

Return one JSON object in a single fenced code block, and nothing else:

{"questions":[{"ask":"...","line":"...","probe":"return JSON.stringify(parse(['-x','1'], {}));"}]}

---

# The description

```
# Command-line arguments

Turn the words typed after a command into an object that a program can use.

## Interface

`export default function parse(args, opts)` takes an array of strings and returns an object. Words that belong to no option go into its `_` array. `opts` can be missing, and so can any part of it.

- `string` and `boolean` each name one option or an array of options. `boolean` can also be `true`.
- `alias` maps a name to another name or an array of names.
- `default` maps names to values.
- `stopEarly` is true or false.
- `--` is true or false.
- `unknown` is a function that is given an argument.

## Rules

- Options do not have to be declared: `--name value`, `--name=value` and `-n value` all give the option that value, and an option with no value to take is true.
- Any option value or loose word that looks like a number, including decimals, exponents, leading zeros and `0x` hex, becomes a number, except the values of `string` options, which stay exactly as typed.
- A dot in an option name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and dotted names in `default` and `alias` work the same way.
- A `boolean` option leaves the next word alone unless that word is exactly `true` or `false`, which it takes as its value.
- A word that starts with a dash and has more after it is always read as an option, even `-5`, and is never taken as the value of the option before it; a `string` option left without a value becomes empty text.
- Letters grouped after a single dash are separate options, and only the last one can take the next word; the earlier ones are true, or empty text if they are `string` options.
- In a single-dash group, a letter takes all the rest as its value when the rest starts with punctuation or ends in a number, with a leading `=` dropped, so `-n5` gives 5, `-p/tmp` gives `/tmp`, `-k=v` gives `v` and `-ab5` sets `a` to `b5`.
- Repeated values of an option collect into an array in order, but a `boolean` option, or one whose value so far is just true or false, is replaced by the latest value.
- `--no-name` sets `name` to false for any option, declared or not, and never takes the next word.
- `unknown` is called with the argument exactly as typed for every undeclared option and every loose word, and if it returns false that argument is left out along with any value it took.
- With `stopEarly`, everything after the first loose word goes into `_` untouched as text, but the first `--` is still removed and the words after it, also kept as text, go into the `--` array if `--` is on and into `_` if not.
- A `boolean` option written `--name=value` is true unless the value is exactly `false`, while for options not declared `boolean` the words `true` and `false` stay as text.
- `boolean: true` makes every double-dash option without an equals sign an on/off option, but single-dash options can still take the next word as a value.
- Only being named in `string`, `boolean` or `alias` makes an option known; one that only has a `default` is still passed to `unknown`.
- Options whose names go through `__proto__` or the built-in `constructor` are ignored, so typed arguments can never alter objects elsewhere in the program.
- A `boolean` option that is not typed and has no default is still in the result as false, under its aliases too.
- Words after the first `--` are always kept as text and never passed to `unknown`, with or without `stopEarly`.
- Naming `_` in `string` keeps all loose words as text, even ones that look like numbers.
- For a single-dash group, `unknown` is called once for each undeclared letter, each time with the whole group as typed, and only the letters it rejects are left out.
- A single-dash option with a value attached takes that value even if it is a `boolean` option, so `-v=false` gives the text `false` and `-v5` gives 5.
- Only letters can take the digits that follow them as a value, so `-10` sets the options `1` and `0` to true.
- `--no-name` follows the usual rule for repeats, so after an ordinary value the false is collected alongside it, and `--x 1 --no-x` gives `[1, false]`.
- With `boolean: true`, every double-dash option without an equals sign counts as known and is not passed to `unknown`.
- `--no-color` always sets `color` to false, even if an option called `no-color` is declared.
- An alias of a `boolean` option also leaves the next word alone, but `--alias=value` keeps the value as given, so `--v=false` gives the text `false` unless `v` itself is named in `boolean`.
- A double-dash option takes an empty next word as its value, but a single-dash option does not, so it becomes true and the empty word goes into `_`.
- Exponents count only with a small `e` and hex only without a sign, so `1E5` and `-0x10` stay as text.
- With `stopEarly`, the first loose word stops option reading even if `unknown` rejects it and it is left out.
- With `boolean: true`, even a `string` option typed as `--name word` does not take the word; it becomes empty text and needs an equals sign to get a value.
```

# The real project

```
// minimist 1.2.8, MIT licence, see LICENSE. The only change is that it exports itself as an ES module.
'use strict';

function hasKey(obj, keys) {
	var o = obj;
	keys.slice(0, -1).forEach(function (key) {
		o = o[key] || {};
	});

	var key = keys[keys.length - 1];
	return key in o;
}

function isNumber(x) {
	if (typeof x === 'number') { return true; }
	if ((/^0x[0-9a-f]+$/i).test(x)) { return true; }
	return (/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(e[-+]?\d+)?$/).test(x);
}

function isConstructorOrProto(obj, key) {
	return (key === 'constructor' && typeof obj[key] === 'function') || key === '__proto__';
}

export default function (args, opts) {
	if (!opts) { opts = {}; }

	var flags = {
		bools: {},
		strings: {},
		unknownFn: null,
	};

	if (typeof opts.unknown === 'function') {
		flags.unknownFn = opts.unknown;
	}

	if (typeof opts.boolean === 'boolean' && opts.boolean) {
		flags.allBools = true;
	} else {
		[].concat(opts.boolean).filter(Boolean).forEach(function (key) {
			flags.bools[key] = true;
		});
	}

	var aliases = {};

	function aliasIsBoolean(key) {
		return aliases[key].some(function (x) {
			return flags.bools[x];
		});
	}

	Object.keys(opts.alias || {}).forEach(function (key) {
		aliases[key] = [].concat(opts.alias[key]);
		aliases[key].forEach(function (x) {
			aliases[x] = [key].concat(aliases[key].filter(function (y) {
				return x !== y;
			}));
		});
	});

	[].concat(opts.string).filter(Boolean).forEach(function (key) {
		flags.strings[key] = true;
		if (aliases[key]) {
			[].concat(aliases[key]).forEach(function (k) {
				flags.strings[k] = true;
			});
		}
	});

	var defaults = opts.default || {};

	var argv = { _: [] };

	function argDefined(key, arg) {
		return (flags.allBools && (/^--[^=]+$/).test(arg))
			|| flags.strings[key]
			|| flags.bools[key]
			|| aliases[key];
	}

	function setKey(obj, keys, value) {
		var o = obj;
		for (var i = 0; i < keys.length - 1; i++) {
			var key = keys[i];
			if (isConstructorOrProto(o, key)) { return; }
			if (o[key] === undefined) { o[key] = {}; }
			if (
				o[key] === Object.prototype
				|| o[key] === Number.prototype
				|| o[key] === String.prototype
			) {
				o[key] = {};
			}
			if (o[key] === Array.prototype) { o[key] = []; }
			o = o[key];
		}

		var lastKey = keys[keys.length - 1];
		if (isConstructorOrProto(o, lastKey)) { return; }
		if (
			o === Object.prototype
			|| o === Number.prototype
			|| o === String.prototype
		) {
			o = {};
		}
		if (o === Array.prototype) { o = []; }
		if (o[lastKey] === undefined || flags.bools[lastKey] || typeof o[lastKey] === 'boolean') {
			o[lastKey] = value;
		} else if (Array.isArray(o[lastKey])) {
			o[lastKey].push(value);
		} else {
			o[lastKey] = [o[lastKey], value];
		}
	}

	function setArg(key, val, arg) {
		if (arg && flags.unknownFn && !argDefined(key, arg)) {
			if (flags.unknownFn(arg) === false) { return; }
		}

		var value = !flags.strings[key] && isNumber(val)
			? Number(val)
			: val;
		setKey(argv, key.split('.'), value);

		(aliases[key] || []).forEach(function (x) {
			setKey(argv, x.split('.'), value);
		});
	}

	Object.keys(flags.bools).forEach(function (key) {
		setArg(key, defaults[key] === undefined ? false : defaults[key]);
	});

	var notFlags = [];

	if (args.indexOf('--') !== -1) {
		notFlags = args.slice(args.indexOf('--') + 1);
		args = args.slice(0, args.indexOf('--'));
	}

	for (var i = 0; i < args.length; i++) {
		var arg = args[i];
		var key;
		var next;

		if ((/^--.+=/).test(arg)) {
			// Using [\s\S] instead of . because js doesn't support the
			// 'dotall' regex modifier. See:
			// http://stackoverflow.com/a/1068308/13216
			var m = arg.match(/^--([^=]+)=([\s\S]*)$/);
			key = m[1];
			var value = m[2];
			if (flags.bools[key]) {
				value = value !== 'false';
			}
			setArg(key, value, arg);
		} else if ((/^--no-.+/).test(arg)) {
			key = arg.match(/^--no-(.+)/)[1];
			setArg(key, false, arg);
		} else if ((/^--.+/).test(arg)) {
			key = arg.match(/^--(.+)/)[1];
			next = args[i + 1];
			if (
				next !== undefined
				&& !(/^(-|--)[^-]/).test(next)
				&& !flags.bools[key]
				&& !flags.allBools
				&& (aliases[key] ? !aliasIsBoolean(key) : true)
			) {
				setArg(key, next, arg);
				i += 1;
			} else if ((/^(true|false)$/).test(next)) {
				setArg(key, next === 'true', arg);
				i += 1;
			} else {
				setArg(key, flags.strings[key] ? '' : true, arg);
			}
		} else if ((/^-[^-]+/).test(arg)) {
			var letters = arg.slice(1, -1).split('');

			var broken = false;
			for (var j = 0; j < letters.length; j++) {
				next = arg.slice(j + 2);

				if (next === '-') {
					setArg(letters[j], next, arg);
					continue;
				}

				if ((/[A-Za-z]/).test(letters[j]) && next[0] === '=') {
					setArg(letters[j], next.slice(1), arg);
					broken = true;
					break;
				}

				if (
					(/[A-Za-z]/).test(letters[j])
					&& (/-?\d+(\.\d*)?(e-?\d+)?$/).test(next)
				) {
					setArg(letters[j], next, arg);
					broken = true;
					break;
				}

				if (letters[j + 1] && letters[j + 1].match(/\W/)) {
					setArg(letters[j], arg.slice(j + 2), arg);
					broken = true;
					break;
				} else {
					setArg(letters[j], flags.strings[letters[j]] ? '' : true, arg);
				}
			}

			key = arg.slice(-1)[0];
			if (!broken && key !== '-') {
				if (
					args[i + 1]
					&& !(/^(-|--)[^-]/).test(args[i + 1])
					&& !flags.bools[key]
					&& (aliases[key] ? !aliasIsBoolean(key) : true)
				) {
					setArg(key, args[i + 1], arg);
					i += 1;
				} else if (args[i + 1] && (/^(true|false)$/).test(args[i + 1])) {
					setArg(key, args[i + 1] === 'true', arg);
					i += 1;
				} else {
					setArg(key, flags.strings[key] ? '' : true, arg);
				}
			}
		} else {
			if (!flags.unknownFn || flags.unknownFn(arg) !== false) {
				argv._.push(flags.strings._ || !isNumber(arg) ? arg : Number(arg));
			}
			if (opts.stopEarly) {
				argv._.push.apply(argv._, args.slice(i + 1));
				break;
			}
		}
	}

	Object.keys(defaults).forEach(function (k) {
		if (!hasKey(argv, k.split('.'))) {
			setKey(argv, k.split('.'), defaults[k]);

			(aliases[k] || []).forEach(function (x) {
				setKey(argv, x.split('.'), defaults[k]);
			});
		}
	});

	if (opts['--']) {
		argv['--'] = notFlags.slice();
	} else {
		notFlags.forEach(function (k) {
			argv._.push(k);
		});
	}

	return argv;
}
```

# Build 1

```
// Command-line argument parser. Single ES module, Node.js built-ins only.

const FORBIDDEN = new Set(['__proto__', 'constructor']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/; // small e only
const HEX_RE = /^0x[0-9a-fA-F]+$/;                              // hex without a sign
const PUNCT_RE = /^[!-\/:-@\[-`{-~]/;                           // ASCII punctuation at start
const ENDS_IN_DIGIT_RE = /\d$/;
const LETTER_RE = /^[A-Za-z]$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumeric = (s) => NUMBER_RE.test(s) || HEX_RE.test(s);
const isOptionLike = (s) => s.length > 1 && s[0] === '-';
const toList = (v) => {
  if (v === undefined || v === null || typeof v === 'boolean') return [];
  return (Array.isArray(v) ? v : [v]).map(String);
};
const pushAll = (target, words) => {
  for (const w of words) target.push(w);
};
const cloneValue = (v) => (typeof v === 'object' && v !== null ? structuredClone(v) : v);

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @param {string|string[]|boolean} [opts.boolean]
 * @param {string|string[]} [opts.string]
 * @param {Object<string, string|string[]>} [opts.alias]
 * @param {Object<string, any>} [opts.default]
 * @param {boolean} [opts.stopEarly]
 * @param {boolean} [opts['--']]
 * @param {(arg: string) => boolean|void} [opts.unknown]
 * @returns {Record<string, any>}
 */
export default function parse(args = [], opts = {}) {
  const o = opts ?? {};
  const stopEarly = o.stopEarly === true;
  const dashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const boolAll = o.boolean === true;
  const boolList = boolAll ? [] : toList(o.boolean);
  const stringList = toList(o.string);
  const aliasPairs = Object.entries(o.alias ?? {}).map(([k, v]) => [k, toList(v)]);

  // Alias graph: names linked to the names they are aliased with.
  const adj = new Map();
  const link = (a, b) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const [key, targets] of aliasPairs) {
    for (const t of targets) link(key, t);
  }

  const groupCache = new Map();
  const groupOf = (name) => {
    if (groupCache.has(name)) return groupCache.get(name);
    if (!adj.has(name)) return [name];
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length > 0) {
      const n = stack.pop();
      for (const m of adj.get(n)) {
        if (!seen.has(m)) {
          seen.add(m);
          stack.push(m);
        }
      }
    }
    const group = [...seen];
    for (const m of group) groupCache.set(m, group);
    return group;
  };
  const expand = (names) => {
    const out = new Set();
    for (const n of names) for (const m of groupOf(n)) out.add(m);
    return out;
  };

  const stringSet = expand(stringList);
  const boolSet = expand(boolList);             // boolean names, closed over aliases
  const boolDirect = new Set(boolList);         // literal names only (used for --name=value)
  const declared = new Set([...stringSet, ...boolSet, ...adj.keys()]);

  const convert = (name, raw) => {
    if (stringSet.has(name)) return raw;
    return isNumeric(raw) ? Number(raw) : raw;
  };
  const rejected = (arg) => unknown !== null && unknown(arg) === false;

  const result = { _: [] };
  if (dashDash) result['--'] = [];

  const hasPath = (name) => {
    let obj = result;
    for (const seg of name.split('.')) {
      if (!isPlainObject(obj) || !hasOwn(obj, seg)) return false;
      obj = obj[seg];
    }
    return true;
  };

  // Write a value at a (possibly dotted) name. When `collect` is set, repeats
  // are gathered into an array unless the option is boolean or holds true/false.
  const place = (name, value, collect) => {
    const segs = name.split('.');
    if (segs.some((s) => FORBIDDEN.has(s))) return;
    let obj = result;
    for (const seg of segs.slice(0, -1)) {
      if (!hasOwn(obj, seg) || !isPlainObject(obj[seg])) obj[seg] = {};
      obj = obj[seg];
    }
    const last = segs[segs.length - 1];
    if (!collect || !hasOwn(obj, last)) {
      obj[last] = value;
      return;
    }
    const cur = obj[last];
    if (boolSet.has(name) || cur === true || cur === false) {
      obj[last] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      obj[last] = [cur, value];
    }
  };

  // Set an option and all of its aliases.
  const assign = (name, value) => {
    for (const m of groupOf(name)) place(m, value, true);
  };

  const emitText = (words) => pushAll(dashDash ? result['--'] : result._, words);

  // After a loose word with stopEarly: the first "--" is removed, words before
  // it go to _, words after it go to -- (if enabled) or _.
  const stopTail = (rest) => {
    const k = rest.indexOf('--');
    if (k === -1) {
      pushAll(result._, rest);
      return;
    }
    pushAll(result._, rest.slice(0, k));
    emitText(rest.slice(k + 1));
  };

  // Decide the value of an option whose next word may be its value.
  // Returns { used: 0|1, value }.
  const readValue = (name, dbl, i) => {
    const has = i + 1 < args.length;
    const nxt = has ? args[i + 1] : undefined;
    const isStr = stringSet.has(name);

    if (boolSet.has(name) || (boolAll && dbl)) {
      if (has && (nxt === 'true' || nxt === 'false')) {
        return { used: 1, value: isStr ? nxt : nxt === 'true' };
      }
      return { used: 0, value: isStr ? '' : true };
    }

    if (has && !isOptionLike(nxt) && (dbl || nxt !== '')) {
      return { used: 1, value: convert(name, nxt) };
    }
    return { used: 0, value: isStr ? '' : true };
  };

  const handleDouble = (arg, i) => {
    // --name=value
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      const key = arg.slice(2, eq);
      const raw = arg.slice(eq + 1);
      if (key === '') return 0;
      if (!declared.has(key) && rejected(arg)) return 0;
      const value = boolDirect.has(key) ? raw !== 'false' : convert(key, raw);
      assign(key, value);
      return 0;
    }

    // --no-name: always false, never takes the next word
    if (arg.startsWith('--no-') && arg.length > 5) {
      const name = arg.slice(5);
      const known = declared.has(name) || boolAll;
      if (!known && rejected(arg)) return 0;
      assign(name, false);
      return 0;
    }

    // --name [value]
    const name = arg.slice(2);
    const r = readValue(name, true, i);
    const known = declared.has(name) || boolAll;
    if (known || !rejected(arg)) assign(name, r.value);
    return r.used;
  };

  const handleSingle = (arg, i) => {
    const s = arg.slice(1);
    for (let j = 0; j < s.length; j++) {
      const c = s[j];
      const rest = s.slice(j + 1);
      const isLast = j === s.length - 1;

      // A letter that takes the rest of the group as its value.
      if (!isLast && LETTER_RE.test(c) &&
          (rest[0] === '=' || PUNCT_RE.test(rest) || ENDS_IN_DIGIT_RE.test(rest))) {
        const raw = rest[0] === '=' ? rest.slice(1) : rest;
        if (declared.has(c) || !rejected(arg)) assign(c, convert(c, raw));
        return 0;
      }

      // Earlier letters are simply on (or empty text for string options).
      if (!isLast) {
        if (declared.has(c) || !rejected(arg)) assign(c, stringSet.has(c) ? '' : true);
        continue;
      }

      // The last letter may take the next word.
      const r = readValue(c, false, i);
      if (declared.has(c) || !rejected(arg)) assign(c, r.value);
      return r.used;
    }
    return 0;
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--') {
      emitText(args.slice(i + 1));
      break;
    }

    if (isOptionLike(arg)) {
      i += arg.startsWith('--') ? handleDouble(arg, i) : handleSingle(arg, i);
      continue;
    }

    // Loose word
    if (!rejected(arg)) result._.push(convert('_', arg));
    if (stopEarly) {
      stopTail(args.slice(i + 1));
      break;
    }
  }

  // Defaults fill in names that were not given.
  for (const [key, value] of Object.entries(o.default ?? {})) {
    for (const m of groupOf(key)) {
      if (!hasPath(m)) place(m, cloneValue(value), false);
    }
  }

  // Declared booleans that were never given are false, aliases included.
  for (const name of boolSet) {
    if (!hasPath(name)) place(name, false, false);
  }

  return result;
}
```

# Build 2

```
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

# Build 3

```
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{N}\p{M}]/u;
const ENDS_IN_NUMBER = /\d\.?$/;

const list = (value) => [].concat(value ?? []).filter(Boolean).map(String);
const looksNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
const isOption = (word) => word.length > 1 && word[0] === '-';
const isTrueOrFalse = (word) => word === 'true' || word === 'false';
const isContainer = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isUnsafe = (path) =>
  path.some((part) => part === '__proto__' || part === 'constructor');

/** Map every aliased name to the full set of names (itself included) it shares. */
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias ?? {})) {
    const merged = new Set();
    for (const member of [name, ...list(others)]) {
      for (const existing of groups.get(member) ?? [member]) merged.add(existing);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

/**
 * Turn command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts]
 * @returns {object}
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const groups = buildAliasGroups(options.alias);
  const namesOf = (name) => groups.get(name) ?? [name];

  // Names listed in `boolean` themselves, and those names plus their aliases.
  const declaredBooleans = new Set(allBooleans ? [] : list(options.boolean));
  const booleans = new Set([...declaredBooleans].flatMap((name) => [...namesOf(name)]));
  const strings = new Set(list(options.string).flatMap((name) => [...namesOf(name)]));

  const result = {};
  const loose = [];
  // Nested objects made here, as opposed to ones that came from `default`.
  const created = new WeakSet();

  const isKnown = (name) =>
    strings.has(name) || declaredBooleans.has(name) || groups.has(name);

  const bareValue = (name) => (strings.has(name) ? '' : true);

  /** Store a typed value under one name, collecting repeats. */
  function store(name, value) {
    if (name === '_') {
      loose.push(value);
      return;
    }
    const path = name.split('.');
    // `_` always stays a plain list of words, so nothing may be nested in it.
    if (path[0] === '_' || isUnsafe(path)) return;

    const last = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part) || !isContainer(target[part])) {
        target[part] = {};
        created.add(target[part]);
      }
      target = target[part];
    }

    const current = Object.hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || booleans.has(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  /** Store a fallback under one name, never disturbing what is already there. */
  function fill(name, value) {
    const path = name.split('.');
    if (path[0] === '_' || isUnsafe(path)) return;

    const last = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part)) {
        target[part] = {};
        created.add(target[part]);
      } else if (!isContainer(target[part])) {
        return;
      } else if (!created.has(target[part])) {
        // Copy, so that the caller's default objects are not modified.
        target[part] = { ...target[part] };
        created.add(target[part]);
      }
      target = target[part];
    }
    if (!Object.hasOwn(target, last)) target[last] = value;
  }

  /** Handle one typed option: ask `unknown`, convert, store under all names. */
  function setOption(name, raw, word, known = isKnown(name)) {
    if (!known && unknown && unknown(word) === false) return;
    const value =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw)
        ? Number(raw)
        : raw;
    for (const each of namesOf(name)) store(each, value);
  }

  /** Handle a `--word`. Returns true if it used up the next word. */
  function readLong(word, next) {
    const assigned = /^--([^=]+)=([\s\S]*)$/.exec(word);
    if (assigned) {
      const [, name, text] = assigned;
      setOption(name, declaredBooleans.has(name) ? text !== 'false' : text, word);
      return false;
    }

    const coveredByAll = allBooleans && !word.includes('=');

    if (word.startsWith('--no-') && word.length > 5) {
      const name = word.slice(5);
      setOption(name, false, word, coveredByAll || isKnown(name));
      return false;
    }

    const name = word.slice(2);
    const known = coveredByAll || isKnown(name);
    if (next !== undefined && !isOption(next)) {
      if (!booleans.has(name) && !allBooleans) {
        setOption(name, next, word, known);
        return true;
      }
      // Under `boolean: true` a string option never takes the next word.
      if (isTrueOrFalse(next) && (booleans.has(name) || !strings.has(name))) {
        setOption(name, next === 'true', word, known);
        return true;
      }
    }
    setOption(name, bareValue(name), word, known);
    return false;
  }

  /** Handle a `-group`. Returns true if it used up the next word. */
  function readShort(word, next) {
    const letters = [...word.slice(1)];
    const last = letters.pop();

    for (let i = 0; i < letters.length; i++) {
      const letter = letters[i];
      const rest = letters.slice(i + 1).join('') + last;
      if (
        STARTS_WITH_PUNCTUATION.test(rest) ||
        (LETTER.test(letter) && ENDS_IN_NUMBER.test(rest))
      ) {
        setOption(letter, rest[0] === '=' ? rest.slice(1) : rest, word);
        return false;
      }
      setOption(letter, bareValue(letter), word);
    }

    // An empty next word is deliberately not taken here.
    if (next && !isOption(next)) {
      if (!booleans.has(last)) {
        setOption(last, next, word);
        return true;
      }
      if (isTrueOrFalse(next)) {
        setOption(last, next === 'true', word);
        return true;
      }
    }
    setOption(last, bareValue(last), word);
    return false;
  }

  const all = Array.from(args ?? [], String);
  const separator = all.indexOf('--');
  const words = separator === -1 ? all : all.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : all.slice(separator + 1);

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (isOption(word)) {
      const read = word[1] === '-' ? readLong : readShort;
      if (read(word, words[i + 1])) i++;
      continue;
    }

    if (!unknown || unknown(word) !== false) {
      loose.push(!strings.has('_') && looksNumeric(word) ? Number(word) : word);
    }
    if (options.stopEarly) {
      for (const remaining of words.slice(i + 1)) loose.push(remaining);
      break;
    }
  }

  // Fallbacks go in last, so typed values never collect alongside them.
  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (value === undefined) continue;
    for (const each of namesOf(name)) fill(each, value);
  }
  for (const name of booleans) fill(name, false);

  if (options['--']) {
    result['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) loose.push(word);
  }
  result._ = loose;

  return result;
}
```

# Build 4

```
// Signed decimals with an optional small-e exponent, or unsigned 0x hex.
const NUMBER = /^(?:0x[0-9a-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{N}]/u;
const ENDS_IN_NUMBER = /\d\.?$/;
const FORBIDDEN = new Set(['__proto__', 'constructor']);

const toList = (value) => (value === undefined || value === null ? [] : [].concat(value));
const convert = (text) => (NUMBER.test(text) ? Number(text) : text);
const isOption = (word) => word.length > 1 && word.startsWith('-');
const isBooleanWord = (word) => word === 'true' || word === 'false';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// "a.b" is a nested path. Names such as "." or "a." are kept literally.
function toPath(name) {
  const parts = name.split('.');
  return parts.includes('') ? [name] : parts;
}

const isForbidden = (name) => toPath(name).some((part) => FORBIDDEN.has(part));

// Copy defaults so that the result never shares (or changes) the caller's objects.
function clone(value) {
  if (Array.isArray(value)) return value.map(clone);
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !FORBIDDEN.has(key))
      .map(([key, item]) => [key, clone(item)]),
  );
}

function read(target, path) {
  let node = target;
  for (let i = 0; i < path.length; i++) {
    if (i > 0 && !isPlainObject(node)) return undefined;
    if (!Object.hasOwn(node, path[i])) return undefined;
    node = node[path[i]];
  }
  return node;
}

// True if the path is filled, or blocked by a value that is not an object.
function isTaken(target, path) {
  let node = target;
  for (let i = 0; i < path.length; i++) {
    if (!Object.hasOwn(node, path[i])) return false;
    node = node[path[i]];
    if (!isPlainObject(node)) return true;
  }
  return true;
}

function write(target, path, value) {
  let node = target;
  for (const part of path.slice(0, -1)) {
    if (!Object.hasOwn(node, part) || !isPlainObject(node[part])) node[part] = {};
    node = node[part];
  }
  node[path.at(-1)] = value;
}

// Map every aliased name to the full set of names that mean the same thing.
function buildAliasGroups(alias) {
  const groups = new Map();
  for (const [name, others] of Object.entries(alias)) {
    const merged = new Set();
    for (const member of [name, ...toList(others)]) {
      for (const linked of groups.get(member) ?? [member]) merged.add(linked);
    }
    for (const member of merged) groups.set(member, merged);
  }
  return groups;
}

export default function parse(args, opts = {}) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const booleans = new Set(typeof options.boolean === 'boolean' ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));
  const groups = buildAliasGroups(options.alias ?? {});
  const unknown = typeof options.unknown === 'function' ? options.unknown : undefined;
  const keepLooseText = strings.has('_');

  const result = { _: [] };
  if (options['--']) result['--'] = [];
  const afterDashes = options['--'] ? result['--'] : result._;

  const namesOf = (name) => [...(groups.get(name) ?? [name])];
  const isBoolean = (name) => namesOf(name).some((n) => booleans.has(n));
  const isString = (name) => namesOf(name).some((n) => strings.has(n));
  const isKnown = (name) => groups.has(name) || booleans.has(name) || strings.has(name);
  const accepts = (word) => !unknown || unknown(word) !== false;

  function store(name, value) {
    if (isForbidden(name)) return;

    // The reserved result arrays can be appended to, but never replaced.
    const root = toPath(name)[0];
    if (root === '_' || (root === '--' && options['--'])) {
      if (name === root) result[root].push(value);
      return;
    }

    const previous = read(result, toPath(name));
    let next = value;
    if (previous !== undefined && !isBoolean(name) && typeof previous !== 'boolean') {
      next = Array.isArray(previous) ? [...previous, value] : [previous, value];
    }
    for (const alias of namesOf(name)) {
      if (!isForbidden(alias)) write(result, toPath(alias), next);
    }
  }

  const valueFor = (name, text) => (isString(name) ? text : convert(text));
  const emptyValueFor = (name) => (isString(name) ? '' : true);

  // Decide the value of an option that has nothing attached to it.
  function takeNext(name, next, { onOff, allowEmpty }) {
    const available = next !== undefined && !isOption(next) && (allowEmpty || next !== '');

    // With `boolean: true`, a string option never takes the following word.
    if (onOff && allBooleans && isString(name) && !isBoolean(name)) {
      return { value: '', used: 0 };
    }
    if (onOff || isBoolean(name)) {
      return available && isBooleanWord(next)
        ? { value: next === 'true', used: 1 }
        : { value: emptyValueFor(name), used: 0 };
    }
    return available
      ? { value: valueFor(name, next), used: 1 }
      : { value: emptyValueFor(name), used: 0 };
  }

  // Handle a double-dash word. Returns how many following words it used.
  function parseLong(word, next) {
    const equals = word.indexOf('=', 3);
    let name;
    let value;
    let used = 0;
    let known;

    if (equals !== -1) {
      name = word.slice(2, equals);
      const text = word.slice(equals + 1);
      // Only a name listed in `boolean` itself converts here, not its aliases.
      value = booleans.has(name) ? text !== 'false' : valueFor(name, text);
      known = isKnown(name);
    } else if (word.startsWith('--no-') && word.length > 5) {
      name = word.slice(5);
      value = false;
      known = allBooleans || isKnown(name);
    } else {
      name = word.slice(2);
      ({ value, used } = takeNext(name, next, { onOff: allBooleans, allowEmpty: true }));
      known = allBooleans || isKnown(name);
    }

    if (known || accepts(word)) store(name, value);
    return used;
  }

  // Handle a single-dash group. Returns how many following words it used.
  function parseShort(word, next) {
    const letters = Array.from(word.slice(1));

    for (let i = 0; i < letters.length; i++) {
      const name = letters[i];
      const rest = letters.slice(i + 1).join('');
      const attached =
        rest !== '' &&
        LETTER.test(name) &&
        (STARTS_WITH_PUNCTUATION.test(rest) || ENDS_IN_NUMBER.test(rest));

      let value;
      let used = 0;
      if (attached) {
        value = valueFor(name, rest.startsWith('=') ? rest.slice(1) : rest);
      } else if (rest !== '') {
        value = emptyValueFor(name);
      } else {
        ({ value, used } = takeNext(name, next, { onOff: false, allowEmpty: false }));
      }

      if (isKnown(name) || accepts(word)) store(name, value);
      if (attached || rest === '') return used;
    }
    return 0;
  }

  for (let i = 0; i < args.length; i++) {
    const word = args[i];

    if (word === '--') {
      for (const rest of args.slice(i + 1)) afterDashes.push(rest);
      break;
    }

    if (isOption(word)) {
      i += word.startsWith('--') ? parseLong(word, args[i + 1]) : parseShort(word, args[i + 1]);
      continue;
    }

    if (accepts(word)) result._.push(keepLooseText ? word : convert(word));

    if (options.stopEarly) {
      const rest = args.slice(i + 1);
      const dashes = rest.indexOf('--');
      const before = dashes === -1 ? rest : rest.slice(0, dashes);
      const after = dashes === -1 ? [] : rest.slice(dashes + 1);
      for (const item of before) result._.push(item);
      for (const item of after) afterDashes.push(item);
      break;
    }
  }

  // Defaults fill in whatever was not typed, under every alias.
  function fill(name, value) {
    const names = namesOf(name).filter((n) => !isForbidden(n) && toPath(n)[0] !== '_');
    if (names.some((n) => read(result, toPath(n)) !== undefined)) return;
    const copy = clone(value);
    for (const n of names) {
      if (!isTaken(result, toPath(n))) write(result, toPath(n), copy);
    }
  }

  for (const [name, value] of Object.entries(options.default ?? {})) {
    if (!isForbidden(name)) fill(name, value);
  }
  for (const name of booleans) {
    if (!isForbidden(name)) fill(name, false);
  }

  return result;
}
```
