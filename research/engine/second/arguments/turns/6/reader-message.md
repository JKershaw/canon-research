Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.

Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.

- If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
- If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
- Leave out anything only a programmer would notice.

Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4]}]}`. Leave out `replaces` when the line is new. Do not start a line with "- ". Return an empty list if nothing should change.

## The description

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

- `--name=value` gives the option everything after the first `=`, and for an option listed by that exact name in `boolean` the value is false if the text is `false` and true for any other text.
- `--no-name` sets `name` to false, but `--no-` with nothing after it is an ordinary option named `no-`.
- `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by a character that is not a dash, so `-5` is not taken but a lone `-` and any word starting with three dashes are.
- An option with no value is true, or an empty string if it is a `string` option, even one also listed in `boolean`.
- A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean.
- `boolean: true` makes every `--name` without `=` behave as a boolean, but does not affect single-dash options and sets nothing to false in advance.
- `-abc` sets `a`, `b` and `c` as separate options, where only the last can take the next word, by the same rules as `--name` except that an empty word is never taken.
- Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true), and even for a `boolean` option this value is never turned into true or false (`-b=` gives an empty string and `-b=false` the text `false`).
- Any character in a group also takes the rest as its value when the rest is just `-`, or is longer than one character and starts with something other than a letter, digit or underscore (`-a/b`).
- A lone `-` is an ordinary word.
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
- Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the part of the name after its last dot (or the whole name if it has no dot) is itself listed in `boolean`, or the current value is true or false, the new value replaces the old one.
- Dots in an option name make nested objects, so `--a.b 5` gives `{a: {b: 5}}`, and this also applies to names in `alias` and `default`.
- An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
- Names in one `alias` entry all set each other, but entries that share a name are not joined into a bigger group: setting a name sets only the other names in the last entry that mentions it.
- Each option listed in `boolean`, along with its aliases, starts out before any argument is read as false, or as the value `default` has under the listed name, while a default under only its alias is ignored; unless it is also a `string` option, a starting value that looks like a number becomes one, as does an array whose only item looks like a number (`[5]` becomes 5), but any other array stays an array.
- After all arguments are read, any default, even one already used as the starting value of a `boolean` option, is filled in unchanged if the result has nothing under the listed name, so a default for `a` is not used when `--a.b` was given, but one for `a.b` is used when `a` holds an array without its own property `b`, whatever its items contain, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options that are not `boolean` and have no default are absent.
- Words after the first `--` are never parsed or turned into numbers and go at the end of `_`, or with the `--` setting into an array under the key `--` instead, which is empty if there are none.
- The `--` itself is dropped and is never taken as an option's value.
- With `stopEarly`, the first ordinary word is still handled as usual, including being turned into a number and passed to `unknown`, and then, even if `unknown` rejects it, parsing stops and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
- `unknown` is called for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, always with the whole argument as typed, such as `--name=value` or `-n=5`, so a single-dash group such as `-ab` is passed whole as `-ab` once for each such letter it sets.
- An option named only in `default` counts as unknown, but with `boolean: true` no `--name` without `=` does.
- If `unknown` returns false, that word or option is left out along with any value it took, and otherwise it is kept as usual.
- An argument that starts with `--=` is an ordinary option without a value attached, named by everything after the two dashes including the `=`, but it throws an error if it has another `=` later in it.
- An option named `_` (`--_` or `-_`) adds its value to the `_` array along with the ordinary words.
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given.
- A name listed as its own alias receives every value twice, including its default, as if the option had been given twice (a default of 0 gives `[0, 0]`).
- Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and any ordinary word that would then be added to it throws an error unless that default is an array.
- Setting a dotted name such as `a.b`, including from a default or an alias, when `a` already holds an array does not throw: the value becomes a property `b` of the array itself, and the array's items stay as they were.
- A default that is an array is used itself, not copied, so an option and its aliases share that one array, and a value added to it under one name appears under all of them and in the `default` object that was passed in.
```

## The real program, parse.mjs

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

## The examples

### Example 1 (ordinary user)

What was done: parse(["--force","false","-f","--"])

The real program showed:

```
result {"_":[],"f":true,"force":"false"}
```

1 build showed:

```
result {"_":[],"f":"--","force":"false"}
```

### Example 2 (ordinary user)

What was done: parse(["--no-verbose","42","--help","true","--no-force"], {} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"_":[42]}; unknown was given ["--no-verbose","42","--help","--no-force"]
```

1 build showed:

```
result {"_":[42]}; unknown was given ["--no-verbose",42,"--help","--no-force"]
```

### Example 3 (ordinary user)

What was done: parse(["--help","true","--verbose","--","5"], {})

The real program showed:

```
result {"_":["5"],"help":"true","verbose":true}
```

1 build showed:

```
result {"_":[5],"help":"true","verbose":"--"}
```

### Example 4 (ordinary user)

What was done: parse(["--name","my-app","42","-c10","-hw"], {"string":[],"stopEarly":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"_":[42,"-c10","-hw"]}; unknown was given ["--name","42"]
```

1 build showed:

```
result {"_":[42,"-c10","-hw"]}; unknown was given ["--name",42]
```

### Example 5 (ordinary user)

What was done: parse(["--watch","--","--watch","file.txt","-x"])

The real program showed:

```
result {"_":["--watch","file.txt","-x"],"watch":true}
```

1 build showed:

```
result {"_":[],"watch":["--","file.txt"],"x":true}
```

### Example 6 (ordinary user)

What was done: parse(["test","3.0","--db.host","localhost"], {"string":["name"],"default":{"force":false},"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"--":[],"_":["test",3],"force":false}; unknown was given ["test","3.0","--db.host"]
```

1 build showed:

```
result {"--":[],"_":["test",3],"force":false}; unknown was given ["test",3,"--db.host"]
```

### Example 7 (ordinary user)

What was done: parse(["--out","out/app.js","-vv","--","-x","5"])

The real program showed:

```
result {"_":["-x","5"],"out":"out/app.js","v":true}
```

1 build showed:

```
result {"_":[],"out":"out/app.js","v":"--","x":5}
```

### Example 8 (ordinary user)

What was done: parse(["42","--db.port=3306"], {"boolean":["verbose","help","force","watch"],"alias":{"help":"h","w":"watch","name":"n","t":"tag","port":"p","count":"c"}} plus unknown: a function that returns false for everything)

The real program showed:

```
result {"_":[],"force":false,"h":false,"help":false,"verbose":false,"w":false,"watch":false}; unknown was given ["42","--db.port=3306"]
```

1 build showed:

```
result {"_":[],"force":false,"h":false,"help":false,"verbose":false,"w":false,"watch":false}; unknown was given [42,"--db.port=3306"]
```

### Example 9 (ordinary user)

What was done: parse(["-c=-1","-f","--watch","--verbose","--","5"])

The real program showed:

```
result {"_":["5"],"c":-1,"f":true,"verbose":true,"watch":true}
```

1 build showed:

```
result {"_":[5],"c":-1,"f":true,"verbose":"--","watch":true}
```

### Example 10 (ordinary user)

What was done: parse(["42","-n","my-app"], {"boolean":["verbose","help","force","watch"],"default":{"watch":false,"port":8080,"db.host":"localhost"},"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"--":[],"_":[42],"db":{"host":"localhost"},"force":false,"help":false,"port":8080,"verbose":false,"watch":false}; unknown was given ["42","-n"]
```

1 build showed:

```
result {"--":[],"_":[42],"db":{"host":"localhost"},"force":false,"help":false,"port":8080,"verbose":false,"watch":false}; unknown was given [42,"-n"]
```

### Example 11 (ordinary user)

What was done: parse(["--number=-1","--verbose","--","--watch","file.txt","5"])

The real program showed:

```
result {"_":["--watch","file.txt","5"],"number":-1,"verbose":true}
```

1 build showed:

```
result {"_":[5],"number":-1,"verbose":"--","watch":"file.txt"}
```

### Example 12 (ordinary user)

What was done: parse(["42","--number=0"], {"boolean":["verbose","force","watch"],"string":"tag","default":{"verbose":true,"tag":["latest"],"count":1},"--":true} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"--":[],"_":[42],"count":1,"force":false,"tag":["latest"],"verbose":true,"watch":false}; unknown was given ["42","--number=0"]
```

1 build showed:

```
result {"--":[],"_":[42],"count":1,"force":false,"tag":["latest"],"verbose":true,"watch":false}; unknown was given [42,"--number=0"]
```

### Example 13 (ordinary user)

What was done: parse(["--help=false","--count=-1","--force","--","--watch","-x"])

The real program showed:

```
result {"_":["--watch","-x"],"count":-1,"force":true,"help":"false"}
```

1 build showed:

```
result {"_":[],"count":-1,"force":"--","help":"false","watch":true,"x":true}
```

### Example 14 (ordinary user)

What was done: parse(["--db.port=5432","42","--help","false"], {"boolean":["help","force"],"string":["name","output","tag"],"alias":{"verbose":["v","debug"],"w":"watch","name":"n","output":["o","out"],"t":"tag","p":"port","count":["c","number"]}} plus unknown: a function that returns false for everything)

The real program showed:

```
result {"_":[],"force":false,"help":false}; unknown was given ["--db.port=5432","42"]
```

1 build showed:

```
result {"_":[],"force":false,"help":false}; unknown was given ["--db.port=5432",42]
```

### Example 15 (ordinary user)

What was done: parse(["-h","-f","--","--watch","file.txt","-x"], {"boolean":["help"]})

The real program showed:

```
result {"_":["--watch","file.txt","-x"],"f":true,"h":true,"help":false}
```

1 build showed:

```
result {"_":[],"f":"--","h":true,"help":false,"watch":"file.txt","x":true}
```

### Example 16 (ordinary user)

What was done: parse(["-c-1","42","--","file.txt","-x","5"], {"string":"output","alias":{"help":"h","f":"force","name":["n","title"],"output":["o","out"],"port":"p","count":"c"},"default":{"verbose":true,"watch":false}} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
result {"_":[42,"file.txt","-x","5"],"c":-1,"count":-1,"verbose":true,"watch":false}; unknown was given ["42"]
```

1 build showed:

```
result {"_":[42,"file.txt","-x","5"],"c":-1,"count":-1,"verbose":true,"watch":false}; unknown was given [42]
```

### Example 17 (unusual user)

What was done: parse(["--a.__proto__.polluted","--foo=é"], {"boolean":"a","stopEarly":true})

The real program showed:

```
result {"_":[],"a":false,"foo":"é"}
```

10 builds showed:

```
an error
```

### Example 18 (unusual user)

What was done: parse(["--foo=null"], {"string":["bar","_"],"boolean":"foo.bar","alias":{"a":["foo.bar","a"],"foo.bar":["foo","foo"]},"default":{"bar":"5"}})

The real program showed:

```
result {"_":[],"bar":"5","foo":[{"bar":false},false,false,"null"]}
```

3 builds showed:

```
result {"_":[],"bar":"5","foo":[{"bar":false},false,false,"null","null"]}
```

2 builds showed:

```
an error
```

1 build showed:

```
result {"_":[],"bar":"5","foo":[{"bar":false},"null","null"]}
```

### Example 19 (unusual user)

What was done: parse(["-nc","--","--c"], {})

The real program showed:

```
result {"_":["--c"],"c":true,"n":true}
```

1 build showed:

```
result {"_":[],"c":["--",true],"n":true}
```

### Example 20 (unusual user)

What was done: with one shared options object, parse(["--_"], {"boolean":"_"}) then parse(["-a.5","-nn=1e999"], {"boolean":"_"})

The real program showed:

```
result {"_":true} | result {"_":false,"a":0.5,"n":"n=1e999"}
```

4 builds showed:

```
an error | result {"_":false,"a":0.5,"n":"n=1e999"}
```

### Example 21 (unusual user)

What was done: parse(["-bb","-a","false"], {"string":"a","boolean":["a","b","c","bar"],"--":false})

The real program showed:

```
result {"_":[],"a":false,"b":true,"bar":false,"c":false}
```

2 builds showed:

```
result {"_":[],"a":"false","b":true,"bar":false,"c":false}
```

### Example 22 (unusual user)

What was done: parse(["-b5.","-b","-c","007"], {"string":"foo","alias":{"foo":["c","c"],"a":["bar","c"]}})

The real program showed:

```
result {"_":[],"a":"007","b":[5,true],"bar":"007","c":"007"}
```

2 builds showed:

```
result {"_":[],"a":7,"b":[5,true],"bar":7,"c":7}
```

1 build showed:

```
result {"_":[],"a":7,"b":[5,true],"bar":7,"c":"007"}
```

### Example 23 (unusual user)

What was done: parse(["--b","-x","--b","--toString=0","--a"], {"alias":{"foo":"b"}} plus unknown: a function that returns false for anything starting with - and true otherwise)

The real program showed:

```
an error
```

10 builds showed:

```
result {"_":[],"b":true,"foo":true}; unknown was given ["-x","--toString=0","--a"]
```

### Example 24 (unusual user)

What was done: parse(["--foo=","-c-","-a=Infinity","-a1b"], {"string":["c","bar","_"],"boolean":"foo","alias":{"c":"b","b":"long-name"}})

The real program showed:

```
result {"1":true,"_":[],"a":["Infinity",true],"b":["-",""],"c":"-","foo":true,"long-name":""}
```

2 builds showed:

```
result {"1":true,"_":[],"a":["Infinity",true],"b":["-",true],"c":"-","foo":true,"long-name":true}
```