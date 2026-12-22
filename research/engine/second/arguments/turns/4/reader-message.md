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
- An option with no value is true, or an empty string if it is a `string` option, even one also listed in `boolean`.
- A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean.
- `boolean: true` makes every `--name` without `=` behave as a boolean, but does not affect single-dash options and sets nothing to false in advance.
- `-abc` sets `a`, `b` and `c` as separate options, where only the last can take the next word, by the same rules as `--name` except that an empty word is never taken.
- Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true).
- Any character in a group also takes the rest as its value when the rest is just `-`, or is longer than one character and starts with something other than a letter, digit or underscore (`-a/b`).
- A lone `-` is an ordinary word.
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
- Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the name is listed in `boolean` or its current value is true or false, the new value replaces the old one.
- Dots in an option name make nested objects, so `--a.b 5` gives `{a: {b: 5}}`, and this also applies to names in `alias` and `default`.
- An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
- Names in one `alias` entry all set each other, but entries that share a name are not joined into a bigger group: setting a name sets only the other names in the last entry that mentions it.
- Each option listed in `boolean`, along with its aliases, starts out as false before any argument is read, or as the value `default` has under the listed name, which is turned into a number if it looks like one, even as the only item in an array (`[5]` becomes 5), unless it is also a `string` option; a default under only its alias is ignored.
- Any other default is filled in unchanged only if the result has nothing under the listed name yet, so a default for `a` is not used when `--a.b` was given, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options with no default are absent.
- Words after the first `--` are never parsed or turned into numbers and go at the end of `_`, or with the `--` setting into an array under the key `--` instead, which is empty if there are none.
- The `--` itself is dropped and is never taken as an option's value.
- With `stopEarly`, the first ordinary word is still handled as usual, including being turned into a number and passed to `unknown`, and then, even if `unknown` rejects it, parsing stops and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
- `unknown` is called for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, always with the whole argument as typed, such as `--name=value` or `-n=5`, so a single-dash group such as `-ab` is passed whole as `-ab` once for each such letter it sets.
- An option named only in `default` counts as unknown, but with `boolean: true` no `--name` without `=` does.
- If `unknown` returns false, that word or option is left out along with any value it took, and otherwise it is kept as usual.
- An argument that starts with `--=` and has another `=` later in it throws an error.
- An option named `_` (`--_` or `-_`) adds its value to the `_` array along with the ordinary words.
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given.
- A name listed as its own alias receives every value twice, including its default, as if the option had been given twice (a default of 0 gives `[0, 0]`).
- Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and any ordinary word that would then be added to it throws an error unless that default is an array.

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

## Example 1 (unusual user)

Done: parse(["--foo=-2.5","--a.__proto__.polluted","false","-0x10","null"], {"alias":{"b":"a","foo.bar":"b"},"stopEarly":true,"--":true})

The real program showed: result {"0":true,"--":[],"_":["null"],"a":{},"foo":-2.5,"x":10}

Different answer, from 3 builds: saw: result {"0":true,"--":[],"_":["null"],"foo":-2.5,"x":10}

## Example 2 (unusual user)

Done: parse(["--no-foo.bar"], {"boolean":true,"alias":{"a":"a"},"default":{"a":0,"a.b":"text"}})

The real program showed: result {"_":[],"a":[0,0],"foo":{"bar":false}}

Different answer, from 2 builds: saw: an error

## Example 3 (unusual user)

Done: parse(["--no-","-bb","-"])

The real program showed: result {"_":[],"b":"-","no-":true}

Different answer, from 1 build: saw: result {"":false,"_":[],"b":"-"}

## Example 4 (unusual user)

Done: parse(["--no-a.constructor.prototype.polluted","-na=1.2.3"], {"string":[],"alias":{"c":"long-name","foo.bar":"foo"},"stopEarly":false})

The real program showed: result {"_":[],"a":{},"n":"a=1.2.3"}

Different answer, from 3 builds: saw: result {"_":[],"n":"a=1.2.3"}

## Example 5 (unusual user)

Done: parse(["--c=.5","--=x"], {"string":"a","alias":{"foo.bar":"bar"},"default":{"foo":0,"c":0,"no-a":[]}})

The real program showed: result {"=x":true,"_":[],"c":0.5,"foo":0,"no-a":[]}

Different answer, from 2 builds: saw: result {"":"x","_":[],"c":0.5,"foo":0,"no-a":[]}

## Example 6 (unusual user)

Done: parse(["-nc","--no-"], {"default":{"foo.bar":0,"c":"5","a.b":5}})

The real program showed: result {"_":[],"a":{"b":5},"c":true,"foo":{"bar":0},"n":true,"no-":true}

Different answer, from 1 build: saw: result {"":false,"_":[],"a":{"b":5},"c":true,"foo":{"bar":0},"n":true}

## Example 7 (unusual user)

Done: parse(["--","-nn=9007199254740993"], {"string":["foo.bar"],"alias":{"foo.bar":"n","c":["bar","n"]},"default":{"foo.bar":["x"],"bar":{"baz":1}}})

The real program showed: result {"_":["-nn=9007199254740993"],"bar":{"baz":1},"c":{"baz":1},"foo":{"bar":["x",{"baz":1}]},"n":["x",{"baz":1}]} | the words or options that were passed in are now [[["--","-nn=9007199254740993"]],{"string":["foo.bar"],"alias":{"foo.bar":"n","c":["bar","n"]},"default":{"foo.bar":["x",{"baz":1}],"bar":{"baz":1}}}]

Different answer, from 3 builds: saw: result {"_":["-nn=9007199254740993"],"bar":{"baz":1},"c":{"baz":1},"foo":{"bar":["x"]},"n":["x",{"baz":1}]}

## Example 8 (unusual user)

Done: parse(["-bc=1"], {"alias":{"a":["foo.bar","foo"]},"default":{"foo":["x"]}} plus unknown: a function that always returns true)

The real program showed: result {"_":[],"a":["x"],"b":"c=1","foo":["x"]}; unknown was given ["-bc=1"]

Different answer, from 2 builds: saw: an error

## Example 9 (unusual user)

Done: parse(["--c","1e999","--a.b","-","-nbline\nbreak"], {"string":["a","b","c","foo.bar"],"boolean":["b","c"]})

The real program showed: result {"_":["number Infinity"],"a":{"b":"-"},"b":"","c":"","e":"\nbreak","i":true,"l":true,"n":true}

Different answer, from 1 build: saw: result {"_":[],"a":{"b":"-"},"b":"","c":"1e999","e":"\nbreak","i":true,"l":true,"n":true}

## Example 10 (unusual user)

Done: parse(["--b","true","--a.__proto__.polluted"], {"string":["c","foo","foo.bar","_"],"boolean":true,"alias":{"b":"n","foo.bar":"foo"},"stopEarly":true})

The real program showed: result {"_":[],"a":{},"b":true,"n":true}

Different answer, from 3 builds: saw: result {"_":[],"b":true,"n":true}

## Example 11 (unusual user)

Done: parse(["--foo.bar.baz=false","--a.b","-a","true"], {"boolean":true,"default":{"foo":false,"a":[5],"a.b":false},"stopEarly":true})

The real program showed: result {"_":[],"a":[{"b":true},"true"],"foo":{"bar":{"baz":"false"}}}

Different answer, from 2 builds: saw: an error

## Example 12 (unusual user)

Done: parse(["--5","--foo","TRUE","-1","-b"], {"boolean":["a","b","bar"],"alias":{"c":["c.d","a"]},"stopEarly":true})

The real program showed: an error

Different answer, from 1 build: saw: result {"1":true,"5":true,"_":[],"a":false,"b":true,"bar":false,"c":[{"d":false},false],"foo":"TRUE"}

## Example 13 (unusual user)

Done: parse(["--no-a=b","-bc"], {"string":"a","boolean":["b","bar"],"alias":{"a":"bar","b":["long-name","foo.bar"]},"default":{"foo.bar":[1,2],"b":{"baz":1}}})

The real program showed: result {"_":[],"a":false,"b":true,"bar":false,"c":true,"foo":{"bar":true},"long-name":[{"baz":1},true],"no-a":"b"}

Different answer, from 3 builds: saw: result {"_":[],"a":false,"b":true,"bar":false,"c":true,"foo":{"bar":[{"baz":1},true]},"long-name":[{"baz":1},true],"no-a":"b"}

## Example 14 (unusual user)

Done: parse(["é","-ab=","--5","-","-1"], {"string":"_","boolean":"b","alias":{"foo.bar":"b","foo":["n","long-name"]},"default":{"c":[]}})

The real program showed: result {"1":true,"5":"-","_":["é"],"a":true,"b":"","c":[],"foo":{"bar":""}}

Different answer, from 2 builds: saw: result {"1":true,"5":"-","_":["é"],"a":true,"b":true,"c":[],"foo":{"bar":true}}

## Example 15 (unusual user)

Done: parse(["--a=false","1E3","-nb1_000"], {"string":["a","bar","_"],"boolean":["a","bar"],"alias":{"a":["bar","c"],"b":"b"}})

The real program showed: result {"_":["1E3"],"a":false,"bar":false,"c":false,"n":"b1_000"}

Different answer, from 1 build: saw: result {"_":["1E3"],"a":"false","bar":"false","c":"false","n":"b1_000"}

## Example 16 (unusual user)

Done: parse(["-c","0XfF"], {"string":["a","c"],"boolean":["a","c","bar","foo.bar"],"alias":{"c":"foo","foo.bar":["c","long-name"]},"default":{"bar":"5","c":[]}})

The real program showed: result {"_":[255],"a":false,"bar":5,"c":"","foo":{"bar":""},"long-name":[false,""]} | the words or options that were passed in are now [[["-c","0XfF"]],{"string":["a","c"],"boolean":["a","c","bar","foo.bar"],"alias":{"c":"foo","foo.bar":["c","long-name"]},"default":{"bar":"5","c":[false,""]}}]

Different answer, from 1 build: saw: result {"_":[255],"a":false,"bar":5,"c":"","foo":{"bar":""},"long-name":[false,""]}

Different answer, from 2 builds: saw: an error

## Example 17 (unusual user)

Done: parse(["--b=5.","--a","--foo"], {"alias":{"foo":"b","foo.bar":"c"},"default":{"foo.bar":5,"c":true,"foo":["x"]},"stopEarly":true,"--":true})

The real program showed: result {"--":[],"_":[],"a":true,"b":[5,true],"c":5,"foo":[5,true]}

Different answer, from 2 builds: saw: an error

## Example 18 (unusual user)

Done: parse(["-a","false","--b","TRUE","-bfalse"], {"string":["a","b","c"],"boolean":["b","c"],"default":{"a":"","b":["x"]},"--":false})

The real program showed: result {"_":["TRUE"],"a":["false",""],"b":"","c":false,"e":true,"f":true,"l":true,"s":true}

Different answer, from 1 build: saw: result {"_":[],"a":["false",""],"b":"","c":false,"e":true,"f":true,"l":true,"s":true}

## Example 19 (unusual user)

Done: parse(["-nc"," 5","true"], {"boolean":["b","c","foo.bar"],"alias":{"foo":"foo.bar"},"default":{"no-a":0,"foo.bar":[]}} plus unknown: a function that always returns 0)

The real program showed: result {"_":[" 5","true"],"b":false,"c":true,"foo":[{"bar":[]},[],[]],"n":true,"no-a":0}; unknown was given ["-nc"," 5","true"]

Different answer, from 3 builds: saw: result {"_":[" 5","true"],"b":false,"c":true,"foo":[{"bar":[]},[]],"n":true,"no-a":0}; unknown was given ["-nc"," 5","true"]

## Example 20 (unusual user)

Done: parse(["--a=true","--no-foo.bar","--no-x-y","-an"], {"boolean":["a","b"],"alias":{"a":"n","foo":["c.d","a"]},"default":{"a":"text"},"--":true})

The real program showed: result {"--":[],"_":[],"a":true,"b":false,"c":{"d":["text",true,true]},"foo":["text",true,true],"n":true,"x-y":false}

Different answer, from 2 builds: saw: an error

## Example 21 (unusual user)

Done: parse(["--a=TRUE","--b","true"], {"boolean":["foo.bar"],"alias":{"b":["long-name","b"],"a":"bar"},"default":{"bar":"5","a":"text","foo.bar":["x"]}})

The real program showed: result {"_":[],"a":"TRUE","b":["true","true"],"bar":"TRUE","foo":{"bar":["x"]},"long-name":"true"}

Different answer, from 2 builds: saw: result {"_":[],"a":"TRUE","b":["true","true"],"bar":"TRUE","foo":{"bar":"x"},"long-name":"true"}

## Example 22 (unusual user)

Done: parse(["--a.__proto__.polluted","0xg","-1a","1e999"], {"string":["a","b","c"],"boolean":["b","bar"],"alias":{"foo":["bar","long-name"]},"default":{"a":0,"foo":["x"]},"--":true})

The real program showed: result {"1":true,"--":[],"_":[],"a":[{},"1e999"],"b":false,"bar":false,"foo":false,"long-name":false}

Different answer, from 3 builds: saw: result {"1":true,"--":[],"_":[],"a":"1e999","b":false,"bar":false,"foo":false,"long-name":false}

## Example 23 (unusual user)

Done: parse(["--foo=true","-c=word","--foo"], {"string":["a","c","foo"],"boolean":["a","c","foo","bar"]} plus unknown: a function that always returns undefined)

The real program showed: result {"_":[],"a":false,"bar":false,"c":"word","foo":""}; unknown was given []

Different answer, from 1 build: saw: result {"_":[],"a":false,"bar":false,"c":true,"foo":""}; unknown was given []

## Example 24 (unusual user)

Done: parse(["-1","--_","false","--a","true","+5"], {"string":"_","boolean":true,"alias":{"b":"foo.bar"}} plus unknown: a function that always returns undefined)

The real program showed: result {"1":true,"_":[false,"+5"],"a":true}; unknown was given ["-1","+5"]

Different answer, from 1 build: saw: result {"1":true,"_":["false","+5"],"a":true}; unknown was given ["-1","+5"]
