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
// parse.js
// Turns command-line words into an object.
//
// Choices made where the spec leaves room:
// - `--name=value`, `--name value`, `-n5`, `-n 5`, `-n=5`, and clustered flags
//   such as `-abc` are all accepted. Repeated options collect into arrays.
// - Values for non-string options that look numeric become numbers. Values for
//   options declared as `string` stay strings. Positional `_` words stay strings.
// - A `boolean` option never consumes the following word. Without an inline
//   `=value`, it is set to true. `--no-x` sets `x` to false unless `no-x` is itself
//   a known option.
// - `boolean: true` makes every option boolean.
// - Alias groups are transitive and symmetric. Setting any member sets all of them.
// - Defaults apply to a whole alias group unless one of its members was given.
//   Declared boolean options that were never set become false.
// - `stopEarly: true` sends everything after the first positional word to `_`.
// - `'--': true` places words after a bare `--` in `result['--']`. Otherwise they
//   go into `_`.
// - `unknown(arg)` is called for each option that is not declared. If it returns
//   `false`, the option is dropped. Any other return value keeps it.
// - Keys such as `__proto__`, `constructor`, `prototype`, and `_` are never
//   assigned from options, which prevents prototype pollution and clobbering `_`.

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype', '_']);

function toList(value) {
  if (value === undefined || value === null || typeof value === 'boolean') return [];
  return Array.isArray(value) ? value.map(String) : [String(value)];
}

// Builds a map from each name to the full array of names it is aliased with.
function buildAliasGroups(alias) {
  const edges = new Map();
  const addEdge = (a, b) => {
    if (!edges.has(a)) edges.set(a, new Set());
    edges.get(a).add(b);
  };
  for (const [name, targets] of Object.entries(alias ?? {})) {
    for (const t of toList(targets)) {
      addEdge(name, t);
      addEdge(t, name);
    }
  }

  const groups = new Map();
  for (const start of edges.keys()) {
    if (groups.has(start)) continue;
    const members = [];
    const visited = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const n = stack.pop();
      members.push(n);
      for (const m of edges.get(n)) {
        if (!visited.has(m)) {
          visited.add(m);
          stack.push(m);
        }
      }
    }
    for (const n of members) groups.set(n, members);
  }
  return groups;
}

function coerce(s) {
  if (s.trim() === '') return s;
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
}

// A following word can be a value unless it is an option (but "-" and "-5" can be values).
const looksLikeValue = (s) =>
  s !== undefined && (!s.startsWith('-') || s === '-' || /^-\d/.test(s));

export default function parse(args, opts) {
  const list = Array.from(args ?? [], String);
  const o = opts ?? {};

  const groups = buildAliasGroups(o.alias);
  const expand = (names) => toList(names).flatMap((n) => groups.get(n) ?? [n]);

  const stringKeys = new Set(expand(o.string));
  const booleanAll = o.boolean === true;
  const booleanKeys = new Set(booleanAll ? [] : expand(o.boolean));
  const defaults = o.default ?? {};
  const defaultKeys = new Set(
    Object.keys(defaults).flatMap((n) => groups.get(n) ?? [n]),
  );
  const unknown = typeof o.unknown === 'function' ? o.unknown : null;

  const isBool = (k) => booleanAll || booleanKeys.has(k);
  const isString = (k) => stringKeys.has(k);
  const isKnown = (k) =>
    booleanAll ||
    booleanKeys.has(k) ||
    stringKeys.has(k) ||
    defaultKeys.has(k) ||
    groups.has(k);

  const result = { _: [] };
  const wantDoubleDash = o['--'] === true;
  if (wantDoubleDash) result['--'] = [];

  const seen = new Set();

  // Assigns a value to every member of the alias group. Repeats accumulate into arrays.
  const set = (name, value) => {
    for (const k of groups.get(name) ?? [name]) {
      if (UNSAFE_KEYS.has(k)) continue;
      const v = typeof value === 'string' && !isString(k) ? coerce(value) : value;
      if (seen.has(k)) {
        result[k] = [].concat(result[k], v);
      } else {
        seen.add(k);
        result[k] = v;
      }
    }
  };

  // Stores an option. Returns true if the next word was consumed as its value.
  const store = (name, inline, next) => {
    if (isBool(name)) {
      if (inline === undefined) {
        set(name, true);
      } else {
        set(name, !['false', '0', 'no'].includes(inline.toLowerCase()));
      }
      return false;
    }
    if (inline !== undefined) {
      set(name, inline);
      return false;
    }
    const takesNext = isString(name) ? next !== undefined : looksLikeValue(next);
    if (takesNext) {
      set(name, next);
      return true;
    }
    set(name, isString(name) ? '' : true);
    return false;
  };

  for (let i = 0; i < list.length; i++) {
    const arg = list[i];

    // Bare "--" ends option parsing.
    if (arg === '--') {
      const rest = list.slice(i + 1);
      if (wantDoubleDash) result['--'] = result['--'].concat(rest);
      else result._ = result._.concat(rest);
      break;
    }

    // Long option: --name, --name=value, --no-name
    if (arg.startsWith('--') && arg.length > 2 && arg[2] !== '=') {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      const name = eq === -1 ? body : body.slice(0, eq);
      const inline = eq === -1 ? undefined : body.slice(eq + 1);

      if (eq === -1 && name.startsWith('no-') && name.length > 3 && !isKnown(name)) {
        set(name.slice(3), false);
        continue;
      }
      if (!isKnown(name) && unknown && unknown(arg) === false) continue;

      if (store(name, inline, list[i + 1])) i++;
      continue;
    }

    // Short option cluster: -a, -abc, -n5, -n=5, -n 5
    // A lone "-" and negative numbers such as "-5" are positional.
    if (arg.length > 1 && arg[0] === '-' && !/^-\d/.test(arg)) {
      const letters = arg.slice(1);
      let consumedNext = false;
      for (let j = 0; j < letters.length; j++) {
        const name = letters[j];
        const rest = letters.slice(j + 1);

        if (!isKnown(name) && unknown && unknown('-' + name) === false) continue;

        if (rest.startsWith('=')) {
          store(name, rest.slice(1), undefined);
          break;
        }
        if (rest.length > 0 && !isBool(name)) {
          store(name, rest, undefined);
          break;
        }
        if (rest.length > 0) {
          store(name, undefined, undefined);
          continue;
        }
        consumedNext = store(name, undefined, list[i + 1]);
      }
      if (consumedNext) i++;
      continue;
    }

    // Positional word
    result._.push(arg);
    if (o.stopEarly === true) {
      result._ = result._.concat(list.slice(i + 1));
      break;
    }
  }

  // Defaults fill in any alias group where no member was supplied.
  for (const [name, value] of Object.entries(defaults)) {
    const keys = (groups.get(name) ?? [name]).filter((k) => !UNSAFE_KEYS.has(k));
    if (keys.some((k) => Object.hasOwn(result, k))) continue;
    for (const k of keys) result[k] = value;
  }

  // Declared boolean options default to false.
  if (!booleanAll) {
    for (const k of booleanKeys) {
      if (!UNSAFE_KEYS.has(k) && !Object.hasOwn(result, k)) result[k] = false;
    }
  }

  return result;
}
```

# Build 2

```
/**
 * Parse command-line words into an object.
 *
 * Choices made where the spec leaves room:
 * - Long options: `--name value`, `--name=value`, `--no-name` (declared booleans only).
 * - Short options: `-x value`, `-xvalue`, `-x=value`. A cluster like `-abc` sets
 *   each letter. A value-taking letter ends the cluster and takes the rest of it.
 * - `-` and negative numbers (`-5`) are plain words, not options.
 * - Words that belong to no option go to `_` as strings. Only option values are
 *   type-converted.
 * - A number is produced only when it prints back exactly as written, so `8080`
 *   becomes 8080, while `007` and `1.50` stay strings.
 * - `string` options take the next word unless it looks like an option (`--x`,
 *   `-x`). With no value at all they become ''. Booleans never consume a word.
 * - Undeclared options are boolean unless written `--name=value`. A default
 *   determines the kind: a boolean default makes a boolean, a number default makes
 *   a converted value option, and any other default makes a string option.
 * - Repeated options accumulate into an array. A single occurrence is a scalar.
 * - Declared booleans default to false unless `default` says otherwise. Strings
 *   are absent unless given or defaulted.
 * - `unknown(flag)` is called with `--name` or `-x` for each undeclared option.
 *   Returning `false` drops that option.
 * - `opts['--']: true` puts words after `--` in `result['--']`. Otherwise they go
 *   to `_`. The `--` token itself is never kept.
 * - Keys are written with `defineProperty`, so names like `__proto__` cannot
 *   pollute the prototype.
 */

const LONG = /^--[^=]/;
const SHORT = /^-[A-Za-z]/;
const FALSY = /^(|0|false|no|off)$/i;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

const toList = (v) =>
  v === undefined || v === null || typeof v === 'boolean'
    ? []
    : [].concat(v).map(String);

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const put = (obj, key, value) =>
  Object.defineProperty(obj, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

const looksLikeOption = (w) => w === '--' || LONG.test(w) || SHORT.test(w);

function coerce(s) {
  if (NUMBER.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && String(n) === s) return n;
  }
  return s;
}

export default function parse(args, opts) {
  if (!Array.isArray(args)) throw new TypeError('parse: args must be an array');
  const o = opts ?? {};
  const unknown = o.unknown;
  if (unknown !== undefined && typeof unknown !== 'function') {
    throw new TypeError('parse: opts.unknown must be a function');
  }

  const defaults = o.default ?? {};
  const allBools = o.boolean === true;
  const stopEarly = Boolean(o.stopEarly);
  const keepDashDash = Boolean(o['--']);

  // Alias groups: each name maps to the Set of all names linked to it.
  const groups = new Map();
  const groupOf = (name) => {
    let g = groups.get(name);
    if (g === undefined) {
      g = new Set([name]);
      groups.set(name, g);
    }
    return g;
  };
  for (const [name, targets] of Object.entries(o.alias ?? {})) {
    for (const target of toList(targets)) {
      const a = groupOf(name);
      const b = groupOf(target);
      if (a !== b) {
        for (const n of b) {
          a.add(n);
          groups.set(n, a);
        }
      }
    }
  }
  const aliasesOf = (name) => [...(groups.get(name) ?? [name])];
  const canon = (name) => (groups.has(name) ? [...groups.get(name)][0] : name);

  const declaredString = new Set(toList(o.string));
  const declaredBool = new Set(toList(o.boolean));
  for (const name of declaredString) {
    if (aliasesOf(name).some((n) => declaredBool.has(n))) {
      throw new TypeError(`parse: "${name}" is declared as both string and boolean`);
    }
  }

  const isDeclared = (name) =>
    aliasesOf(name).some(
      (n) => declaredString.has(n) || declaredBool.has(n) || hasOwn(defaults, n),
    );

  // How a name is parsed: 'string', 'boolean', 'value' (converted), or 'unknown'.
  const kindOf = (name) => {
    const names = aliasesOf(name);
    if (names.some((n) => declaredString.has(n))) return 'string';
    if (allBools || names.some((n) => declaredBool.has(n))) return 'boolean';
    const key = names.find((n) => hasOwn(defaults, n));
    if (key !== undefined) {
      const v = defaults[key];
      if (typeof v === 'boolean') return 'boolean';
      if (typeof v === 'number') return 'value';
      return 'string';
    }
    return 'unknown';
  };

  const result = {};
  const seen = new Set();

  // First assignment replaces the default. Later ones accumulate.
  const assign = (name, value) => {
    const key = canon(name);
    const first = !seen.has(key);
    seen.add(key);
    for (const n of aliasesOf(name)) {
      if (first) {
        put(result, n, value);
      } else {
        const cur = result[n];
        put(result, n, Array.isArray(cur) ? [...cur, value] : [cur, value]);
      }
    }
  };

  for (const name of declaredBool) {
    for (const n of aliasesOf(name)) put(result, n, false);
  }
  for (const [key, value] of Object.entries(defaults)) {
    for (const n of aliasesOf(key)) put(result, n, value);
  }

  const word = (k) => (k < args.length ? String(args[k]) : undefined);

  // Each take* function returns the index of the next unconsumed word.
  const takeLong = (tok, i) => {
    const eq = tok.indexOf('=');
    const name = eq === -1 ? tok.slice(2) : tok.slice(2, eq);
    const inline = eq === -1 ? undefined : tok.slice(eq + 1);
    const base = name.startsWith('no-') ? name.slice(3) : undefined;

    if (inline === undefined && base && !isDeclared(name) && kindOf(base) === 'boolean') {
      assign(base, false);
      return i + 1;
    }
    if (!isDeclared(name) && unknown?.(`--${name}`) === false) return i + 1;

    const kind = kindOf(name);
    if (kind === 'boolean') {
      assign(name, inline === undefined ? true : !FALSY.test(inline));
      return i + 1;
    }
    if (kind === 'unknown' && inline === undefined) {
      assign(name, true);
      return i + 1;
    }

    const convert = kind === 'string' ? (s) => s : coerce;
    if (inline !== undefined) {
      assign(name, convert(inline));
      return i + 1;
    }
    const next = word(i + 1);
    if (next !== undefined && !looksLikeOption(next)) {
      assign(name, convert(next));
      return i + 2;
    }
    // A value option with no value keeps its default.
    if (kind === 'string') assign(name, '');
    return i + 1;
  };

  const takeShort = (tok, i) => {
    const body = tok.slice(1);
    for (let j = 0; j < body.length; j++) {
      const ch = body[j];
      const rest = body.slice(j + 1);
      const attached = rest.startsWith('=') ? rest.slice(1) : undefined;

      if (!isDeclared(ch) && unknown?.(`-${ch}`) === false) {
        if (attached !== undefined) break;
        continue;
      }

      const kind = kindOf(ch);
      if (kind === 'boolean') {
        if (attached !== undefined) {
          assign(ch, !FALSY.test(attached));
          break;
        }
        assign(ch, true);
        continue;
      }
      if (kind === 'unknown') {
        if (attached !== undefined) {
          assign(ch, coerce(attached));
          break;
        }
        assign(ch, true);
        continue;
      }

      // string or value: the rest of the cluster, or the next word, is the value.
      const convert = kind === 'string' ? (s) => s : coerce;
      if (attached !== undefined || rest !== '') {
        assign(ch, convert(attached ?? rest));
        return i + 1;
      }
      const next = word(i + 1);
      if (next !== undefined && !looksLikeOption(next)) {
        assign(ch, convert(next));
        return i + 2;
      }
      if (kind === 'string') assign(ch, '');
      return i + 1;
    }
    return i + 1;
  };

  const positional = [];
  let dashdash = [];
  let i = 0;
  while (i < args.length) {
    const tok = String(args[i]);

    if (tok === '--') {
      const tail = args.slice(i + 1).map(String);
      if (keepDashDash) dashdash = tail;
      else positional.push(...tail);
      break;
    }

    if (!looksLikeOption(tok)) {
      if (stopEarly) {
        positional.push(...args.slice(i).map(String));
        break;
      }
      positional.push(tok);
      i++;
    } else if (tok.startsWith('--')) {
      i = takeLong(tok, i);
    } else {
      i = takeShort(tok, i);
    }
  }

  put(result, '_', positional);
  if (keepDashDash) put(result, '--', dashdash);
  return result;
}
```

# Build 3

```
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

# Build 4

```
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
