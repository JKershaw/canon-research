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
- A default for a `boolean` option only counts under the name listed in `boolean`; one given only under its alias is ignored, and both names are false when the option is not typed.
- Aliases do not chain: with `{a: 'b', b: 'c'}`, `--a 1` sets `a` and `b` but not `c`, and `--b 1` sets `b` and `c` but not `a`.
- A digit in a single-dash group also takes the rest as its value when the rest starts with punctuation, so `-1.5` sets the option `1` to 0.5.
- A single punctuation character at the very end of a single-dash group is an option of its own, so `-p/` sets both `p` and `/` to true, except that a final `-` becomes the value of the letter before it and a final `=` gives that letter empty text.
- In a single-dash group a space counts as punctuation but an underscore does not, so the single word `-m hi` gives `m` the text ` hi`, while `-a_b` sets `a`, `_` and `b` as separate options.
- Hex numbers may be written with a small or capital `x`, so `0X1F` becomes 31.
- Giving an option a plain value such as a number, text or true and then a nested one, as in `--a 1 --a.b 2`, fails with an error.
- With `boolean: true`, a `string` option typed as `--name true` or `--name false` does take that word, as a real true or false and not as text.
- The exception to dashed words never being values is a word starting with three or more dashes, which an option before it does take as its value, so `--a ---b` gives `a` the text `---b`.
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
// argv.js: turn the words typed after a command into an object.
// Uses only ECMAScript built-ins; no Node-specific APIs.

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const toList = (v) => (v == null ? [] : [].concat(v)).filter((x) => typeof x === 'string');

const isLetterChar = (c) => /\p{L}/u.test(c);
const isDigitChar = (c) => /^[0-9]$/.test(c);
const isPunctChar = (c) => !/[\p{L}\p{N}_]/u.test(c);

// A rest consisting of exactly one punctuation character (other than '-' or '=')
// is an option of its own rather than a value.
function isOwnPunct(rest) {
  const chars = Array.from(rest);
  return chars.length === 1 && isPunctChar(chars[0]) && chars[0] !== '-' && chars[0] !== '=';
}

// Whether a single-dash letter takes the rest of its group as its value.
function takesRest(ch, rest) {
  if (rest === '' || isOwnPunct(rest)) return false;
  const first = Array.from(rest)[0];
  if (isLetterChar(ch)) return isPunctChar(first) || /[0-9]$/.test(rest);
  if (isDigitChar(ch)) return isPunctChar(first);
  return false;
}

const NUMBER_RE = /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;

function asNumber(text) {
  if (HEX_RE.test(text)) return parseInt(text.slice(2), 16);
  if (NUMBER_RE.test(text)) return Number(text);
  return undefined;
}

const keepNumber = (text) => {
  const n = asNumber(text);
  return n === undefined ? text : n;
};

// Whether a following word may be consumed as the value of the option before it.
function canTakeValue(word, single) {
  if (word === undefined) return false;
  if (single && word === '') return false;
  if (word.startsWith('---')) return true;
  if (word.startsWith('-')) return word === '-';
  return true;
}

export default function parse(args, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const words = Array.isArray(args) ? args.map(String) : [];

  const allBools = options.boolean === true;
  const bools = new Set(allBools ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const defaults = isObject(options.default) ? options.default : {};

  // Aliases are directional: setting a name also sets the names it lists.
  // `rev` is only used to decide whether a neighbouring name is boolean.
  const fwd = new Map();
  const rev = new Map();
  const aliasNames = new Set();
  if (isObject(options.alias)) {
    for (const [name, targets] of Object.entries(options.alias)) {
      const list = toList(targets);
      fwd.set(name, [...(fwd.get(name) || []), ...list]);
      aliasNames.add(name);
      for (const t of list) {
        aliasNames.add(t);
        rev.set(t, [...(rev.get(t) || []), name]);
      }
    }
  }
  const fwdOf = (n) => fwd.get(n) || [];
  const oneHop = (n) => [...fwdOf(n), ...(rev.get(n) || [])];
  const aliasOfBool = (n) => oneHop(n).some((x) => bools.has(x));

  // Aliases of string options are string options too.
  for (const s of [...strings]) for (const x of oneHop(s)) strings.add(x);

  const isKnown = (n) => bools.has(n) || strings.has(n) || aliasNames.has(n);
  const isStr = (n) => strings.has(n);
  const toValue = (name, raw) => (isStr(name) ? raw : keepNumber(raw));

  const out = { _: [] };

  function hasPath(path) {
    let node = out;
    for (const seg of path.split('.')) {
      if (!isObject(node) || !hasOwn(node, seg)) return false;
      node = node[seg];
    }
    return true;
  }

  // Writes one name. With collect=true, repeats gather into arrays,
  // and booleans are replaced. Throws on a plain/nested conflict.
  function assign(path, value, collect) {
    const segs = path.split('.');
    if (segs[0] === '_' || segs.some((s) => FORBIDDEN.has(s))) return;

    let node = out;
    for (let k = 0; k < segs.length - 1; k++) {
      const seg = segs[k];
      if (!hasOwn(node, seg)) {
        node[seg] = {};
      } else if (!isObject(node[seg])) {
        throw new Error(
          `option "${path}" conflicts with a value already set at "${segs.slice(0, k + 1).join('.')}"`,
        );
      }
      node = node[seg];
    }

    const leaf = segs[segs.length - 1];
    if (!hasOwn(node, leaf)) {
      node[leaf] = value;
      return;
    }
    const prev = node[leaf];
    if (isObject(prev)) {
      throw new Error(`option "${path}" conflicts with a nested option of the same name`);
    }
    if (!collect || bools.has(path) || typeof prev === 'boolean') {
      node[leaf] = value;
    } else if (Array.isArray(prev)) {
      prev.push(value);
    } else {
      node[leaf] = [prev, value];
    }
  }

  const setOption = (name, value) => {
    for (const n of [name, ...fwdOf(name)]) assign(n, value, true);
  };

  // Booleans start false (or their own default) under their names and aliases.
  for (const b of bools) {
    const value = hasOwn(defaults, b) && defaults[b] !== undefined ? defaults[b] : false;
    for (const n of [b, ...oneHop(b)]) {
      if (n !== b && bools.has(n)) continue; // a boolean names itself
      try {
        assign(n, value, false);
      } catch {
        // conflicting configuration; leave it unset
      }
    }
  }

  // Words after the first "--" are text and never reach unknown.
  const sep = words.indexOf('--');
  const body = sep === -1 ? words : words.slice(0, sep);
  const notFlags = sep === -1 ? [] : words.slice(sep + 1);

  for (let i = 0; i < body.length; i++) {
    const arg = body[i];

    // Loose word: a lone "-" or anything without a leading dash.
    if (!arg.startsWith('-') || arg === '-') {
      if (!unknown || unknown(arg) !== false) {
        out._.push(strings.has('_') ? arg : keepNumber(arg));
      }
      if (options.stopEarly) {
        out._.push(...body.slice(i + 1));
        break;
      }
      continue;
    }

    // Double-dash option.
    if (arg.startsWith('--')) {
      const text = arg.slice(2);
      const eq = text.indexOf('=');

      if (eq === 0) continue; // "--=..." names nothing

      if (eq > 0) {
        const name = text.slice(0, eq);
        if (!isKnown(name) && unknown && unknown(arg) === false) continue;
        const raw = text.slice(eq + 1);
        setOption(name, bools.has(name) ? raw !== 'false' : toValue(name, raw));
        continue;
      }

      if (text.length > 3 && text.startsWith('no-')) {
        setOption(text.slice(3), false);
        continue;
      }

      const name = text;
      const next = body[i + 1];
      const boolish = bools.has(name) || allBools || aliasOfBool(name);
      let value;
      let took = false;

      if (!boolish && canTakeValue(next, false)) {
        value = toValue(name, next);
        took = true;
      } else if (boolish && (next === 'true' || next === 'false')) {
        value = next === 'true';
        took = true;
      } else {
        value = isStr(name) ? '' : true;
      }
      if (took) i++;

      const known = allBools || isKnown(name);
      if (!known && unknown && unknown(arg) === false) continue;
      setOption(name, value);
      continue;
    }

    // Single-dash group: each letter is its own option.
    const chars = Array.from(arg.slice(1));
    for (let k = 0; k < chars.length; k++) {
      const ch = chars[k];
      const rest = chars.slice(k + 1).join('');

      if (k === chars.length - 1) {
        // Final character: a trailing "-" is dropped and never an option.
        if (ch === '-') break;

        const next = body[i + 1];
        const boolish = bools.has(ch) || aliasOfBool(ch);
        let value;
        let took = false;

        if (!boolish && canTakeValue(next, true)) {
          value = toValue(ch, next);
          took = true;
        } else if (boolish && (next === 'true' || next === 'false')) {
          value = next === 'true';
          took = true;
        } else {
          value = isStr(ch) ? '' : true;
        }
        if (took) i++;

        if (!isKnown(ch) && unknown && unknown(arg) === false) break;
        setOption(ch, value);
        break;
      }

      if (takesRest(ch, rest)) {
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        if (!isKnown(ch) && unknown && unknown(arg) === false) break;
        setOption(ch, toValue(ch, raw));
        break;
      }

      if (isKnown(ch) || !unknown || unknown(arg) !== false) {
        setOption(ch, isStr(ch) ? '' : true);
      }
    }
  }

  // Defaults fill in only what was not typed. Boolean defaults are handled above.
  for (const [key, value] of Object.entries(defaults)) {
    if (bools.has(key)) continue;
    for (const n of [key, ...oneHop(key)]) {
      if (bools.has(n) || hasPath(n)) continue;
      try {
        assign(n, value, false);
      } catch {
        // conflicting default; skip
      }
    }
  }

  if (options['--']) {
    out['--'] = notFlags;
  } else {
    out._.push(...notFlags);
  }

  return out;
}
```

# Build 2

```
// argv.js: parse command-line words into an object. No dependencies.
//
// Design choices where the spec left room:
// - `_` always holds loose words. An option named `_` (as in `-a_b`) is parsed
//   as its own option, but its value is not stored, so it can't overwrite the array.
// - `--` and `_` are reserved top-level keys, so options with those names are ignored.
// - Options whose dotted path contains `__proto__` or `constructor` are ignored.
// - An alias link is one-way and one level deep: setting `a` also sets the names
//   listed under `a`, but not the names that point at `a`.
// - Giving a key both a plain value and a nested value throws, in either order.
// - Defaults and "false" for unset booleans are applied only after parsing,
//   so they never count as earlier values.

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const toList = (value) => [].concat(value ?? []).filter((item) => typeof item === 'string');
const unique = (items) => [...new Set(items)];
const pushAll = (target, items) => {
  for (const item of items) target.push(item);
};

const BLOCKED = new Set(['__proto__', 'constructor']);
const RESERVED = new Set(['_', '--']);

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0[xX][0-9a-fA-F]+$/;
const WORD_CHAR = /[\p{L}\p{N}_]/u;
const DIGIT = /[0-9]/;
const ENDS_IN_DIGIT = /[0-9]$/;

const isPunct = (char) => !WORD_CHAR.test(char);

// Turns text into a number when it looks like one, unless the option is a string option.
function coerce(text, asString) {
  if (asString) return text;
  return NUMBER.test(text) || HEX.test(text) ? Number(text) : text;
}

// Whether a word may be taken as the value of the option before it.
// `dbl` is true when that option was written with two dashes.
function takesValue(word, dbl) {
  if (word.startsWith('---')) return true; // the one exception to "dashed words are options"
  if (word.startsWith('-') && word.length > 1) return false;
  if (word === '') return dbl; // empty text only for double-dash options
  return true;
}

export default function parse(args, opts) {
  opts = opts ?? {};
  const list = Array.from(args ?? [], String);
  const stopEarly = Boolean(opts.stopEarly);
  const dashdash = Boolean(opts['--']);
  const allBools = opts.boolean === true;
  const unknownFn = typeof opts.unknown === 'function' ? opts.unknown : null;

  // ---- option metadata -------------------------------------------------------
  const bools = new Set(allBools ? [] : toList(opts.boolean));
  const strs = new Set(toList(opts.string));
  const aliases = new Map(); // name -> names that are set along with it (one-way)
  const known = new Set([...strs, ...bools]);

  if (isObject(opts.alias)) {
    for (const key of Object.keys(opts.alias)) {
      const targets = toList(opts.alias[key]).filter((t) => t !== key);
      aliases.set(key, unique([...(aliases.get(key) ?? []), ...targets]));
      known.add(key);
      targets.forEach((t) => known.add(t));
    }
  }

  // Names linked to `name` in either direction. Used for types, defaults and
  // the false values of unset booleans, never for setting values.
  const related = (name) => {
    const found = new Set(aliases.get(name) ?? []);
    for (const [key, targets] of aliases) {
      if (targets.includes(name)) found.add(key);
    }
    found.delete(name);
    return [...found];
  };
  const isBool = (name) => bools.has(name) || related(name).some((n) => bools.has(n));
  const isStr = (name) => strs.has(name) || related(name).some((n) => strs.has(n));

  // ---- result storage --------------------------------------------------------
  const out = { _: [] };
  if (dashdash) out['--'] = [];

  const store = (obj, key, value, replace) => {
    if (!hasOwn(obj, key)) obj[key] = value;
    else if (isObject(obj[key])) {
      throw new Error(`Option "${key}" has both a plain value and a nested value`);
    } else if (replace || typeof obj[key] === 'boolean') obj[key] = value;
    else if (Array.isArray(obj[key])) obj[key].push(value);
    else obj[key] = [obj[key], value];
  };

  const assign = (name, value, replace) => {
    const path = name.split('.');
    if (RESERVED.has(path[0]) || path.some((p) => BLOCKED.has(p))) return;
    let obj = out;
    for (const part of path.slice(0, -1)) {
      if (!hasOwn(obj, part)) obj[part] = {};
      else if (!isObject(obj[part])) {
        throw new Error(`Option "${name}" conflicts with a plain value at "${part}"`);
      }
      obj = obj[part];
    }
    store(obj, path[path.length - 1], value, replace || isBool(name));
  };

  // Sets an option and the names listed as its aliases.
  const set = (name, value, replace = false) => {
    for (const target of unique([name, ...(aliases.get(name) ?? [])])) {
      assign(target, value, replace);
    }
  };

  // True when the option is undeclared and `unknown` rejects it.
  const rejected = (arg, name, plainDouble) => {
    if (known.has(name) || (allBools && plainDouble)) return false;
    return unknownFn !== null && unknownFn(arg) === false;
  };

  // Works out the value of an option written without an attached value.
  // `next` is the following word. `used` says whether it was consumed.
  const readValue = (name, dbl, next) => {
    const asString = isStr(name);
    if ((dbl && allBools) || isBool(name)) {
      if (next === 'true' || next === 'false') return { value: next === 'true', used: true };
      return { value: asString ? '' : true, used: false };
    }
    if (next !== undefined && takesValue(next, dbl)) {
      return { value: coerce(next, asString), used: true };
    }
    return { value: asString ? '' : true, used: false };
  };

  // ---- main scan -------------------------------------------------------------
  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    if (arg === '--') {
      pushAll(dashdash ? out['--'] : out._, list.slice(i + 1));
      break;
    }

    // Double-dash options
    if (arg.startsWith('--') && arg.length > 2 && arg.indexOf('=') !== 2) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        const value = bools.has(name) ? raw !== 'false' : coerce(raw, isStr(name));
        if (!rejected(arg, name, false)) set(name, value);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        const name = arg.slice(5);
        if (!rejected(arg, name, true)) set(name, false, allBools);
      } else {
        const name = arg.slice(2);
        const read = readValue(name, true, list[i + 1]);
        if (read.used) i++;
        if (!rejected(arg, name, true)) set(name, read.value, allBools);
      }
      continue;
    }

    // Single-dash groups
    if (arg.startsWith('-') && arg.length > 1 && !arg.startsWith('--')) {
      const group = arg.slice(1);
      const ops = [];
      for (let j = 0; j < group.length; j++) {
        const ch = group[j];
        const rest = group.slice(j + 1);
        if (rest === '') {
          ops.push({ name: ch, next: true }); // the last letter may take the next word
          break;
        }
        const trailingPunct = rest.length === 1 && isPunct(rest) && rest !== '-' && rest !== '=';
        if (!trailingPunct && (isPunct(rest[0]) || (!DIGIT.test(ch) && ENDS_IN_DIGIT.test(rest)))) {
          const raw = rest[0] === '=' ? rest.slice(1) : rest;
          ops.push({ name: ch, value: coerce(raw, isStr(ch)) });
          break;
        }
        ops.push({ name: ch, value: isStr(ch) ? '' : true });
      }

      for (const op of ops) {
        let value = op.value;
        if (op.next) {
          const read = readValue(op.name, false, list[i + 1]);
          value = read.value;
          if (read.used) i++;
        }
        if (!rejected(arg, op.name, false)) set(op.name, value);
      }
      continue;
    }

    // Loose word
    const keep = !(unknownFn !== null && unknownFn(arg) === false);
    if (keep) out._.push(coerce(arg, strs.has('_')));

    if (stopEarly) {
      // Everything after the first loose word is taken as text. Only the first `--` is special.
      const dd = list.indexOf('--', i + 1);
      pushAll(out._, list.slice(i + 1, dd === -1 ? list.length : dd));
      if (dd !== -1) pushAll(dashdash ? out['--'] : out._, list.slice(dd + 1));
      break;
    }
  }

  // ---- defaults and unset booleans -------------------------------------------
  const applyDefault = (name, value) => {
    const path = name.split('.');
    if (RESERVED.has(path[0]) || path.some((p) => BLOCKED.has(p))) return;
    let obj = out;
    for (const part of path.slice(0, -1)) {
      if (!hasOwn(obj, part)) obj[part] = {};
      else if (!isObject(obj[part])) return;
      obj = obj[part];
    }
    const last = path[path.length - 1];
    if (!hasOwn(obj, last)) obj[last] = value;
  };

  if (isObject(opts.default)) {
    for (const key of Object.keys(opts.default)) {
      // A default given only under an alias of a boolean option is ignored
      if (!bools.has(key) && isBool(key)) continue;
      for (const name of unique([key, ...related(key)])) {
        applyDefault(name, opts.default[key]);
      }
    }
  }

  for (const name of bools) {
    for (const n of unique([name, ...related(name)])) applyDefault(n, false);
  }

  return out;
}
```

# Build 3

```
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;
const HEX = /^0x[0-9a-f]+$/i;
const LETTER = /^\p{L}$/u;
const STARTS_WITH_PUNCTUATION = /^[^\p{L}\p{M}\p{N}_]/u;
const ENDS_IN_NUMBER = /\d\.?$/;
// Three or more dashes deliberately do not match: such words can be values.
const LOOKS_LIKE_OPTION = /^--?[^-]/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const looksNumeric = (text) => NUMBER.test(text) || HEX.test(text);

const toNames = (value) => [].concat(value ?? []).filter(Boolean).map(String);

const isUnsafe = (key) => key === '__proto__' || key === 'constructor';

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Maps each name to the other names set along with it. Aliases do not chain. */
function buildAliases(spec) {
  const entries = Object.entries(spec ?? {}).map(([name, others]) => [
    name,
    [...new Set(toNames(others))].filter((other) => other !== name),
  ]);
  const aliases = new Map(entries);
  const explicit = new Set(aliases.keys());

  for (const [name, others] of entries) {
    for (const other of others) {
      // A name with its own entry keeps exactly what that entry says.
      if (explicit.has(other)) continue;
      const group = new Set(aliases.get(other));
      for (const peer of [name, ...others]) {
        if (peer !== other) group.add(peer);
      }
      aliases.set(other, [...group]);
    }
  }
  return aliases;
}

/**
 * Parse command-line words into an object.
 *
 * @param {string[]} args
 * @param {object} [opts] string, boolean, alias, default, stopEarly, '--', unknown
 * @returns {object} option values, with loose words in `_`
 */
export default function parse(args, opts) {
  const options = opts ?? {};
  const allBooleans = options.boolean === true;
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;

  const aliases = buildAliases(options.alias);
  const aliasesOf = (name) => aliases.get(name) ?? [];

  // `_` always holds the loose words, so it cannot be an on/off option.
  const booleans = new Set(
    allBooleans ? [] : toNames(options.boolean).filter((name) => name !== '_'),
  );
  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((other) => booleans.has(other));
  const isDeclared = (name) =>
    strings.has(name) || booleans.has(name) || aliases.has(name);
  const emptyValue = (name) => (strings.has(name) ? '' : true);

  const result = { _: [] };
  // Containers made here. Anything else came from `default` and belongs to the
  // caller, so it is copied before being changed.
  const owned = new WeakSet([result, result._]);
  const own = (container) => {
    owned.add(container);
    return container;
  };

  /** True if the name has a value, or if a value on its path blocks it. */
  function isTaken(name) {
    let node = result;
    for (const key of name.split('.')) {
      if (!isPlainObject(node)) return true;
      if (!hasOwn(node, key)) return false;
      node = node[key];
    }
    return true;
  }

  function assign(name, value) {
    const path = name.split('.');
    if (path.some(isUnsafe)) return;
    const last = path.pop();

    let node = result;
    for (const key of path) {
      const child = hasOwn(node, key) ? node[key] : undefined;
      if (child === undefined) {
        node[key] = own({});
      } else if (!isPlainObject(child)) {
        throw new TypeError(
          `Cannot set option "${name}": "${key}" already has a plain value`,
        );
      } else if (!owned.has(child)) {
        node[key] = own({ ...child });
      }
      node = node[key];
    }

    const current = hasOwn(node, last) ? node[last] : undefined;
    const replace =
      current === undefined ||
      typeof current === 'boolean' ||
      (name !== '_' && isBoolean(name));

    if (replace) {
      node[last] = value;
    } else if (!Array.isArray(current)) {
      node[last] = own([current, value]);
    } else if (owned.has(current)) {
      current.push(value);
    } else {
      node[last] = own([...current, value]);
    }
  }

  /** Give a value to a name and its aliases wherever none is set yet. */
  function fill(name, value) {
    for (const target of [name, ...aliasesOf(name)]) {
      if (!isTaken(target)) assign(target, value);
    }
  }

  /** Record a typed option, unless `unknown` rejects it. */
  function setOption(name, raw, arg, known = isDeclared(name)) {
    if (!known && unknown && unknown(arg) === false) return;
    const convert =
      typeof raw === 'string' && !strings.has(name) && looksNumeric(raw);
    const value = convert ? Number(raw) : raw;
    assign(name, value);
    for (const other of aliasesOf(name)) assign(other, value);
  }

  // On/off options start from their default, or false. Real defaults go first
  // so that a listed alias without one cannot hide them.
  for (const name of booleans) {
    if (hasOwn(defaults, name) && defaults[name] !== undefined) {
      fill(name, defaults[name]);
    }
  }
  for (const name of booleans) fill(name, false);

  const separator = args.indexOf('--');
  const words = separator === -1 ? args : args.slice(0, separator);
  const rest = separator === -1 ? [] : args.slice(separator + 1);

  /** Handle `--name`, `--name value`, `--name=value` and `--no-name`.
   *  Returns how many following words were used. */
  function readLong(arg, next) {
    const withValue = /^--([^=]+)=(.*)$/s.exec(arg);
    if (withValue) {
      const [, name, text] = withValue;
      setOption(name, booleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    const known = allBooleans && !arg.includes('=') ? true : undefined;

    const negated = /^--no-(.+)$/s.exec(arg);
    if (negated) {
      setOption(negated[1], false, arg, known);
      return 0;
    }

    const name = arg.slice(2);
    const takesWord =
      next !== undefined &&
      !LOOKS_LIKE_OPTION.test(next) &&
      !allBooleans &&
      !isBoolean(name);

    if (takesWord) {
      setOption(name, next, arg, known);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', arg, known);
      return 1;
    }
    setOption(name, emptyValue(name), arg, known);
    return 0;
  }

  /** Handle a single-dash group. Returns how many following words were used. */
  function readShort(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let i = 0; i < lastIndex; i++) {
      const name = chars[i];
      const attached = chars.slice(i + 1).join('');

      if (attached.startsWith('=')) {
        setOption(name, attached.slice(1), arg);
        return 0;
      }

      // A lone punctuation character at the end is its own option, except `-`.
      const punctuated =
        attached === '-' ||
        (i + 1 < lastIndex && STARTS_WITH_PUNCTUATION.test(attached));
      const numbered = LETTER.test(name) && ENDS_IN_NUMBER.test(attached);
      if (punctuated || numbered) {
        setOption(name, attached, arg);
        return 0;
      }

      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // An empty next word is left alone here, unlike after a double dash.
    if (next && !LOOKS_LIKE_OPTION.test(next) && !isBoolean(name)) {
      setOption(name, next, arg);
      return 1;
    }
    if (next === 'true' || next === 'false') {
      setOption(name, next === 'true', arg);
      return 1;
    }
    setOption(name, emptyValue(name), arg);
    return 0;
  }

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    if (word.startsWith('--')) {
      i += readLong(word, words[i + 1]);
    } else if (word.startsWith('-') && word.length > 1) {
      i += readShort(word, words[i + 1]);
    } else {
      if (!unknown || unknown(word) !== false) {
        const convert = !strings.has('_') && looksNumeric(word);
        result._.push(convert ? Number(word) : word);
      }
      if (options.stopEarly) {
        for (const later of words.slice(i + 1)) result._.push(later);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (!isTaken(name)) fill(name, defaults[name]);
  }

  if (options['--']) {
    result['--'] = rest;
  } else {
    for (const word of rest) result._.push(word);
  }

  return result;
}
```

# Build 4

```
export default function parse(args = [], opts = {}) {
  opts = opts ?? {};
  const argv = Array.from(args ?? [], (a) => String(a));

  const toList = (x) => {
    if (x === undefined || x === null || typeof x === 'boolean') return [];
    return [].concat(x).map((v) => String(v));
  };

  const booleanAll = opts.boolean === true;
  const boolDirect = new Set(booleanAll ? [] : toList(opts.boolean));
  const strSet = new Set(toList(opts.string));
  const stopEarly = opts.stopEarly === true;
  const dashOn = opts['--'] === true;
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;

  // Aliases are one-way: setting `key` also sets each name listed under it.
  const aliasMap = new Map();
  for (const [key, targets] of Object.entries(opts.alias ?? {})) {
    for (const t of toList(targets)) {
      if (t === key) continue;
      if (!aliasMap.has(key)) aliasMap.set(key, []);
      const list = aliasMap.get(key);
      if (!list.includes(t)) list.push(t);
    }
  }
  const aliasesOf = (name) => aliasMap.get(name) ?? [];
  const neighborsOf = (name) => {
    const set = new Set(aliasesOf(name));
    for (const [k, vs] of aliasMap) if (vs.includes(name)) set.add(k);
    return [...set];
  };

  // Names that count as string / boolean, including their direct alias neighbours.
  const strNames = new Set(strSet);
  for (const s of strSet) for (const n of neighborsOf(s)) strNames.add(n);
  const boolNames = new Set(boolDirect);
  for (const b of boolDirect) for (const n of neighborsOf(b)) boolNames.add(n);

  // Only names listed in string, boolean or alias make an option known.
  const known = new Set([...strSet, ...boolDirect, ...aliasMap.keys()]);
  for (const vs of aliasMap.values()) for (const v of vs) known.add(v);

  const isStr = (n) => strNames.has(n);
  const isBool = (n) => boolNames.has(n);

  const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isSafe = (name) =>
    name !== '' &&
    name !== '_' &&
    name.split('.').every((seg) => seg !== '' && seg !== '__proto__' && seg !== 'constructor');

  const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/;
  const HEX = /^0[xX][0-9a-fA-F]+$/;
  const coerce = (s, text) => {
    if (text) return s;
    if (HEX.test(s)) return parseInt(s.slice(2), 16);
    if (NUMBER.test(s)) return Number(s);
    return s;
  };

  const isPunct = (ch) => !/[A-Za-z0-9_]/.test(ch);
  const isDigit = (ch) => /\d/.test(ch);

  // Can `w` be taken as the value of the preceding option?
  const takable = (w, single) => {
    if (w === undefined || w === '--') return false;
    if (w.startsWith('---')) return true;
    if (w.length > 1 && w[0] === '-') return false;
    if (w === '') return !single;
    return true;
  };

  const rejected = (text) => unknown !== null && unknown(text) === false;

  const out = { _: [] };
  if (dashOn) out['--'] = [];

  // Set a value at a (possibly dotted) path, applying the repeat rules.
  function setValue(name, value) {
    const parts = name.split('.');
    let o = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const p = parts[k];
      if (!hasOwn(o, p)) o[p] = {};
      else if (!isObj(o[p])) throw new TypeError(`Conflicting values for "${name}"`);
      o = o[p];
    }
    const last = parts[parts.length - 1];
    if (!hasOwn(o, last)) {
      o[last] = value;
      return;
    }
    const cur = o[last];
    if (isObj(cur)) throw new TypeError(`Conflicting values for "${name}"`);
    if (isBool(name) || typeof cur === 'boolean') o[last] = value;
    else if (Array.isArray(cur)) cur.push(value);
    else o[last] = [cur, value];
  }

  // Assign to a name and the names it lists as aliases.
  function assign(name, value) {
    if (!isSafe(name)) return;
    setValue(name, value);
    for (const a of aliasesOf(name)) if (isSafe(a)) setValue(a, value);
  }

  // Set a default only where nothing has been typed.
  function putDefault(name, value) {
    const parts = name.split('.');
    let o = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const p = parts[k];
      if (!hasOwn(o, p)) o[p] = {};
      else if (!isObj(o[p])) return;
      o = o[p];
    }
    const last = parts[parts.length - 1];
    if (!hasOwn(o, last)) o[last] = Array.isArray(value) ? [...value] : value;
  }

  // A letter with no attached value and no value taken from the next word.
  const plainLetter = (c, cmd) => {
    if (!known.has(c) && rejected(cmd)) return;
    assign(c, isStr(c) ? '' : true);
  };

  // A letter whose value is attached within the same word.
  const attachedLetter = (c, value, cmd) => {
    if (!known.has(c) && rejected(cmd)) return;
    assign(c, coerce(value, isStr(c)));
  };

  // The last letter of a single-dash group, which may take the next word.
  const finalLetter = (c, cmd, i) => {
    const nxt = argv[i + 1];
    let val;
    if (isStr(c)) {
      if (takable(nxt, true)) val = argv[++i];
      else val = '';
    } else if (isBool(c)) {
      if (nxt === 'true' || nxt === 'false') {
        val = nxt === 'true';
        i++;
      } else val = true;
    } else if (takable(nxt, true)) {
      val = coerce(argv[++i], false);
    } else {
      val = true;
    }
    if (!known.has(c) && rejected(cmd)) return i;
    assign(c, val);
    return i;
  };

  // Read a single-dash group such as -abc, -n5, -p/tmp, -k=v. Returns the new index.
  const readGroup = (cmd, i) => {
    const group = cmd.slice(1);
    let j = 0;
    while (j < group.length) {
      const c = group[j];
      const rest = group.slice(j + 1);
      if (rest === '') return finalLetter(c, cmd, i);
      if (rest.length === 1 && isPunct(rest)) {
        if (rest === '-') {
          attachedLetter(c, '-', cmd);
          return i;
        }
        if (rest === '=') {
          attachedLetter(c, '', cmd);
          return i;
        }
        // A trailing punctuation character is an option of its own.
        plainLetter(c, cmd);
        return finalLetter(rest, cmd, i);
      }
      if (isPunct(rest[0]) || (!isDigit(c) && /\d$/.test(rest))) {
        attachedLetter(c, rest[0] === '=' ? rest.slice(1) : rest, cmd);
        return i;
      }
      plainLetter(c, cmd);
      j++;
    }
    return i;
  };

  let stopped = false;
  let dashed = false;
  const pushRaw = (w) => (dashOn ? out['--'].push(w) : out._.push(w));

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];

    if (dashed) {
      pushRaw(arg);
      continue;
    }
    if (arg === '--') {
      dashed = true;
      continue;
    }
    if (stopped) {
      out._.push(arg);
      continue;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');

      if (eq !== -1) {
        // --name=value
        const name = body.slice(0, eq);
        const val = body.slice(eq + 1);
        if (!isSafe(name)) continue;
        if (!known.has(name) && rejected(arg)) continue;
        if (boolDirect.has(name) && !isStr(name)) assign(name, val !== 'false');
        else assign(name, coerce(val, isStr(name)));
      } else if (body.length > 3 && body.startsWith('no-')) {
        // --no-name: always false, never takes the next word
        const name = body.slice(3);
        if (!isSafe(name)) continue;
        if (!booleanAll && !known.has(name) && rejected(arg)) continue;
        assign(name, false);
      } else {
        // --name [value]
        const name = body;
        const nxt = argv[i + 1];
        let val;
        if (isStr(name)) {
          if (booleanAll) {
            if (nxt === 'true' || nxt === 'false') {
              val = nxt === 'true';
              i++;
            } else val = '';
          } else if (takable(nxt, false)) {
            val = argv[++i];
          } else val = '';
        } else if (booleanAll || isBool(name)) {
          if (nxt === 'true' || nxt === 'false') {
            val = nxt === 'true';
            i++;
          } else val = true;
        } else if (takable(nxt, false)) {
          val = coerce(argv[++i], false);
        } else {
          val = true;
        }
        if (!isSafe(name)) continue;
        if (!booleanAll && !known.has(name) && rejected(arg)) continue;
        assign(name, val);
      }
    } else if (arg.length > 1 && arg[0] === '-') {
      i = readGroup(arg, i);
    } else {
      // Loose word
      if (!rejected(arg)) out._.push(coerce(arg, strSet.has('_')));
      if (stopEarly) stopped = true;
    }
  }

  // Defaults: applied only where nothing was typed.
  const defaults = opts.default ?? {};
  for (const key of Object.keys(defaults)) {
    if (!isSafe(key)) continue;
    // A boolean's default counts only under the name listed in `boolean`.
    if (isBool(key) && !boolDirect.has(key)) continue;
    for (const n of [key, ...aliasesOf(key)]) {
      if (isSafe(n)) putDefault(n, defaults[key]);
    }
  }
  // Untyped booleans are false, including their aliases.
  for (const b of boolDirect) {
    for (const n of [b, ...neighborsOf(b)]) {
      if (isSafe(n)) putDefault(n, false);
    }
  }

  return out;
}
```
