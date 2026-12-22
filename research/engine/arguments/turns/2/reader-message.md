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
// parse-args.js
// Turns command-line words into an object. Zero dependencies.

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX = /^0x[0-9a-f]+$/i;

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isOpt = (w) => w.length > 1 && w[0] === '-';
const toList = (x) =>
  (x == null ? [] : Array.isArray(x) ? x : [x]).filter((s) => typeof s === 'string');

const forbidden = (name) =>
  name.split('.').some((seg) => seg === '__proto__' || seg === 'constructor');

// Names that may never be written: prototype-polluting names, the
// empty name, and the reserved output keys `_` and `--`.
const allowed = (name) =>
  name !== '' && name !== '_' && name !== '--' && !forbidden(name);

function toValue(s) {
  return HEX.test(s) || NUMBER.test(s) ? Number(s) : s;
}

export default function parse(args, opts) {
  opts = opts || {};
  const argv = (args || []).map(String);

  const stringSet = new Set(toList(opts.string));
  const boolAll = opts.boolean === true;
  const boolSet = new Set(boolAll ? [] : toList(opts.boolean));
  const unknown = typeof opts.unknown === 'function' ? opts.unknown : null;
  const stopEarly = opts.stopEarly === true;
  const ddOn = opts['--'] === true;

  // Alias graph: links are symmetric, and a group is the transitive closure.
  const adj = new Map();
  const link = (a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!adj.has(x)) adj.set(x, new Set());
      adj.get(x).add(y);
    }
  };
  for (const [key, list] of Object.entries(opts.alias || {})) {
    for (const a of toList(list)) if (a !== key) link(key, a);
  }

  const cache = new Map();
  const group = (name) => {
    if (cache.has(name)) return cache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length) {
      const cur = stack.pop();
      for (const m of adj.get(cur) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          stack.push(m);
        }
      }
    }
    const g = [...seen];
    cache.set(name, g);
    return g;
  };

  const isStr = (n) => group(n).some((m) => stringSet.has(m));
  const isBool = (n) => group(n).some((m) => boolSet.has(m));
  const known = (n) => group(n).length > 1 || stringSet.has(n) || boolSet.has(n);

  const out = { _: [] };
  if (ddOn) out['--'] = [];
  const dd = ddOn ? out['--'] : null;

  function getPath(name) {
    let obj = out;
    for (const s of name.split('.')) {
      if (!isObj(obj) || !hasOwn(obj, s)) return undefined;
      obj = obj[s];
    }
    return obj;
  }

  // Writes one value at a (possibly dotted) name, collecting repeats.
  function store(name, value, replace) {
    const segs = name.split('.');
    let obj = out;
    for (let s = 0; s < segs.length - 1; s++) {
      const k = segs[s];
      if (!hasOwn(obj, k) || !isObj(obj[k])) obj[k] = {};
      obj = obj[k];
    }
    const leaf = segs[segs.length - 1];
    const cur = hasOwn(obj, leaf) ? obj[leaf] : undefined;
    if (
      cur === undefined ||
      replace ||
      isObj(cur) ||
      cur === true ||
      cur === false ||
      cur === 'true' ||
      cur === 'false'
    ) {
      obj[leaf] = value;
    } else if (Array.isArray(cur)) {
      cur.push(value);
    } else {
      obj[leaf] = [cur, value];
    }
  }

  // Stores a value under a name and all its aliases, honouring `unknown`.
  function emit(name, value, replace, token) {
    if (!allowed(name)) return;
    if (unknown && !known(name) && unknown(token) === false) return;
    for (const n of group(name)) {
      if (allowed(n)) store(n, value, replace);
    }
  }

  // Handles an option whose name is settled and that may take the next word.
  // Returns the index of the last word consumed.
  function finish(name, i, token, dbl) {
    const hasNx = i + 1 < argv.length;
    const nx = argv[i + 1];

    if (isStr(name)) {
      if (hasNx && !isOpt(nx)) {
        emit(name, nx, false, token);
        return i + 1;
      }
      emit(name, '', false, token);
      return i;
    }

    if (isBool(name) || (dbl && boolAll)) {
      if (hasNx && (nx === 'true' || nx === 'false')) {
        emit(name, nx === 'true', true, token);
        return i + 1;
      }
      emit(name, true, true, token);
      return i;
    }

    if (hasNx && !isOpt(nx)) {
      emit(name, toValue(nx), false, token);
      return i + 1;
    }
    emit(name, true, false, token);
    return i;
  }

  function longOpt(i) {
    const t = argv[i];
    const body = t.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      const raw = body.slice(eq + 1);
      let value;
      if (isBool(name)) value = raw !== 'false';
      else if (isStr(name)) value = raw;
      else value = toValue(raw);
      emit(name, value, isBool(name), t);
      return i;
    }

    if (body.startsWith('no-') && body.length > 3) {
      emit(body.slice(3), false, true, t);
      return i;
    }

    return finish(body, i, t, true);
  }

  function shortOpt(i) {
    const t = argv[i];
    const body = t.slice(1);

    for (let k = 0; k < body.length; k++) {
      const name = body[k];
      const rest = body.slice(k + 1);

      // The last letter of a group may take the next word.
      if (rest === '') return finish(name, i, '-' + name, false);

      // A letter takes the rest of the token as its value when the rest
      // starts with punctuation or ends in a digit.
      const valueForm = /^[^A-Za-z0-9]/.test(rest) || /\d$/.test(rest);
      if (valueForm) {
        const raw = rest[0] === '=' ? rest.slice(1) : rest;
        let value;
        if (isBool(name)) value = raw !== 'false';
        else if (isStr(name)) value = raw;
        else value = toValue(raw);
        emit(name, value, isBool(name), '-' + body.slice(k));
        return i;
      }

      // Plain flag letter in the middle of a group.
      if (isStr(name)) emit(name, '', false, '-' + name);
      else emit(name, true, isBool(name), '-' + name);
    }
    return i;
  }

  const loose = (w) => {
    if (unknown && unknown(w) === false) return;
    out._.push(toValue(w));
  };

  let afterDD = false; // the first `--` has been seen
  let stopped = false; // stopEarly has tripped on a loose word

  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];

    if (afterDD) {
      if (ddOn) dd.push(t);
      else if (stopEarly) out._.push(t);
      else loose(t);
      continue;
    }

    if (stopped) {
      if (t === '--') afterDD = true;
      else out._.push(t);
      continue;
    }

    if (t === '--') {
      afterDD = true;
      continue;
    }

    if (t === '-' || !t.startsWith('-')) {
      loose(t);
      if (stopEarly) stopped = true;
      continue;
    }

    i = t.startsWith('--') ? longOpt(i) : shortOpt(i);
  }

  // Defaults fill only what the arguments left unset, across aliases too.
  for (const [key, val] of Object.entries(opts.default || {})) {
    if (!allowed(key)) continue;
    for (const n of group(key)) {
      if (!allowed(n) || getPath(n) !== undefined) continue;
      store(n, Array.isArray(val) ? [...val] : val, true);
    }
  }

  return out;
}
```

# Build 2

```
// argv.mjs: turns the words typed after a command into an options object.
//
// Choices where the rules are silent:
//  - Words after "--" stay as text (no number conversion), whether or not stopEarly is on.
//  - `unknown` gets the whole word as typed, once per undeclared option in a group.
//    It is not consulted for words that stopEarly leaves untouched.
//  - A name that passes through "__proto__" or "constructor" is dropped along with its
//    value, so the value cannot leak into `_`. Top-level "_" and "--" are reserved for
//    the output arrays.
//  - A dotted option whose path runs through a scalar replaces that scalar; later input wins.
//  - A number that overflows to Infinity stays as text.

const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX_RE = /^0x[0-9a-f]+$/i;
const PUNCTUATION_START_RE = /^[\p{P}\p{S}]/u;
const DIGIT_END_RE = /\d$/;
const RESERVED = new Set(['_', '--']);

const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

const isPlainObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asNames = (value) => {
  if (value === undefined || value === null) return [];
  return (Array.isArray(value) ? value : [value]).filter((item) => typeof item === 'string');
};

const isForbidden = (path) => {
  const segments = path.split('.');
  return (
    RESERVED.has(segments[0]) ||
    segments.some((segment) => segment === '__proto__' || segment === 'constructor')
  );
};

const looksNumeric = (text) => NUMBER_RE.test(text) || HEX_RE.test(text);

const coerce = (text) => {
  if (!looksNumeric(text)) return text;
  const n = Number(text);
  return Number.isFinite(n) ? n : text;
};

// A word that starts with a dash and has more after it is always an option.
const isOptionWord = (word) => word.length > 1 && word[0] === '-';

// Text value for a option whose value came from typed text (after "=" or a letter group).
const textValue = (kind, raw) => {
  if (kind === 'string') return raw;
  if (kind === 'boolean') return raw !== 'false';
  return coerce(raw);
};

const cloneDefault = (value) =>
  value !== null && typeof value === 'object' ? structuredClone(value) : value;

export default function parse(args, opts) {
  const words = Array.isArray(args) ? args.map(String) : [];
  const config = opts ?? {};

  const stringNames = new Set(asNames(config.string));
  const booleanNames = new Set(asNames(config.boolean));
  const booleanAll = config.boolean === true;
  const stopEarly = config.stopEarly === true;
  const wantDashDash = config['--'] === true;
  const unknown = typeof config.unknown === 'function' ? config.unknown : null;

  // Alias graph: every name in a connected chain of aliases shares one value.
  const links = new Map();
  const connect = (a, b) => {
    if (!links.has(a)) links.set(a, new Set());
    if (!links.has(b)) links.set(b, new Set());
    links.get(a).add(b);
    links.get(b).add(a);
  };
  if (isPlainObject(config.alias)) {
    for (const [name, targets] of Object.entries(config.alias)) {
      if (!links.has(name)) links.set(name, new Set());
      for (const target of asNames(targets)) connect(name, target);
    }
  }

  const groupCache = new Map();
  function groupOf(name) {
    if (groupCache.has(name)) return groupCache.get(name);
    const seen = new Set([name]);
    const stack = [name];
    while (stack.length > 0) {
      for (const next of links.get(stack.pop()) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    const group = [...seen].filter((member) => !isForbidden(member));
    groupCache.set(name, group);
    return group;
  }

  function kindOf(name) {
    const group = groupOf(name);
    if (group.some((member) => stringNames.has(member))) return 'string';
    if (group.some((member) => booleanNames.has(member))) return 'boolean';
    return 'plain';
  }

  // Declared names are known; defaults alone do not make a name known.
  function isDeclared(name) {
    return links.has(name) || stringNames.has(name) || booleanNames.has(name);
  }

  // Kind of a bare "--name" option, where boolean: true applies to plain names.
  function bareKind(name) {
    if (isForbidden(name)) return 'plain';
    const kind = kindOf(name);
    return kind === 'plain' && booleanAll ? 'boolean' : kind;
  }

  const result = {};
  const touched = new Set();

  function ensureParent(segments) {
    let node = result;
    for (let i = 0; i < segments.length - 1; i++) {
      const key = segments[i];
      if (!hasOwn(node, key) || !isPlainObject(node[key])) node[key] = {};
      node = node[key];
    }
    return node;
  }

  function setDefault(path, value) {
    const segments = path.split('.');
    ensureParent(segments)[segments[segments.length - 1]] = value;
  }

  // Stores a value from the command line. The first value replaces any default,
  // later values collect into an array, and boolean-style values replace.
  function store(name, value, isBoolean) {
    for (const path of groupOf(name)) {
      const segments = path.split('.');
      const parent = ensureParent(segments);
      const key = segments[segments.length - 1];
      const current = hasOwn(parent, key) ? parent[key] : undefined;
      const first = !touched.has(path);
      touched.add(path);

      if (
        first ||
        current === undefined ||
        isBoolean ||
        typeof current === 'boolean' ||
        isPlainObject(current)
      ) {
        parent[key] = value;
      } else if (Array.isArray(current)) {
        current.push(value);
      } else {
        parent[key] = [current, value];
      }
    }
  }

  // Keeps declared names. Undeclared names go past `unknown`; a false return drops them.
  function keep(name, word) {
    if (isDeclared(name) || !unknown) return true;
    return unknown(word) !== false;
  }

  const takesNext = (index) => {
    const word = words[index];
    return word !== undefined && !isOptionWord(word);
  };

  // The value a bare option (no "=") takes from the word at `index`.
  function bareValue(kind, index) {
    const next = words[index];
    if (kind === 'boolean') {
      if (next === 'true' || next === 'false') return { value: next === 'true', used: true };
      return { value: true, used: false };
    }
    if (kind === 'string') {
      return takesNext(index) ? { value: next, used: true } : { value: '', used: false };
    }
    return takesNext(index)
      ? { value: coerce(next), used: true }
      : { value: true, used: false };
  }

  function readLong(index) {
    const word = words[index];
    const body = word.slice(2);
    const eq = body.indexOf('=');

    if (eq !== -1) {
      const name = body.slice(0, eq);
      if (!isForbidden(name) && keep(name, word)) {
        const kind = kindOf(name);
        store(name, textValue(kind, body.slice(eq + 1)), kind === 'boolean');
      }
      return index + 1;
    }

    if (body.length > 3 && body.startsWith('no-')) {
      const name = body.slice(3);
      if (!isForbidden(name) && keep(name, word)) store(name, false, true);
      return index + 1;
    }

    const name = body;
    const kind = bareKind(name);
    const { value, used } = bareValue(kind, index + 1);
    if (!isForbidden(name) && keep(name, word)) store(name, value, kind === 'boolean');
    return used ? index + 2 : index + 1;
  }

  function readShort(index) {
    const word = words[index];
    const letters = Array.from(word.slice(1));

    for (let k = 0; k < letters.length; k++) {
      const name = letters[k];
      const rest = letters.slice(k + 1).join('');
      const kind = kindOf(name);

      // The rest of the group is this letter's value when it starts with punctuation
      // or ends in a digit. A leading "=" is dropped.
      if (rest !== '' && (PUNCTUATION_START_RE.test(rest) || DIGIT_END_RE.test(rest))) {
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        if (keep(name, word)) store(name, textValue(kind, raw), kind === 'boolean');
        return index + 1;
      }

      if (k === letters.length - 1) {
        const { value, used } = bareValue(kind, index + 1);
        if (keep(name, word)) store(name, value, kind === 'boolean');
        return used ? index + 2 : index + 1;
      }

      if (keep(name, word)) store(name, kind === 'string' ? '' : true, kind === 'boolean');
    }

    return index + 1;
  }

  // Apply defaults first, then user input overrides them.
  if (isPlainObject(config.default)) {
    for (const [name, value] of Object.entries(config.default)) {
      for (const path of groupOf(name)) setDefault(path, cloneDefault(value));
    }
  }

  const positional = [];
  const dashDash = [];

  let index = 0;
  let stoppedByLoose = false;
  while (index < words.length) {
    const word = words[index];
    if (word === '--') break;
    if (word.startsWith('--')) {
      index = readLong(index);
      continue;
    }
    if (isOptionWord(word)) {
      index = readShort(index);
      continue;
    }
    // Loose word.
    if (!unknown || unknown(word) !== false) positional.push(coerce(word));
    index += 1;
    if (stopEarly) {
      stoppedByLoose = true;
      break;
    }
  }

  // Tail: text only, never parsed as options.
  let cursor = index;
  if (stoppedByLoose) {
    while (cursor < words.length && words[cursor] !== '--') positional.push(words[cursor++]);
  }
  if (cursor < words.length) cursor += 1; // drop the first "--"
  const sink = wantDashDash ? dashDash : positional;
  while (cursor < words.length) sink.push(words[cursor++]);

  result._ = positional;
  if (wantDashDash) result['--'] = dashDash;
  return result;
}
```

# Build 3

```
// argv.js — parse command-line words into an options object.

const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const NUMBER_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const HEX_RE = /^([-+]?)0x([0-9a-f]+)$/i;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isPlainObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isForbidden = (name) => name.split('.').some((p) => FORBIDDEN.has(p));
const isOptionWord = (w) => w.length > 1 && w[0] === '-';
const isValueWord = (w) => typeof w === 'string' && !isOptionWord(w);
const toList = (x) => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.map(String) : []);

// Numeric-looking text becomes a number; anything else stays text.
function toValue(s) {
  if (NUMBER_RE.test(s)) return Number(s);
  const h = HEX_RE.exec(s);
  if (h) {
    const n = parseInt(h[2], 16);
    return h[1] === '-' ? -n : n;
  }
  return s;
}

function readPath(obj, name) {
  let node = obj;
  for (const p of name.split('.')) {
    if (!isPlainObj(node) || !hasOwn(node, p)) return undefined;
    node = node[p];
  }
  return node;
}

function writePath(obj, name, value) {
  const parts = name.split('.');
  let node = obj;
  for (let j = 0; j < parts.length - 1; j++) {
    const p = parts[j];
    if (!hasOwn(node, p) || !isPlainObj(node[p])) node[p] = {};
    node = node[p];
  }
  node[parts[parts.length - 1]] = value;
}

// True if writing `name` would not overwrite anything already present.
function isFree(obj, name) {
  const parts = name.split('.');
  let node = obj;
  for (let j = 0; j < parts.length; j++) {
    if (!hasOwn(node, parts[j])) return true;
    if (j === parts.length - 1) return false;
    node = node[parts[j]];
    if (!isPlainObj(node)) return false;
  }
  return false;
}

export default function parse(args, opts) {
  const words = Array.from(args ?? [], String);
  const o = opts ?? {};

  // Alias groups: names linked transitively share one value.
  const graph = new Map();
  const link = (a, b) => {
    if (!graph.has(a)) graph.set(a, new Set());
    graph.get(a).add(b);
  };
  if (isPlainObj(o.alias)) {
    for (const [k, v] of Object.entries(o.alias)) {
      if (isForbidden(k)) continue;
      for (const n of toList(v)) {
        if (n === k || isForbidden(n)) continue;
        link(k, n);
        link(n, k);
      }
    }
  }
  const groupOf = (name) => {
    if (!graph.has(name)) return [name];
    const seen = new Set([name]);
    const queue = [name];
    for (let q = 0; q < queue.length; q++) {
      for (const n of graph.get(queue[q])) {
        if (!seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    return [...seen].sort();
  };

  // Declarations. A string declaration wins over a boolean one.
  const strSet = new Set(toList(o.string).flatMap(groupOf));
  const boolSet = new Set(toList(o.boolean).flatMap(groupOf));
  const boolAll = o.boolean === true;
  const stopEarly = o.stopEarly === true;
  const dashDash = o['--'] === true;
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;
  const known = new Set([...strSet, ...boolSet, ...graph.keys()]);
  const isStr = (n) => strSet.has(n);
  const isBool = (n) => !strSet.has(n) && boolSet.has(n);

  const out = {};
  const loose = [];
  const dashArr = [];
  const set = new Set(); // group keys set from argv

  const store = (name, value, explicitBool) => {
    const grp = groupOf(name);
    const key = grp[0];
    let next = value;
    if (set.has(key)) {
      const cur = readPath(out, key);
      if (explicitBool || typeof cur === 'boolean' || cur === undefined) next = value;
      else if (Array.isArray(cur)) next = [...cur, value];
      else next = [cur, value];
    }
    set.add(key);
    for (const n of grp) writePath(out, n, next);
  };

  const handleLoose = (w) => {
    if (unknown && unknown(w) === false) return;
    loose.push(toValue(w));
  };

  // Everything from index s on is text. The first `--` is removed; words
  // after it go to the `--` array when enabled, otherwise to `_`.
  const finishTail = (s) => {
    const k = words.indexOf('--', s);
    for (const w of k === -1 ? words.slice(s) : words.slice(s, k)) loose.push(w);
    if (k !== -1) {
      const dest = dashDash ? dashArr : loose;
      for (const w of words.slice(k + 1)) dest.push(w);
    }
  };

  const handleLong = (i) => {
    const w = words[i];
    const body = w.slice(2);
    const eq = body.indexOf('=');
    let name = eq === -1 ? body : body.slice(0, eq);
    const inline = eq === -1 ? undefined : body.slice(eq + 1);

    let negated = false;
    if (inline === undefined && !known.has(name) && name.startsWith('no-') && name.length > 3) {
      name = name.slice(3);
      negated = true;
    }
    if (name === '') return i + 1;

    const str = isStr(name);
    const bool = !str && (boolSet.has(name) || (boolAll && inline === undefined));
    let value;
    let used = 0;

    if (negated) {
      value = false;
    } else if (inline !== undefined) {
      if (bool) value = inline !== 'false';
      else value = str ? inline : toValue(inline);
    } else if (bool) {
      const nx = words[i + 1];
      if (nx === 'true' || nx === 'false') {
        value = nx === 'true';
        used = 1;
      } else {
        value = true;
      }
    } else if (isValueWord(words[i + 1])) {
      value = str ? words[i + 1] : toValue(words[i + 1]);
      used = 1;
    } else {
      value = str ? '' : true;
    }

    const next = i + 1 + used;
    if (isForbidden(name)) return next;
    if (!known.has(name) && unknown && unknown(w) === false) return next;
    store(name, value, bool);
    return next;
  };

  const handleShort = (i) => {
    const w = words[i];
    const chars = Array.from(w.slice(1));
    const items = [];
    let used = 0;

    for (let j = 0; j < chars.length; j++) {
      const name = chars[j];
      const rest = chars.slice(j + 1).join('');
      if (rest === '') {
        // Last letter: may take the next word.
        const nx = words[i + 1];
        let value;
        if (isBool(name)) {
          if (nx === 'true' || nx === 'false') {
            value = nx === 'true';
            used = 1;
          } else {
            value = true;
          }
        } else if (isValueWord(nx)) {
          value = isStr(name) ? nx : toValue(nx);
          used = 1;
        } else {
          value = isStr(name) ? '' : true;
        }
        items.push({ name, value, bool: isBool(name) });
      } else if (/^[^\p{L}\p{N}]/u.test(rest) || /\d$/.test(rest)) {
        // Attached value takes the rest of the group.
        const raw = rest.startsWith('=') ? rest.slice(1) : rest;
        const value = isBool(name) ? raw !== 'false' : isStr(name) ? raw : toValue(raw);
        items.push({ name, value, bool: isBool(name) });
        break;
      } else {
        items.push({ name, value: isStr(name) ? '' : true, bool: isBool(name) });
      }
    }

    const next = i + 1 + used;
    if (items.some((it) => !known.has(it.name)) && unknown && unknown(w) === false) return next;
    for (const it of items) store(it.name, it.value, it.bool);
    return next;
  };

  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (w === '--') {
      finishTail(i);
      break;
    }
    if (!isOptionWord(w)) {
      handleLoose(w);
      i++;
      if (stopEarly) {
        finishTail(i);
        break;
      }
    } else if (w.startsWith('--')) {
      i = handleLong(i);
    } else {
      i = handleShort(i);
    }
  }

  // Defaults fill in only what argv did not set.
  for (const [name, val] of Object.entries(isPlainObj(o.default) ? o.default : {})) {
    if (isForbidden(name)) continue;
    const grp = groupOf(name);
    if (set.has(grp[0]) || !isFree(out, name)) continue;
    for (const n of grp) {
      if (isFree(out, n)) writePath(out, n, val);
    }
  }

  if (dashDash) out['--'] = dashArr;
  out._ = loose;
  return out;
}
```

# Build 4

```
/**
 * Command-line argument parser.
 *
 * Where the definition left room, this module chooses:
 *  - A declared `boolean` option that never appears is set to false, unless
 *    `default` says otherwise, so flags always hold a real boolean.
 *  - A declared `string` option that never appears is left out of the result.
 *  - Words after `--` are kept as text and never turned into numbers.
 *  - After a stopping word (`stopEarly`), later words are kept as text and are
 *    not shown to `unknown`.
 *  - `--no-name` sets false without consulting `unknown`.
 *  - A name with a `__proto__` or `constructor` segment is dropped, but its
 *    value is still consumed so it can never become a loose word.
 *  - Aliased names share one value, and every name in an alias group is set together.
 */

const FORBIDDEN_NAMES = new Set(['__proto__', 'constructor']);
const HEX_RE = /^([-+]?)0x([0-9a-f]+)$/i;
const DECIMAL_RE = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;
const PUNCT_START_RE = /^[\p{P}\p{S}]/u;
const ENDS_IN_DIGIT_RE = /\d$/;

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/** Turn numeric-looking text into a number. Anything else stays as text. */
function toValue(text) {
  const hex = HEX_RE.exec(text);
  if (hex) {
    const n = parseInt(hex[2], 16);
    return hex[1] === '-' ? -n : n;
  }
  return DECIMAL_RE.test(text) ? Number(text) : text;
}

/** A word that starts with a dash and has more after it is an option. */
const isOptionLike = (word) => word.length > 1 && word[0] === '-';

const isForbidden = (name) => name.split('.').some((part) => FORBIDDEN_NAMES.has(part));

const namesOf = (value) =>
  Array.isArray(value) ? value.map(String) : typeof value === 'string' ? [value] : [];

const copyDefault = (value) =>
  value !== null && typeof value === 'object' ? structuredClone(value) : value;

/**
 * Map every alias name to the full list of names it belongs with (itself included).
 */
function buildAliasGroups(alias) {
  const parent = new Map();

  const find = (name) => {
    if (!parent.has(name)) parent.set(name, name);
    let root = name;
    while (parent.get(root) !== root) root = parent.get(root);
    return root;
  };

  const join = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  if (alias && typeof alias === 'object') {
    for (const [key, targets] of Object.entries(alias)) {
      find(key);
      if (targets == null) continue;
      for (const target of [].concat(targets)) join(key, String(target));
    }
  }

  const byRoot = new Map();
  for (const name of parent.keys()) {
    const root = find(name);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(name);
  }

  const groups = new Map();
  for (const members of byRoot.values()) {
    for (const name of members) groups.set(name, members);
  }
  return groups;
}

export default function parse(args, opts) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const options = opts && typeof opts === 'object' ? opts : {};
  const stopEarly = options.stopEarly === true;
  const keepDashes = options['--'] === true;
  const unknown = typeof options.unknown === 'function' ? options.unknown : null;
  const allBooleans = options.boolean === true;

  const aliasGroups = buildAliasGroups(options.alias);
  const groupOf = (name) => aliasGroups.get(name) ?? [name];

  const stringNames = new Set();
  const booleanNames = new Set();
  for (const name of namesOf(options.string)) {
    for (const member of groupOf(name)) stringNames.add(member);
  }
  for (const name of namesOf(options.boolean)) {
    for (const member of groupOf(name)) booleanNames.add(member);
  }

  // Only names listed in string, boolean or alias are known. Names that only
  // appear in `default` still go to `unknown`.
  const known = new Set([...aliasGroups.keys(), ...stringNames, ...booleanNames]);
  const isBoolean = (name) => booleanNames.has(name);
  const isString = (name) => stringNames.has(name) && !booleanNames.has(name);

  const out = {};
  const loose = [];
  const seen = new Set();
  let stopped = false;

  /** Find the object and key for a (possibly dotted) name, creating parents. */
  function locate(path) {
    const parts = path.split('.');
    if (parts.some((part) => FORBIDDEN_NAMES.has(part))) return null;
    let obj = out;
    for (const part of parts.slice(0, -1)) {
      if (
        !hasOwn(obj, part) ||
        obj[part] === null ||
        typeof obj[part] !== 'object' ||
        Array.isArray(obj[part])
      ) {
        obj[part] = {};
      }
      obj = obj[part];
    }
    return { obj, key: parts[parts.length - 1] };
  }

  /** Store a value typed on the command line. Repeats collect into an array. */
  function put(path, value) {
    const spot = locate(path);
    if (!spot) return;
    const { obj, key } = spot;
    if (!seen.has(path)) {
      seen.add(path);
      obj[key] = value;
      return;
    }
    const current = hasOwn(obj, key) ? obj[key] : undefined;
    if (isBoolean(path) || typeof current === 'boolean' || current === undefined) {
      obj[key] = value;
    } else if (Array.isArray(current)) {
      current.push(value);
    } else {
      obj[key] = [current, value];
    }
  }

  const setOption = (name, value) => {
    for (const member of groupOf(name)) put(member, value);
  };

  /** Ask `unknown` about an undeclared option. Known options are never asked. */
  const accept = (name, typed) => !unknown || known.has(name) || unknown(typed) !== false;

  /** A loose word: `unknown` may drop it. Otherwise it goes into `_`. */
  const takeWord = (arg) => {
    if (unknown && unknown(arg) === false) return;
    loose.push(toValue(arg));
    if (stopEarly) stopped = true;
  };

  // Defaults. Declared booleans default to false unless `default` gives a value.
  const defaults = new Map();
  if (options.default && typeof options.default === 'object') {
    for (const [name, value] of Object.entries(options.default)) {
      for (const member of groupOf(name)) defaults.set(member, value);
    }
  }
  for (const name of booleanNames) {
    if (!defaults.has(name)) defaults.set(name, false);
  }
  for (const [path, value] of defaults) {
    const spot = locate(path);
    if (spot) spot.obj[spot.key] = copyDefault(value);
  }

  let tail = null; // words after `--`, kept as text

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const hasNext = i + 1 < argv.length;
    const next = hasNext ? argv[i + 1] : undefined;

    if (stopped) {
      if (arg === '--') {
        tail = argv.slice(i + 1);
        break;
      }
      loose.push(arg);
      continue;
    }

    if (arg === '--') {
      tail = argv.slice(i + 1);
      break;
    }

    // Long option: --name, --name=value, --no-name
    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);

      if (name === '') {
        takeWord(arg);
        continue;
      }

      if (eq !== -1) {
        const raw = body.slice(eq + 1);
        let value;
        if (isBoolean(name)) value = raw !== 'false';
        else if (isString(name)) value = raw;
        else value = toValue(raw);
        if (!isForbidden(name) && accept(name, arg)) setOption(name, value);
        continue;
      }

      if (!known.has(name) && name.startsWith('no-') && name.length > 3) {
        const target = name.slice(3);
        if (!isForbidden(target)) setOption(target, false);
        continue;
      }

      let value;
      if (isBoolean(name) || allBooleans) {
        if (hasNext && (next === 'true' || next === 'false')) {
          value = next === 'true';
          i++;
        } else {
          value = true;
        }
      } else if (hasNext && !isOptionLike(next)) {
        i++;
        value = isString(name) ? next : toValue(next);
      } else {
        value = isString(name) ? '' : true;
      }
      if (!isForbidden(name) && accept(name, arg)) setOption(name, value);
      continue;
    }

    // Short options: -a, -abc, -n5, -p/tmp, -k=v
    if (arg.startsWith('-') && arg.length > 1) {
      for (let k = 1; k < arg.length; k++) {
        const ch = arg[k];
        const rest = arg.slice(k + 1);

        // A letter takes the rest of the group as its value.
        if (rest && (PUNCT_START_RE.test(rest) || ENDS_IN_DIGIT_RE.test(rest))) {
          const raw = rest[0] === '=' ? rest.slice(1) : rest;
          let value;
          if (isBoolean(ch)) value = raw !== 'false';
          else if (isString(ch)) value = raw;
          else value = toValue(raw);
          if (!isForbidden(ch) && accept(ch, '-' + arg.slice(k))) setOption(ch, value);
          break;
        }

        const isLast = k === arg.length - 1;
        let value;
        if (!isLast) {
          value = isString(ch) ? '' : true;
        } else if (isBoolean(ch)) {
          if (hasNext && (next === 'true' || next === 'false')) {
            value = next === 'true';
            i++;
          } else {
            value = true;
          }
        } else if (hasNext && !isOptionLike(next)) {
          i++;
          value = isString(ch) ? next : toValue(next);
        } else {
          value = isString(ch) ? '' : true;
        }
        if (!isForbidden(ch) && accept(ch, '-' + ch)) setOption(ch, value);
      }
      continue;
    }

    takeWord(arg);
  }

  const rest = tail ?? [];
  if (keepDashes) {
    out['--'] = rest;
    out._ = loose;
  } else {
    out._ = loose.concat(rest);
  }
  return out;
}
```
