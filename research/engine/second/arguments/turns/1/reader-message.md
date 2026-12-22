Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.

Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.

- If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
- If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
- Leave out anything only a programmer would notice.

Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4]}]}`. Leave out `replaces` when the line is new. Do not start a line with "- ". Return an empty list if nothing should change.

# The description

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

- `--name=value` gives the option everything after the first `=`, and for an option listed by that exact name in `boolean` the value is false if the text is `false` and true for any other text.
- `--no-name` sets `name` to false.
- `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by something else, so `-5` is not taken but a lone `-` is.
- An option with no value is true, or an empty string if it is a `string` option.
- A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean.
- `boolean: true` makes every `--name` without `=` behave as a boolean, but does not affect single-dash options and sets nothing to false in advance.
- `-abc` sets `a`, `b` and `c` as separate options, where only the last can take the next word, by the same rules as `--name` except that an empty word is never taken.
- Reading a single-dash group from left to right, a letter takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`).
- Any character in a group also takes the rest as its value when the rest is just `-`, or is longer than one character and starts with something other than a letter, digit or underscore (`-a/b`).
- A lone `-` is an ordinary word.
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned `0x` hex.
- Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
- An option given more than once collects its values in an array in order, but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
- Dots in an option name make nested objects, so `--a.b 5` gives `{a: {b: 5}}`, and this also applies to names in `alias` and `default`.
- An option with `__proto__` or `constructor` as a part of its dotted name is ignored.
- All names joined by an alias are equal, and setting any of them sets them all in the result.
- Each option listed in `boolean`, along with its aliases, is false when not given, unless `default` has a value under the listed name; a default under only its alias is ignored.
- Other defaults are filled in unchanged for options that were not given, and for their aliases, while options with no default are absent.
- Words after the first `--` are never parsed or turned into numbers and go at the end of `_`, or with the `--` setting into an array under the key `--` instead, which is empty if there are none.
- The `--` itself is dropped and is never taken as an option's value.
- With `stopEarly`, parsing stops at the first ordinary word, and everything after it goes into `_` as unchanged strings.
- `unknown` is called with the whole argument as typed, such as `--name=value`, for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, and once per such letter in a single-dash group.
- An option named only in `default` counts as unknown, but with `boolean: true` no `--name` without `=` does.
- If `unknown` returns false, that word or option is left out along with any value it took, and otherwise it is kept as usual.

# The real program (parse.mjs)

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

# The examples

## Example 1 (ordinary user)

Done: parse(["-c=2.5","-v"], {"string":"name"} plus unknown: a function that returns false for everything)

The real program showed: result {"_":[]}; unknown was given ["-c=2.5","-v"]

Different answer, from 1 build: saw: result {"_":[]}; unknown was given ["-c","-v"]

## Example 2 (ordinary user)

Done: parse(["README.md","README.md","-p","3000","-n","alice","--","-x"], {"boolean":["verbose","help","force","watch"],"string":["name","output","_"],"default":{"name":"world"},"stopEarly":true})

The real program showed: result {"_":["README.md","README.md","-p","3000","-n","alice","-x"],"force":false,"help":false,"name":"world","verbose":false,"watch":false}

Different answer, from 2 builds: saw: result {"_":["README.md","README.md","-p","3000","-n","alice","--","-x"],"force":false,"help":false,"name":"world","verbose":false,"watch":false}

## Example 3 (ordinary user)

Done: parse(["test","-p","8080","--no-watch","-fh"], {"--":true} plus unknown: a function that returns false for everything)

The real program showed: result {"--":[],"_":[]}; unknown was given ["test","-p","--no-watch","-fh","-fh"]

Different answer, from 1 build: saw: result {"--":[],"_":[]}; unknown was given ["test","-p","--no-watch","-f","-h"]

## Example 4 (ordinary user)

Done: parse(["README.md","--","file.txt"], {"alias":{"help":"h","force":"f","watch":"w","output":["o","out"],"tag":"t","port":"p"},"stopEarly":true,"--":true} plus unknown: a function that returns false for everything)

The real program showed: result {"--":["file.txt"],"_":[]}; unknown was given ["README.md"]

Different answer, from 2 builds: saw: result {"--":[],"_":["--","file.txt"]}; unknown was given ["README.md"]

## Example 5 (ordinary user)

Done: parse(["-vw","-f","--"], {"string":["name","output","tag"]} plus unknown: a function that returns false for everything)

The real program showed: result {"_":[]}; unknown was given ["-vw","-vw","-f"]

Different answer, from 1 build: saw: result {"_":[]}; unknown was given ["-v","-w","-f"]

## Example 6 (ordinary user)

Done: parse(["--port","8080","test","--","-x"], {"string":["name","output","tag"],"alias":{"h":"help","watch":"w"},"stopEarly":true,"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"--":["-x"],"_":["test"]}; unknown was given ["--port","test"]

Different answer, from 2 builds: saw: result {"--":[],"_":["test","--","-x"]}; unknown was given ["--port","test"]

## Example 7 (ordinary user)

Done: parse(["-ff","--","5"], {} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"_":["5"]}; unknown was given ["-ff","-ff"]

Different answer, from 1 build: saw: result {"_":["5"]}; unknown was given ["-f","-f"]

## Example 8 (ordinary user)

Done: parse(["--tag","1.10","-o","out/app.js","deploy","--","--watch","file.txt","-x","5"], {"boolean":["verbose","force"],"string":["name","_"],"alias":{"help":"h","f":"force","name":"n","output":["o","out"],"count":["c","number"]},"stopEarly":true})

The real program showed: result {"_":["deploy","--watch","file.txt","-x","5"],"f":false,"force":false,"o":"out/app.js","out":"out/app.js","output":"out/app.js","tag":1.1,"verbose":false}

Different answer, from 2 builds: saw: result {"_":["deploy","--","--watch","file.txt","-x","5"],"f":false,"force":false,"o":"out/app.js","out":"out/app.js","output":"out/app.js","tag":1.1,"verbose":false}

## Example 9 (ordinary user)

Done: parse(["-tv1.2.0"], {"string":"name"} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"_":[]}; unknown was given ["-tv1.2.0"]

Different answer, from 1 build: saw: result {"_":[]}; unknown was given ["-t"]

## Example 10 (ordinary user)

Done: parse(["--db.host","db.example.com","42","test","--","--watch","file.txt","-x","5"], {"alias":{"verbose":"v","help":"h","force":"f","watch":"w","output":"o","p":"port","count":["c","number"]},"default":{"count":1,"db.host":"localhost"},"stopEarly":true})

The real program showed: result {"_":[42,"test","--watch","file.txt","-x","5"],"c":1,"count":1,"db":{"host":"db.example.com"},"number":1}

Different answer, from 2 builds: saw: result {"_":[42,"test","--","--watch","file.txt","-x","5"],"c":1,"count":1,"db":{"host":"db.example.com"},"number":1}

## Example 11 (ordinary user)

Done: parse(["--help","true","-vt","beta"], {"string":["name"],"default":{"watch":false}} plus unknown: a function that returns false for everything)

The real program showed: result {"_":[],"watch":false}; unknown was given ["--help","-vt","-vt"]

Different answer, from 1 build: saw: result {"_":[],"watch":false}; unknown was given ["--help","-v","-t"]

## Example 12 (ordinary user)

Done: parse(["--name=007","3.0","-v","--db.port=5432","--","5"], {"boolean":["verbose","help","force","watch"],"default":{"verbose":true,"output":"dist","count":1},"stopEarly":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"_":[3,"-v","--db.port=5432","5"],"count":1,"force":false,"help":false,"output":"dist","verbose":true,"watch":false}; unknown was given ["--name=007","3.0"]

Different answer, from 2 builds: saw: result {"_":[3,"-v","--db.port=5432","--","5"],"count":1,"force":false,"help":false,"output":"dist","verbose":true,"watch":false}; unknown was given ["--name=007","3.0"]

## Example 13 (ordinary user)

Done: parse(["-c=-1"], {"boolean":["verbose","watch"],"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"--":[],"_":[],"verbose":false,"watch":false}; unknown was given ["-c=-1"]

Different answer, from 1 build: saw: result {"--":[],"_":[],"verbose":false,"watch":false}; unknown was given ["-c"]

## Example 14 (ordinary user)

Done: parse(["deploy","--count","-t","latest","--","--watch","-x"], {"boolean":["verbose","help","watch"],"alias":{"v":"verbose","help":"h","name":["n","title"],"o":"output","tag":"t","port":"p","count":["c","number"]},"default":{"watch":false,"name":"world","output":"dist","tag":["latest"]},"stopEarly":true,"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"--":["--watch","-x"],"_":["deploy","--count","-t","latest"],"h":false,"help":false,"n":"world","name":"world","o":"dist","output":"dist","t":["latest"],"tag":["latest"],"title":"world","v":false,"verbose":false,"watch":false}; unknown was given ["deploy"]

Different answer, from 2 builds: saw: result {"--":[],"_":["deploy","--count","-t","latest","--","--watch","-x"],"h":false,"help":false,"n":"world","name":"world","o":"dist","output":"dist","t":["latest"],"tag":["latest"],"title":"world","v":false,"verbose":false,"watch":false}; unknown was given ["deploy"]

## Example 15 (ordinary user)

Done: parse(["-p=3000","--help","false","--no-help"], {"default":{"watch":false,"tag":["latest"]}} plus unknown: a function that returns false for everything)

The real program showed: result {"_":[],"tag":["latest"],"watch":false}; unknown was given ["-p=3000","--help","--no-help"]

Different answer, from 1 build: saw: result {"_":[],"tag":["latest"],"watch":false}; unknown was given ["-p","--help","--no-help"]

## Example 16 (ordinary user)

Done: parse(["--verbose","-vt","v1.2.0","-n","007"], {"boolean":["help","force","watch"],"default":{}} plus unknown: a function that returns false for everything)

The real program showed: result {"_":[],"force":false,"help":false,"watch":false}; unknown was given ["--verbose","-vt","-vt","-n"]

Different answer, from 1 build: saw: result {"_":[],"force":false,"help":false,"watch":false}; unknown was given ["--verbose","-v","-t","-n"]

## Example 17 (unusual user)

Done: parse(["--__proto__"])

The real program showed: an error

Different answer, from 3 builds: saw: result {"_":[]}

## Example 18 (unusual user)

Done: parse(["--=="], {"--":true})

The real program showed: an error

Different answer, from 1 build: saw: result {"":"=","--":[],"_":[]}

Different answer, from 1 build: saw: result {"--":[],"_":[]}

Different answer, from 1 build: saw: result {"--":[],"=":"","_":[]}

## Example 19 (unusual user)

Done: parse(["-bc","-cn=0XfF"], {})

The real program showed: result {"_":[],"b":true,"c":true,"n":255}

Different answer, from 3 builds: saw: result {"_":[],"b":true,"c":true,"n":"0XfF"}

## Example 20 (unusual user)

Done: parse(["-bc","---","--b=1e-2"])

The real program showed: result {"_":[],"b":0.01,"c":"---"}

Different answer, from 2 builds: saw: result {"-":true,"_":[],"b":0.01,"c":true}

## Example 21 (unusual user)

Done: parse(["--_","false","----a"])

The real program showed: result {"--a":true,"_":["false"]}

Different answer, from 2 builds: saw: result {"--a":true,"_":[]}

## Example 22 (unusual user)

Done: parse(["-ac","-x","--.a","-_"])

The real program showed: result {"":{"a":true},"_":[true],"a":true,"c":true,"x":true}

Different answer, from 2 builds: saw: result {"":{"a":true},"_":[],"a":true,"c":true,"x":true}

## Example 23 (unusual user)

Done: parse(["--5=+5","-a","--no-a.b","--b=-x"])

The real program showed: an error

Different answer, from 3 builds: saw: result {"5":5,"_":[],"a":{"b":false},"b":"-x"}

## Example 24 (unusual user)

Done: parse(["--5","NaN","--_","true","-bb=+5"])

The real program showed: result {"5":"NaN","_":["true"],"b":"b=+5"}

Different answer, from 2 builds: saw: result {"5":"NaN","_":[],"b":"b=+5"}
