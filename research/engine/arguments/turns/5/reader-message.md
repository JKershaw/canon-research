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
- Aliases work in both directions: typing any one of an option's names sets all of them, so with `{a: ['b', 'c']}`, `--b 1` sets `a`, `b` and `c`, unless the alias has its own entry in `alias`, in which case that entry decides.
- A default given under any one name of an option that is not `boolean` fills in all of its names when the option is not typed.
- Giving a nested value first and then a plain one is not an error; they collect like any repeat, so `--a.b 1 --a 2` gives `a` the array `[{b: 1}, 2]`.
- An option typed with the name `_` adds its value to the list of loose words, so `--_ x y` gives `_` as `['x', 'y']` and `-a_b` adds true to it.
- A decimal number may start with a plus sign as well as a minus, so `+5` becomes 5.
- If two names of the same option are both listed in `boolean`, the one listed last decides the starting value of both, so a default given only for the earlier one is lost and both are false.
- Naming any one of an option's names in `string` makes all of its names `string` options.
- A number attached to a single-dash letter may end in a decimal point, so `-n5.` gives `n` the value 5.
- With `boolean: true`, repeats still follow the rule for ordinary options, so `--x=1 --x` gives `[1, true]`.
- The leading `=` is dropped only after a letter, so `-1=5` gives the option `1` the text `=5`.
- An option listed in both `string` and `boolean` leaves the next word alone like a `boolean` one, and becomes empty text when typed without a value.
- If two options list the same alias, typing that alias sets only the option listed later, along with the alias itself.
- Defaults are used exactly as given, except that a text default for a `boolean` option becomes a number if it looks like one.
- In a single-dash group only the plain letters a to z, digits and underscore are not punctuation, so an accented letter counts as punctuation and `-aéb` gives `a` the text `éb`.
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
// argv.js: turn command-line words into an options object.

const DEC_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/;
const HEX_RE = /^0[xX][0-9a-fA-F]+$/;
const BAD_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

const looksNumeric = (s) => DEC_RE.test(s) || HEX_RE.test(s);
const toNumber = (s) => (HEX_RE.test(s) ? parseInt(s.slice(2), 16) : Number(s));
const typedValue = (s) => (looksNumeric(s) ? toNumber(s) : s);
const isPunct = (ch) => !/[a-z0-9_]/.test(ch);
const isLetter = (ch) => /[A-Za-z]/.test(ch);
const isDigit = (ch) => /[0-9]/.test(ch);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const cloneValue = (v) => (v !== null && typeof v === 'object' ? structuredClone(v) : v);
const toList = (v) => {
  if (v === undefined || v === null || typeof v === 'boolean') return [];
  return (Array.isArray(v) ? v : [v]).map(String);
};
const isBadName = (name) => name.split('.').some((s) => BAD_SEGMENTS.has(s));
// A word can be a value unless it is an option (dash, then more) and not a run of 3+ dashes.
const canTakeValue = (w, single) => {
  if (w === undefined) return false;
  if (single && w === '') return false;
  return !(w.length > 1 && w[0] === '-' && !w.startsWith('---'));
};

export default function parse(args, opts) {
  const list = Array.isArray(args) ? args : [];
  const o = opts && typeof opts === 'object' ? opts : {};
  const boolAll = o.boolean === true;
  const boolNames = boolAll ? [] : toList(o.boolean);
  const stringNames = toList(o.string);
  const defaults = isPlainObject(o.default) ? o.default : {};
  const stopEarly = o.stopEarly === true;
  const wantDashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const aliasMap = new Map();
  if (isPlainObject(o.alias)) {
    for (const key of Object.keys(o.alias)) aliasMap.set(key, toList(o.alias[key]));
  }

  const stringSet = new Set(stringNames);
  const boolSet = new Set(boolNames);
  const knownSet = new Set([...stringSet, ...boolSet]);
  for (const [key, names] of aliasMap) {
    knownSet.add(key);
    for (const n of names) knownSet.add(n);
  }

  // The set of names one typed name sets. A name with its own alias entry uses that
  // entry only. Otherwise the last entry that lists it decides. Aliases never chain.
  const groupCache = new Map();
  function groupOf(name) {
    let g = groupCache.get(name);
    if (g) return g;
    g = [name];
    const add = (n) => { if (!g.includes(n)) g.push(n); };
    if (aliasMap.has(name)) {
      aliasMap.get(name).forEach(add);
    } else {
      let owner = null;
      for (const [key, names] of aliasMap) if (names.includes(name)) owner = key;
      if (owner !== null) {
        add(owner);
        aliasMap.get(owner).forEach(add);
      }
    }
    groupCache.set(name, g);
    return g;
  }

  const isStr = (n) => groupOf(n).some((m) => stringSet.has(m));
  const isBoolOpt = (n) => groupOf(n).some((m) => boolSet.has(m));
  const isKnown = (n) => knownSet.has(n);
  const nextWord = (i) => (i + 1 < list.length ? String(list[i + 1]) : undefined);

  const out = {};
  const positional = [];
  const ddList = [];
  const typed = new Set();
  let stopped = false;
  let ddSeen = false;

  const isTyped = (m) => {
    for (const t of typed) {
      if (t === m || t.startsWith(m + '.') || m.startsWith(t + '.')) return true;
    }
    return false;
  };

  const hasPath = (path) => {
    let cur = out;
    for (const seg of path.split('.')) {
      if (!isPlainObject(cur) || !hasOwn(cur, seg)) return false;
      cur = cur[seg];
    }
    return true;
  };

  // Returns the object that will hold the last segment of path.
  // strict: throw on a conflict. Otherwise return null.
  function parentOf(path, strict) {
    const parts = path.split('.');
    let obj = out;
    for (let k = 0; k < parts.length - 1; k++) {
      const seg = parts[k];
      if (!hasOwn(obj, seg)) {
        obj[seg] = {};
      } else if (!isPlainObject(obj[seg])) {
        if (strict) {
          throw new Error(
            `Cannot nest "${path}": "${parts.slice(0, k + 1).join('.')}" already has a value`
          );
        }
        return null;
      }
      obj = obj[seg];
    }
    return obj;
  }

  // Store a typed value, collecting repeats into an array.
  function collect(path, value, replace) {
    const parts = path.split('.');
    const obj = parentOf(path, true);
    const leaf = parts[parts.length - 1];
    if (!hasOwn(obj, leaf)) {
      obj[leaf] = value;
    } else {
      const cur = obj[leaf];
      if (replace || typeof cur === 'boolean') obj[leaf] = value;
      else if (Array.isArray(cur)) obj[leaf] = [...cur, value];
      else obj[leaf] = [cur, value];
    }
  }

  // Overwrite a value (used for defaults and boolean starting values).
  function assign(path, value) {
    const parts = path.split('.');
    const obj = parentOf(path, false);
    if (obj) obj[parts[parts.length - 1]] = value;
  }

  function setOpt(name, value) {
    const replace = isBoolOpt(name);
    for (const m of groupOf(name)) {
      if (isBadName(m)) continue;
      typed.add(m);
      if (m === '_') positional.push(value);
      else collect(m, value, replace);
    }
  }

  const looseValue = (w) => (isStr('_') ? w : typedValue(w));

  function longOpt(word, i) {
    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      const keep = isKnown(name) || !unknown || unknown(word) !== false;
      if (keep) {
        let value;
        if (isStr(name)) value = raw;
        else if (boolSet.has(name)) value = raw !== 'false';
        else value = typedValue(raw);
        setOpt(name, value);
      }
      return i;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      const keep = isKnown(name) || boolAll || !unknown || unknown(word) !== false;
      if (keep) setOpt(name, false);
      return i;
    }

    const name = body;
    const next = nextWord(i);
    const known = isKnown(name) || boolAll;
    const str = isStr(name);
    const bool = isBoolOpt(name) || boolAll;
    let value;
    let used = 0;

    if (bool) {
      if (next === 'true' || next === 'false') {
        value = next === 'true';
        used = 1;
      } else {
        value = str ? '' : true;
      }
    } else if (str) {
      if (canTakeValue(next, false)) {
        value = next;
        used = 1;
      } else {
        value = '';
      }
    } else if (canTakeValue(next, false)) {
      value = typedValue(next);
      used = 1;
    } else {
      value = true;
    }

    if (known || !unknown || unknown(word) !== false) setOpt(name, value);
    return i + used;
  }

  function shortOpt(word, i) {
    const rest = word.slice(1);
    const n = rest.length;
    const entries = [];
    let used = 0;

    for (let k = 0; k < n; k++) {
      const c = rest[k];
      const after = rest.slice(k + 1);
      const last = k === n - 1;
      const alnum = isLetter(c) || isDigit(c);

      // A single punctuation character at the very end is an option of its own.
      if (!last && k === n - 2 && alnum && isPunct(rest[n - 1])) {
        const ch = rest[n - 1];
        if (ch === '-') {
          entries.push({ name: c, value: '-' });
          break;
        }
        if (ch === '=') {
          entries.push({ name: c, value: '' });
          break;
        }
        entries.push({ name: c, value: isStr(c) ? '' : true });
        continue;
      }

      // A letter or digit takes the rest of the group as its value.
      if (!last && alnum) {
        const attach = isLetter(c)
          ? (isPunct(after[0]) || /\d\.?$/.test(after))
          : isPunct(after[0]);
        if (attach) {
          const v = isLetter(c) && after[0] === '=' ? after.slice(1) : after;
          entries.push({ name: c, value: isStr(c) ? v : typedValue(v) });
          break;
        }
      }

      if (!last) {
        entries.push({ name: c, value: isStr(c) ? '' : true });
        continue;
      }

      // Only the last letter can take the next word.
      const next = nextWord(i);
      const str = isStr(c);
      if (isBoolOpt(c)) {
        if (next === 'true' || next === 'false') {
          entries.push({ name: c, value: next === 'true' });
          used = 1;
        } else {
          entries.push({ name: c, value: str ? '' : true });
        }
      } else if (str) {
        if (canTakeValue(next, true)) {
          entries.push({ name: c, value: next });
          used = 1;
        } else {
          entries.push({ name: c, value: '' });
        }
      } else if (canTakeValue(next, true)) {
        entries.push({ name: c, value: typedValue(next) });
        used = 1;
      } else {
        entries.push({ name: c, value: true });
      }
    }

    for (const e of entries) {
      if (isKnown(e.name) || !unknown || unknown(word) !== false) {
        setOpt(e.name, e.value);
      }
    }
    return i + used;
  }

  // Main scan.
  for (let i = 0; i < list.length; i++) {
    const word = String(list[i]);

    if (ddSeen) {
      (wantDashDash ? ddList : positional).push(word);
      continue;
    }
    if (word === '--') {
      ddSeen = true;
      continue;
    }
    if (stopped) {
      positional.push(word);
      continue;
    }
    if (word.length > 2 && word.startsWith('--')) {
      i = longOpt(word, i);
      continue;
    }
    if (word.length > 1 && word[0] === '-') {
      i = shortOpt(word, i);
      continue;
    }

    if (!unknown || unknown(word) !== false) positional.push(looseValue(word));
    if (stopEarly) stopped = true;
  }

  // Starting values for boolean options. The last-listed name decides.
  for (const b of boolNames) {
    let start = false;
    if (hasOwn(defaults, b)) {
      const d = defaults[b];
      start = typeof d === 'string' && looksNumeric(d) ? toNumber(d) : d;
    }
    for (const m of groupOf(b)) {
      if (m === '_' || isBadName(m) || isTyped(m)) continue;
      assign(m, cloneValue(start));
    }
  }

  // Defaults for non-boolean options, filling every name in the group.
  for (const key of Object.keys(defaults)) {
    if (isBadName(key) || isBoolOpt(key)) continue;
    for (const m of groupOf(key)) {
      if (m === '_' || isBadName(m) || isTyped(m) || hasPath(m)) continue;
      assign(m, cloneValue(defaults[key]));
    }
  }

  if (wantDashDash) out['--'] = ddList;
  out._ = positional;
  return out;
}
```

# Build 2

```
// argv.js: command-line argument parser. ES module, no dependencies.

const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/; // small "e" only
const HEX = /^0[xX][0-9a-fA-F]+$/;                              // never signed
const LETTER = /^[A-Za-z]$/;
const DIGIT = /^[0-9]$/;
const NAME_CHAR = /^[A-Za-z0-9_]$/;                             // anything else is punctuation
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_WORD = /^(-|--)[^-]/;                              // "-", "---x" are values, not options
const NO_EQUALS_DOUBLE_DASH = /^--[^=]+$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumeric = (text) => DECIMAL.test(text) || HEX.test(text);
const isPunct = (ch) => !NAME_CHAR.test(ch);
const isOptionWord = (word) => OPTION_WORD.test(word);
const isUnsafe = (segment) => segment === '__proto__' || segment === 'constructor';

function toList(value) {
  return (Array.isArray(value) ? value : [value])
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map(String)
    .filter((s) => s !== '');
}

export default function parse(args, opts) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const words = Array.isArray(args) ? args.map(String) : [];
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const stopEarly = Boolean(options.stopEarly);
  const dashDashOn = Boolean(options['--']);
  const allBools = options.boolean === true;
  const defaults = options.default && typeof options.default === 'object' ? options.default : {};

  const bools = new Set(allBools ? [] : toList(options.boolean));
  const strings = new Set(toList(options.string));

  // ---- aliases ------------------------------------------------------------
  // Own entries always keep their own list. A name that only appears inside
  // other entries links to the last entry that lists it. Links never chain.
  const aliasInput = options.alias && typeof options.alias === 'object' ? options.alias : {};
  const declared = new Map();
  for (const name of Object.keys(aliasInput)) {
    declared.set(name, toList(aliasInput[name]).filter((n) => n !== name));
  }
  const aliasMap = new Map(declared);
  for (const [name, targets] of declared) {
    for (const target of targets) {
      if (!declared.has(target)) {
        aliasMap.set(target, [name, ...targets.filter((t) => t !== target)]);
      }
    }
  }
  // Naming one name as string makes its direct aliases strings too.
  for (const name of [...strings]) {
    for (const other of aliasMap.get(name) ?? []) strings.add(other);
  }

  const aliasesOf = (name) => aliasMap.get(name) ?? [];
  const aliasIsBoolean = (name) => aliasesOf(name).some((n) => bools.has(n));
  const isBoolish = (name) => bools.has(name) || aliasIsBoolean(name);
  const isKnown = (key, typed) =>
    (allBools && NO_EQUALS_DOUBLE_DASH.test(typed)) ||
    strings.has(key) || bools.has(key) || aliasMap.has(key);

  const argv = { _: [] };

  // Store a value under a possibly dotted name. Repeats collect into an array,
  // except that boolean options and boolean current values are replaced.
  function setValue(name, value, lenient = false) {
    if (name === '_') {
      argv._.push(value);
      return;
    }
    const parts = name.split('.');
    if (parts[0] === '_' || parts.some(isUnsafe)) return;

    let target = argv;
    for (let k = 0; k < parts.length - 1; k++) {
      const part = parts[k];
      if (!hasOwn(target, part) || target[part] === undefined) {
        target[part] = {};
      } else if (!isPlainObject(target[part])) {
        if (lenient) return;
        throw new TypeError(
          `Option "${name}" is nested under "${parts.slice(0, k + 1).join('.')}", ` +
          'which already holds a plain value'
        );
      }
      target = target[part];
    }

    const last = parts[parts.length - 1];
    const current = hasOwn(target, last) ? target[last] : undefined;
    if (current === undefined || typeof current === 'boolean' || bools.has(name)) {
      target[last] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      target[last] = [current, value];
    }
  }

  function hasKeyPath(name) {
    const parts = name.split('.');
    let target = argv;
    for (let k = 0; k < parts.length - 1; k++) {
      const next = hasOwn(target, parts[k]) ? target[parts[k]] : undefined;
      if (!isPlainObject(next)) return false;
      target = next;
    }
    const last = parts[parts.length - 1];
    return hasOwn(target, last) && target[last] !== undefined;
  }

  // Set an option and its aliases. `typed` is the word as typed, used for unknown().
  // Text is converted to a number unless the option is a string option.
  function setArg(key, raw, typed) {
    if (typed !== undefined && unknown && !isKnown(key, typed) && unknown(typed) === false) {
      return;
    }
    const value = typeof raw === 'string' && !strings.has(key) && isNumeric(raw)
      ? Number(raw)
      : raw;
    setValue(key, value);
    for (const other of aliasesOf(key)) setValue(other, value);
  }

  function acceptLoose(word) {
    if (unknown && unknown(word) === false) return;
    argv._.push(!strings.has('_') && isNumeric(word) ? Number(word) : word);
  }

  // Boolean options start as false (or their own default), under their aliases too.
  for (const name of bools) {
    if (name === '_') continue;
    const fallback = hasOwn(defaults, name) ? defaults[name] : undefined;
    setArg(name, fallback === undefined ? false : fallback);
  }

  // Everything after the first "--" is kept as text and never inspected.
  const separator = words.indexOf('--');
  const pre = separator === -1 ? words : words.slice(0, separator);
  const tail = separator === -1 ? [] : words.slice(separator + 1);

  for (let i = 0; i < pre.length; i++) {
    const arg = pre[i];
    const hasNext = i + 1 < pre.length;
    const next = hasNext ? pre[i + 1] : undefined;

    if (arg.startsWith('--') && arg.length > 2) {
      const eq = arg.indexOf('=', 2);
      if (eq > 2) {
        // --name=value: a boolean is true unless the value is exactly "false".
        const name = arg.slice(2, eq);
        const raw = arg.slice(eq + 1);
        setArg(name, bools.has(name) ? raw !== 'false' : raw, arg);
      } else if (arg.startsWith('--no-') && arg.length > 5) {
        // --no-name: always false, never takes the next word.
        setArg(arg.slice(5), false, arg);
      } else {
        // --name [value]
        const name = arg.slice(2);
        if (hasNext && !allBools && !isBoolish(name) && !isOptionWord(next)) {
          setArg(name, next, arg);
          i++;
        } else if (hasNext && (next === 'true' || next === 'false')) {
          setArg(name, next === 'true', arg);
          i++;
        } else {
          setArg(name, strings.has(name) ? '' : true, arg);
        }
      }
    } else if (arg.length > 1 && arg[0] === '-' && arg[1] !== '-') {
      // -abc: a group of single-letter options. Only the last one may take the next word.
      const body = arg.slice(1);
      let attached = false;
      for (let j = 0; j < body.length - 1; j++) {
        const ch = body[j];
        const rest = body.slice(j + 1);

        // A single punctuation mark at the very end is its own option,
        // except "-" (value of this letter) and "=" (empty text for this letter).
        if (rest.length === 1 && isPunct(rest)) {
          if (rest === '-' || rest === '=') {
            setArg(ch, rest === '-' ? '-' : '', arg);
            attached = true;
            break;
          }
          setArg(ch, strings.has(ch) ? '' : true, arg);
          continue;
        }

        const letter = LETTER.test(ch);
        if (letter && rest[0] === '=') {
          setArg(ch, rest.slice(1), arg);
          attached = true;
          break;
        }
        if ((letter || DIGIT.test(ch)) && isPunct(rest[0])) {
          setArg(ch, rest, arg);
          attached = true;
          break;
        }
        if (letter && ENDS_IN_NUMBER.test(rest)) {
          setArg(ch, rest, arg);
          attached = true;
          break;
        }
        setArg(ch, strings.has(ch) ? '' : true, arg);
      }

      if (!attached) {
        const key = body[body.length - 1];
        if (hasNext && next !== '' && !isOptionWord(next) && !isBoolish(key)) {
          setArg(key, next, arg);
          i++;
        } else if (hasNext && (next === 'true' || next === 'false')) {
          setArg(key, next === 'true', arg);
          i++;
        } else {
          setArg(key, strings.has(key) ? '' : true, arg);
        }
      }
    } else {
      // Loose word. With stopEarly, the rest is kept as text and reading stops.
      acceptLoose(arg);
      if (stopEarly) {
        for (let k = i + 1; k < pre.length; k++) argv._.push(pre[k]);
        break;
      }
    }
  }

  // Defaults fill in only what was not typed. They are used as given.
  for (const name of Object.keys(defaults)) {
    const value = defaults[name];
    if (value === undefined || hasKeyPath(name)) continue;
    setValue(name, value, true);
    for (const other of aliasesOf(name)) {
      if (!hasKeyPath(other)) setValue(other, value, true);
    }
  }

  if (dashDashOn) {
    argv['--'] = tail;
  } else {
    for (const word of tail) argv._.push(word);
  }

  return argv;
}
```

# Build 3

```
const LETTER = /^[A-Za-z]$/;
const PUNCTUATION = /^\W/;
const ENDS_IN_NUMBER = /\d\.?$/;
const OPTION_LIKE = /^--?[^-]/;
const HEX = /^0x[0-9a-f]+$/i;
const DECIMAL = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/;

const looksNumeric = (v) => typeof v === 'string' && (HEX.test(v) || DECIMAL.test(v));

const toNames = (v) =>
  [].concat(v).filter((n) => (typeof n === 'string' && n !== '') || typeof n === 'number').map(String);

const getOwn = (o, key) =>
  o !== null && o !== undefined && Object.hasOwn(o, key) ? o[key] : undefined;

/** Map of name -> the other names that are set along with it. */
function buildAliases(spec) {
  const aliases = new Map();
  const declared = Object.keys(spec);
  for (const key of declared) {
    aliases.set(key, [...new Set(toNames(spec[key]))].filter((n) => n !== key));
  }
  for (const key of declared) {
    const others = aliases.get(key);
    for (const name of others) {
      // An alias with an entry of its own keeps that entry.
      if (Object.hasOwn(spec, name)) continue;
      aliases.set(name, [key, ...others.filter((n) => n !== name)]);
    }
  }
  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const aliases = buildAliases(options.alias ?? {});
  const aliasesOf = (name) => aliases.get(name) ?? [];

  const booleans = new Set();
  for (const name of toNames(options.boolean)) {
    booleans.delete(name); // keep the position of the last mention
    booleans.add(name);
  }

  const strings = new Set();
  for (const name of toNames(options.string)) {
    strings.add(name);
    for (const other of aliasesOf(name)) strings.add(other);
  }

  // True for a boolean option under any of its names.
  const isBoolean = (name) =>
    booleans.has(name) || aliasesOf(name).some((n) => booleans.has(n));

  const words = [];
  const argv = { _: words };

  // Containers created here. Anything else came from the caller's defaults
  // and is copied before being changed.
  const owned = new WeakSet([argv, words]);
  const own = (container) => {
    owned.add(container);
    return container;
  };

  const addWord = (word) => {
    // Not words.push(): `--_.push x` can shadow the method.
    Array.prototype.push.call(words, word);
  };

  // Does this path go through __proto__ or a built-in constructor?
  function isUnsafe(path) {
    let o = argv;
    for (const key of path) {
      if (key === '__proto__') return true;
      if (key === 'constructor' && typeof (o ?? {}).constructor === 'function') return true;
      o = getOwn(o, key);
    }
    return false;
  }

  function descend(o, key, name) {
    const current = getOwn(o, key);
    if (current === undefined) {
      o[key] = own({});
    } else if (current === null || typeof current !== 'object') {
      throw new TypeError(`Cannot set nested option "${name}": "${key}" already has a plain value`);
    } else if (!owned.has(current)) {
      o[key] = own(
        Array.isArray(current)
          ? current.slice()
          : Object.setPrototypeOf({ ...current }, Object.getPrototypeOf(current)),
      );
    }
    return o[key];
  }

  function store(name, value, replace) {
    if (name === '_') {
      addWord(value);
      return;
    }
    const path = name.split('.');
    if (isUnsafe(path)) return;

    const last = path.pop();
    let o = argv;
    for (const key of path) o = descend(o, key, name);

    const current = getOwn(o, last);
    if (replace || current === undefined || typeof current === 'boolean') {
      o[last] = value;
    } else if (!Array.isArray(current)) {
      o[last] = own([current, value]);
    } else if (owned.has(current)) {
      Array.prototype.push.call(current, value);
    } else {
      o[last] = own([...current, value]);
    }
  }

  function isSet(name) {
    const path = name.split('.');
    const last = path.pop();
    let o = argv;
    for (const key of path) o = getOwn(o, key);
    return o !== null && o !== undefined && Object.hasOwn(o, last);
  }

  const convert = (name, value) =>
    !strings.has(name) && looksNumeric(value) ? Number(value) : value;

  const isKnown = (name, arg) =>
    strings.has(name) ||
    booleans.has(name) ||
    aliases.has(name) ||
    (allBooleans && arg.startsWith('--') && !arg.includes('='));

  function setOption(name, raw, arg) {
    if (unknown && !isKnown(name, arg) && unknown(arg) === false) return;
    const value = convert(name, raw);
    const replace = isBoolean(name);
    store(name, value, replace);
    for (const other of aliasesOf(name)) store(other, value, replace || isBoolean(other));
  }

  const emptyValue = (name) => (strings.has(name) ? '' : true);

  // Boolean options start out with their default, or false.
  for (const name of booleans) {
    const value = convert(name, getOwn(defaults, name) ?? false);
    for (const n of [name, ...aliasesOf(name)]) {
      if (n !== '_') store(n, value, true);
    }
  }

  const separator = args.indexOf('--');
  const input = separator === -1 ? args : args.slice(0, separator);
  const afterSeparator = separator === -1 ? [] : args.slice(separator + 1);

  // Sets an option that may use the next word; returns how many it used.
  function setWithNext(name, next, arg, onOff) {
    if (next !== undefined && !onOff && !OPTION_LIKE.test(next)) {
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

  function readDouble(arg, next) {
    const eq = arg.indexOf('=', 2);
    if (eq > 2) {
      const name = arg.slice(2, eq);
      const value = arg.slice(eq + 1);
      setOption(name, booleans.has(name) ? value !== 'false' : value, arg);
      return 0;
    }
    if (arg.startsWith('--no-') && arg.length > 5) {
      setOption(arg.slice(5), false, arg);
      return 0;
    }
    const name = arg.slice(2);
    return setWithNext(name, next, arg, allBooleans || isBoolean(name));
  }

  function readGroup(arg, next) {
    const chars = Array.from(arg.slice(1));
    const lastIndex = chars.length - 1;

    for (let j = 0; j < lastIndex; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      const isLetter = LETTER.test(name);

      if (isLetter && rest[0] === '=') {
        setOption(name, rest.slice(1), arg);
        return 0;
      }
      if (
        rest === '-' ||
        (isLetter && ENDS_IN_NUMBER.test(rest)) ||
        // A lone punctuation character at the very end is its own option.
        (j + 1 < lastIndex && PUNCTUATION.test(rest))
      ) {
        setOption(name, rest, arg);
        return 0;
      }
      setOption(name, emptyValue(name), arg);
    }

    const name = chars[lastIndex];
    // Unlike double-dash options, these do not take an empty word.
    return setWithNext(name, next === '' ? undefined : next, arg, isBoolean(name));
  }

  for (let i = 0; i < input.length; i++) {
    const arg = input[i];

    if (arg.startsWith('--')) {
      i += readDouble(arg, input[i + 1]);
    } else if (arg.startsWith('-') && arg.length > 1) {
      i += readGroup(arg, input[i + 1]);
    } else {
      if (!unknown || unknown(arg) !== false) addWord(convert('_', arg));
      if (options.stopEarly) {
        for (const word of input.slice(i + 1)) addWord(word);
        break;
      }
    }
  }

  for (const name of Object.keys(defaults)) {
    if (isSet(name)) continue;
    for (const n of [name, ...aliasesOf(name)]) {
      if (!isSet(n)) store(n, defaults[name], false);
    }
  }

  if (options['--']) {
    argv['--'] = afterSeparator;
  } else {
    for (const word of afterSeparator) addWord(word);
  }

  return argv;
}
```

# Build 4

```
// Hex (unsigned), or a decimal with optional sign, fraction and lower-case exponent.
const NUMBER = /^(?:0[xX][\da-fA-F]+|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)$/;
const LETTER = /^[a-zA-Z]$/;
const WORD_CHARACTER = /^\w$/; // anything else is "punctuation" in a short group

const toNumber = (text) => (NUMBER.test(text) ? Number(text) : text);
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isDashed = (word) => word.length > 1 && word.startsWith('-');
const canBeValue = (word) => word !== undefined && (!isDashed(word) || word.startsWith('---'));
const isTruthWord = (word) => word === 'true' || word === 'false';
const toList = (value) => [].concat(value ?? []).filter((name) => typeof name === 'string');

/**
 * Maps each name to the other names set along with it. A name with its own
 * entry uses that entry; otherwise the last entry that lists it wins.
 */
function buildAliases(alias = {}) {
  const entries = Object.entries(alias).map(([name, others]) => [name, toList(others)]);
  const aliases = new Map();

  for (const [name, others] of entries) {
    for (const other of others) aliases.set(other, [name, ...others]);
  }
  for (const [name, others] of entries) aliases.set(name, others);

  return aliases;
}

export default function parse(args, opts) {
  const options = opts ?? {};
  const defaults = options.default ?? {};
  const { unknown, stopEarly } = options;

  const allBooleans = options.boolean === true;
  const booleanNames = allBooleans ? [] : toList(options.boolean);
  const stringNames = toList(options.string);

  const aliases = buildAliases(options.alias);
  const namesOf = (name) => [...new Set([name, ...(aliases.get(name) ?? [])])];

  // Builds a test for "is this name, under any of its aliases, in the list?"
  const matcher = (list) => {
    const listed = new Set(list);
    const expanded = new Set(list.flatMap(namesOf));
    return (name) => expanded.has(name) || namesOf(name).some((each) => listed.has(each));
  };

  const isString = matcher(stringNames);
  const isBoolean = matcher(booleanNames);
  const declaredBooleans = new Set(booleanNames);
  const known = new Set([...stringNames, ...booleanNames, ...aliases.keys()]);

  const result = { _: [] };

  /** Finds where a dotted name lives, creating objects on the way. */
  function locate(name) {
    const path = name.split('.');
    if (path.some((part) => part === '__proto__' || part === 'constructor')) return null;

    const key = path.pop();
    let target = result;
    for (const part of path) {
      if (!Object.hasOwn(target, part)) target[part] = {};
      target = target[part];
      if (!isObject(target)) {
        throw new TypeError(`Cannot set option "${name}": "${part}" already has a plain value`);
      }
    }
    return [target, key];
  }

  /** Records a typed value under one name. */
  function add(name, value) {
    const location = locate(name);
    if (!location) return;
    const [target, key] = location;

    if (target === result && key === '_') {
      result._.push(value);
    } else if (!Object.hasOwn(target, key) || isBoolean(name) || typeof target[key] === 'boolean') {
      target[key] = value;
    } else if (Array.isArray(target[key])) {
      target[key].push(value);
    } else {
      target[key] = [target[key], value];
    }
  }

  /** Handles one typed option, unless `unknown` rejects it. */
  function option(name, value, arg, alwaysKnown = false) {
    if (unknown && !alwaysKnown && !known.has(name) && unknown(arg) === false) return;

    const converted = typeof value === 'string' && !isString(name) ? toNumber(value) : value;
    for (const each of namesOf(name)) add(each, converted);
  }

  /** The value of an option that was typed without one. */
  const emptyValue = (name) => (isString(name) ? '' : true);

  const end = args.indexOf('--');
  const words = end === -1 ? args : args.slice(0, end);
  const literal = end === -1 ? [] : args.slice(end + 1);

  /** Handles `--name`, `--name=value` and `--no-name`. Returns the words consumed. */
  function longOption(arg, next) {
    const body = arg.slice(2);
    const equals = body.indexOf('=', 1);

    if (equals !== -1) {
      const name = body.slice(0, equals);
      const text = body.slice(equals + 1);
      option(name, declaredBooleans.has(name) ? text !== 'false' : text, arg);
      return 0;
    }

    if (body.startsWith('no-') && body.length > 3) {
      option(body.slice(3), false, arg, allBooleans);
      return 0;
    }

    if (!allBooleans && !isBoolean(body) && canBeValue(next)) {
      option(body, next, arg);
      return 1;
    }

    if (isTruthWord(next)) {
      option(body, next === 'true', arg, allBooleans);
      return 1;
    }

    option(body, emptyValue(body), arg, allBooleans);
    return 0;
  }

  /** Handles `-abc`, `-n5`, `-k=v` and the like. Returns the words consumed. */
  function shortOptions(arg, next) {
    const characters = Array.from(arg.slice(1));
    const last = characters.length - 1;

    for (let i = 0; i < last; i++) {
      const name = characters[i];
      const rest = characters.slice(i + 1).join('');
      const isLetter = LETTER.test(name);

      const takesRest =
        rest === '-' ||
        (isLetter && (rest.startsWith('=') || /\d\.?$/.test(rest))) ||
        (i + 1 < last && !WORD_CHARACTER.test(characters[i + 1]));

      if (takesRest) {
        option(name, isLetter && rest.startsWith('=') ? rest.slice(1) : rest, arg);
        return 0;
      }
      option(name, emptyValue(name), arg);
    }

    const name = characters[last];
    if (!isBoolean(name) && next !== '' && canBeValue(next)) {
      option(name, next, arg);
      return 1;
    }
    if (isBoolean(name) && isTruthWord(next)) {
      option(name, next === 'true', arg);
      return 1;
    }
    option(name, emptyValue(name), arg);
    return 0;
  }

  for (let i = 0; i < words.length; i++) {
    const arg = words[i];

    if (isDashed(arg)) {
      const read = arg.startsWith('--') ? longOption : shortOptions;
      i += read(arg, words[i + 1]);
      continue;
    }

    if (!unknown || unknown(arg) !== false) {
      result._.push(isString('_') ? arg : toNumber(arg));
    }
    if (stopEarly) {
      for (const word of words.slice(i + 1)) result._.push(word);
      break;
    }
  }

  /** True if a value is already there, or a plain value blocks the path to it. */
  function isTaken(name) {
    let target = result;
    for (const part of name.split('.')) {
      if (!isObject(target)) return true;
      if (!Object.hasOwn(target, part)) return false;
      target = target[part];
    }
    return true;
  }

  /** Sets a value that was not typed, never overwriting anything. */
  function fill(name, value) {
    if (isTaken(name)) return;
    const location = locate(name);
    if (location) location[0][location[1]] = value;
  }

  // Booleans come first. A later entry in `boolean` overrides an earlier one.
  const booleanValues = new Map();
  for (const name of booleanNames) {
    let value = Object.hasOwn(defaults, name) ? defaults[name] : undefined;
    if (value === undefined) value = false;
    else if (typeof value === 'string' && !isString(name)) value = toNumber(value);

    for (const each of namesOf(name)) booleanValues.set(each, value);
  }
  for (const [name, value] of booleanValues) fill(name, value);

  for (const [name, value] of Object.entries(defaults)) {
    if (isTaken(name)) continue;
    for (const each of namesOf(name)) fill(each, value);
  }

  if (options['--']) {
    result['--'] = literal.slice();
  } else {
    for (const word of literal) result._.push(word);
  }

  return result;
}
```
