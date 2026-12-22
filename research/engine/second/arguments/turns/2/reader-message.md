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
- `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by a character that is not a dash, so `-5` is not taken but a lone `-` and any word starting with three dashes are.
- An option with no value is true, or an empty string if it is a `string` option.
- A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean.
- `boolean: true` makes every `--name` without `=` behave as a boolean, but does not affect single-dash options and sets nothing to false in advance.
- `-abc` sets `a`, `b` and `c` as separate options, where only the last can take the next word, by the same rules as `--name` except that an empty word is never taken.
- Reading a single-dash group from left to right, a letter takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`).
- Any character in a group also takes the rest as its value when the rest is just `-`, or is longer than one character and starts with something other than a letter, digit or underscore (`-a/b`).
- A lone `-` is an ordinary word.
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
- Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
- An option given more than once collects its values in an array in order, but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
- Dots in an option name make nested objects, so `--a.b 5` gives `{a: {b: 5}}`, and this also applies to names in `alias` and `default`.
- An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
- All names joined by an alias are equal, and setting any of them sets them all in the result.
- Each option listed in `boolean`, along with its aliases, is false when not given, unless `default` has a value under the listed name; a default under only its alias is ignored.
- Other defaults are filled in unchanged for options that were not given, and for their aliases, while options with no default are absent.
- Words after the first `--` are never parsed or turned into numbers and go at the end of `_`, or with the `--` setting into an array under the key `--` instead, which is empty if there are none.
- The `--` itself is dropped and is never taken as an option's value.
- With `stopEarly`, parsing stops at the first ordinary word and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
- `unknown` is called for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, always with the whole argument as typed, such as `--name=value` or `-n=5`, so a single-dash group such as `-ab` is passed whole as `-ab` once for each such letter it sets.
- An option named only in `default` counts as unknown, but with `boolean: true` no `--name` without `=` does.
- If `unknown` returns false, that word or option is left out along with any value it took, and otherwise it is kept as usual.
- An argument that starts with `--=` and has another `=` later in it throws an error.
- An option named `_` (`--_` or `-_`) adds its value to the `_` array along with the ordinary words.
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error.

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

Done: parse(["42","--colour","red","--db.port=3306","--watch","false"], {"boolean":"verbose","stopEarly":true,"--":true})

The real program showed: result {"--":[],"_":[42,"--colour","red","--db.port=3306","--watch","false"],"verbose":false}

Different answer, from 1 build: saw: result {"--":[],"_":["42","--colour","red","--db.port=3306","--watch","false"],"verbose":false}

## Example 2 (ordinary user)

Done: parse(["--help","42"], {"boolean":"help","default":{"verbose":true,"watch":false,"count":1,"db.host":"localhost"},"stopEarly":true})

The real program showed: result {"_":[42],"count":1,"db":{"host":"localhost"},"help":true,"verbose":true,"watch":false}

Different answer, from 1 build: saw: result {"_":["42"],"count":1,"db":{"host":"localhost"},"help":true,"verbose":true,"watch":false}

## Example 3 (ordinary user)

Done: parse(["--help","3.0","--colour","red","--db.host","db.example.com","-vp","3000"], {"boolean":["verbose","help","force","watch"],"stopEarly":true,"--":true})

The real program showed: result {"--":[],"_":[3,"--colour","red","--db.host","db.example.com","-vp","3000"],"force":false,"help":true,"verbose":false,"watch":false}

Different answer, from 1 build: saw: result {"--":[],"_":["3.0","--colour","red","--db.host","db.example.com","-vp","3000"],"force":false,"help":true,"verbose":false,"watch":false}

## Example 4 (ordinary user)

Done: parse(["42"], {"boolean":["verbose","help","force","watch"],"string":"name","alias":{"force":"f","watch":"w","name":["n","title"],"output":"o","port":"p","count":["c","number"]},"stopEarly":true})

The real program showed: result {"_":[42],"f":false,"force":false,"help":false,"verbose":false,"w":false,"watch":false}

Different answer, from 1 build: saw: result {"_":["42"],"f":false,"force":false,"help":false,"verbose":false,"w":false,"watch":false}

## Example 5 (ordinary user)

Done: parse(["README.md","--","file.txt"], {"alias":{"help":"h","force":"f","watch":"w","output":["o","out"],"tag":"t","port":"p"},"stopEarly":true,"--":true} plus unknown: a function that returns false for everything)

The real program showed: result {"--":["file.txt"],"_":[]}; unknown was given ["README.md"]

Different answer, from 1 build: saw: result {"--":["file.txt"],"_":["README.md"]}; unknown was given []

## Example 6 (ordinary user)

Done: parse(["--db.port=5432","3.0","--db.host","db.example.com"], {"boolean":["verbose","help","watch"],"alias":{"verbose":["v","debug"],"f":"force","w":"watch","name":["n","title"],"count":["c","number"]},"stopEarly":true})

The real program showed: result {"_":[3,"--db.host","db.example.com"],"db":{"port":5432},"debug":false,"help":false,"v":false,"verbose":false,"w":false,"watch":false}

Different answer, from 1 build: saw: result {"_":["3.0","--db.host","db.example.com"],"db":{"port":5432},"debug":false,"help":false,"v":false,"verbose":false,"w":false,"watch":false}

## Example 7 (ordinary user)

Done: parse(["--port","8080","test","--","-x"], {"string":["name","output","tag"],"alias":{"h":"help","watch":"w"},"stopEarly":true,"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"--":["-x"],"_":["test"]}; unknown was given ["--port","test"]

Different answer, from 1 build: saw: result {"--":["-x"],"_":["test"]}; unknown was given ["--port"]

## Example 8 (ordinary user)

Done: parse(["--db.host","db.example.com","42","test","--","--watch","file.txt","-x","5"], {"alias":{"verbose":"v","help":"h","force":"f","watch":"w","output":"o","p":"port","count":["c","number"]},"default":{"count":1,"db.host":"localhost"},"stopEarly":true})

The real program showed: result {"_":[42,"test","--watch","file.txt","-x","5"],"c":1,"count":1,"db":{"host":"db.example.com"},"number":1}

Different answer, from 1 build: saw: result {"_":["42","test","--watch","file.txt","-x","5"],"c":1,"count":1,"db":{"host":"db.example.com"},"number":1}

## Example 9 (ordinary user)

Done: parse(["--name=007","3.0","-v","--db.port=5432","--","5"], {"boolean":["verbose","help","force","watch"],"default":{"verbose":true,"output":"dist","count":1},"stopEarly":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"_":[3,"-v","--db.port=5432","5"],"count":1,"force":false,"help":false,"output":"dist","verbose":true,"watch":false}; unknown was given ["--name=007","3.0"]

Different answer, from 1 build: saw: result {"_":["3.0","-v","--db.port=5432","5"],"count":1,"force":false,"help":false,"output":"dist","verbose":true,"watch":false}; unknown was given ["--name=007"]

## Example 10 (ordinary user)

Done: parse(["test","--db.host","db.example.com","--watch","true","src/index.js"], {"boolean":["verbose","help"],"alias":{"f":"force","output":["o","out"],"t":"tag","count":["c","number"]},"default":{"output":"dist","tag":["latest"],"port":8080,"count":1},"stopEarly":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"_":["test","--db.host","db.example.com","--watch","true","src/index.js"],"c":1,"count":1,"help":false,"number":1,"o":"dist","out":"dist","output":"dist","port":8080,"t":["latest"],"tag":["latest"],"verbose":false}; unknown was given ["test"]

Different answer, from 1 build: saw: result {"_":["test","--db.host","db.example.com","--watch","true","src/index.js"],"c":1,"count":1,"help":false,"number":1,"o":"dist","out":"dist","output":"dist","port":8080,"t":["latest"],"tag":["latest"],"verbose":false}; unknown was given []

## Example 11 (ordinary user)

Done: parse(["deploy","--count","-t","latest","--","--watch","-x"], {"boolean":["verbose","help","watch"],"alias":{"v":"verbose","help":"h","name":["n","title"],"o":"output","tag":"t","port":"p","count":["c","number"]},"default":{"watch":false,"name":"world","output":"dist","tag":["latest"]},"stopEarly":true,"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed: result {"--":["--watch","-x"],"_":["deploy","--count","-t","latest"],"h":false,"help":false,"n":"world","name":"world","o":"dist","output":"dist","t":["latest"],"tag":["latest"],"title":"world","v":false,"verbose":false,"watch":false}; unknown was given ["deploy"]

Different answer, from 1 build: saw: result {"--":["--watch","-x"],"_":["deploy","--count","-t","latest"],"h":false,"help":false,"n":"world","name":"world","o":"dist","output":"dist","t":["latest"],"tag":["latest"],"title":"world","v":false,"verbose":false,"watch":false}; unknown was given []

## Example 12 (unusual user)

Done: parse(["-a","true","-a-5","--a","-aw"], {"alias":{"a":"a"}})

The real program showed: result {"_":[],"a":["true","true",-5,-5,true,true,true,true],"w":true}

Different answer, from 3 builds: saw: result {"_":[],"a":["true",-5,true,true],"w":true}

## Example 13 (unusual user)

Done: parse(["-bc"], {"boolean":"a","alias":{"c":["n","b"],"foo":"n"}})

The real program showed: result {"_":[],"a":false,"b":true,"c":true,"n":true}

Different answer, from 3 builds: saw: result {"_":[],"a":false,"b":true,"c":true,"foo":true,"n":true}

## Example 14 (unusual user)

Done: parse(["-12","-b","true","--no-a","--foo","-nc","v"])

The real program showed: result {"1":true,"2":true,"_":[],"a":false,"b":"true","c":"v","foo":true,"n":true}

Different answer, from 1 build: saw: result {"1":2,"_":[],"a":false,"b":"true","c":"v","foo":true,"n":true}

## Example 15 (unusual user)

Done: parse(["-c=x=y","--.a","--foo"], {"boolean":"a","alias":{"c":"c","bar":"a"}})

The real program showed: result {"":{"a":true},"_":[],"a":false,"bar":false,"c":["x=y","x=y"],"foo":true}

Different answer, from 3 builds: saw: result {"":{"a":true},"_":[],"a":false,"bar":false,"c":"x=y","foo":true}

## Example 16 (unusual user)

Done: parse(["-nc-2.5","007","--foo.bar"], {"default":{"no-a":null,"foo":[]}})

The real program showed: result {"_":[7],"foo":{"bar":true},"n":"c-2.5","no-a":null}

Different answer, from 1 build: saw: result {"_":[7],"foo":[],"n":"c-2.5","no-a":null}

## Example 17 (unusual user)

Done: parse(["-aa","v","--a","-0x10","-a==b","--b=5."], {"--":true})

The real program showed: result {"0":true,"--":[],"_":[],"a":["v",true,"=b"],"b":5,"x":10}

Different answer, from 1 build: saw: result {"0":"x10","--":[],"_":[],"a":["v",true,"=b"],"b":5}

## Example 18 (unusual user)

Done: parse(["-an","1e999"], {"string":["b","foo.bar"],"alias":{"c":"c.d","a":"c"}})

The real program showed: result {"_":[],"a":true,"c":true,"n":"number Infinity"}

Different answer, from 3 builds: saw: an error

## Example 19 (unusual user)

Done: parse(["0","--a=true","--"], {"alias":{"a":"a","foo":"foo.bar"},"stopEarly":true})

The real program showed: result {"_":[0,"--a=true"]}

Different answer, from 1 build: saw: result {"_":["0","--a=true"]}

## Example 20 (unusual user)

Done: parse(["-0x10"], {"alias":{"c":"foo"},"stopEarly":true,"--":true})

The real program showed: result {"0":true,"--":[],"_":[],"x":10}

Different answer, from 1 build: saw: result {"0":"x10","--":[],"_":[]}

## Example 21 (unusual user)

Done: parse(["--foo.bar"], {"alias":{"foo.bar":["long-name","foo"]},"stopEarly":true})

The real program showed: result {"_":[],"foo":[{"bar":true},true],"long-name":true}

Different answer, from 1 build: saw: result {"_":[],"foo":true,"long-name":true}

## Example 22 (unusual user)

Done: parse(["5.","-b","true"], {"alias":{"bar":["foo.bar","foo.bar"]},"stopEarly":true})

The real program showed: result {"_":[5,"-b","true"]}

Different answer, from 1 build: saw: result {"_":["5.","-b","true"]}

## Example 23 (unusual user)

Done: parse(["-12","-ba0"], {"string":["b","_"],"alias":{"c":"c"},"stopEarly":false})

The real program showed: result {"1":true,"2":true,"_":[],"b":"a0"}

Different answer, from 1 build: saw: result {"1":2,"_":[],"b":"a0"}

## Example 24 (unusual user)

Done: parse(["--b=NaN"], {"boolean":"foo.bar","alias":{"c":["foo.bar","foo"]},"--":false})

The real program showed: result {"_":[],"b":"NaN","c":false,"foo":[{"bar":false},false]}

Different answer, from 2 builds: saw: result {"_":[],"b":"NaN","c":false,"foo":false}
