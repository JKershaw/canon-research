Below are a description, a real program, and examples of where programs built from the description behaved differently from the real one. Change the description so that the next builders get these right.

Look for the few reasons behind the examples. Several examples often have the same one. For each reason, write one plain sentence that says what the real program does. State it in general, as the owner of the program would, and never mention the examples.

- If a line in the description is wrong, unclear or too narrow, replace it with a better one instead of adding another. Shorter is better.
- If the description already says it clearly and only one build got it wrong, that is the builder's mistake. Leave it out.
- If the real program does something that its owner would probably call a mistake, write it as a change of its own with `"accident": true`. The owner will decide. Do not mix it into a line about something intended.
- Leave out anything only a programmer would notice, and anything that has already been offered to the owner.

Return one JSON object in a single fenced code block, and nothing else: `{"changes":[{"line":"...","replaces":"...","examples":[1,4],"accident":true}]}`. Leave out `replaces` when the line is new, and `accident` when it is not one. Do not start a line with "- ". Return an empty list if nothing should change.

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

- `--name=value` sets an option to everything after the first `=`, which may be nothing.
- With `--name=value`, a name listed in `boolean` becomes false for `false` and true for anything else, but the text is kept as for any other option under `boolean: true`, for an unlisted alias of a boolean, or in the short form `-n=value`.
- `--no-name` sets `name` to false.
- `--name` takes the next word as its value unless that word is one or two dashes followed by a non-dash, so `-` can be a value but `-5` cannot.
- A boolean option, any alias of one, and every `--name` under `boolean: true`, even one listed in `string`, takes the next word only if it is exactly `true` or `false`, and becomes that boolean; any other next word is read separately, so a string option written that way under `boolean: true` becomes an empty string. For other options `true` and `false` stay text.
- An option left without a value becomes true, or an empty string if it is a string option.
- A single dash sets one option per character, so `-abc` sets `a`, `b` and `c`; the last one can take the next word as `--name` does, except that it never takes an empty word and `boolean: true` has no effect on it.
- Reading a single-dash group from the left, a character takes the whole rest of the group as its value, ending the group, in these cases: it is a letter and the rest starts with `=` (which is dropped); it is a letter and the rest ends in a digit or a digit and a dot (`-n5` gives `n` 5, `-abc5` gives `a` `bc5`); the rest is just `-`; or the next character is not a letter, digit or underscore and is not the last in the group (`-a/b` gives `a` `/b`).
- Those cases apply to boolean options too, and otherwise characters before the last never take a value, even for string options.
- A negative number on its own is read as a single-dash group, so `-5` sets the option `5`, and a lone `-` is a plain word.
- Values and plain words that look like numbers become numbers: decimals with an optional sign, a leading or trailing dot and a lowercase `e` exponent, or unsigned `0x` hexadecimal.
- String options and all their aliases keep their text, and naming `_` in `string` does the same for plain words.
- Setting an option that already has a value, which may be an object made by dotted names, collects the old and new values in an array in order, but if it is a boolean option or its current value is true or false, the new value replaces the old one.
- Setting an option under any of its names sets it under all of them.
- A dot in a name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and this also applies to names in `alias` and `default`; an empty part before, between or after dots counts as an empty name, so `--x. 1` gives `{x: {'': 1}}`.
- A name with `__proto__` or `constructor` as any of its dotted parts sets nothing.
- Options named in `boolean`, and their aliases, are set before any words are read, to the `default` value under the name listed in `boolean` or else to false (a default under an unlisted alias is ignored), and this counts as a value already there, so with `a.c` in `boolean`, `--a 1` gives `a` the array `[{c: false}, 1]`.
- Other defaults fill in options that were not given, under all their names and without number conversion, and other options not given are absent.
- The first `--` is never taken as an option's value, and everything after it is kept as unconverted text and added to the end of `_`, or, if the `--` setting is on, put in an array under the key `--`, which is then always present.
- With `stopEarly`, everything after the first plain word goes into `_` as unconverted text, though the first `--` still works as above.
- `unknown` is called with the whole argument as typed for each plain word and each option not named in `string`, `boolean` or `alias`, once per option in a single-dash group; being in `default` does not make an option known.
- Under `boolean: true`, every double-dash argument without `=` counts as known.
- If `unknown` returns false, that word or option is left out, along with any next word the option took as its value; any other result keeps it.
- `unknown` is not called for words after `--` or for those `stopEarly` passes over, and a first plain word it rejects still triggers `stopEarly`.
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

## Already offered to the owner

- An option named `_`, whether typed with one dash or two, adds its value to the plain words in `_`.
- When a dotted name is refused because of `__proto__` or `constructor`, the parts before that one are still created as empty objects.
- In a single-dash group only the unaccented letters A to Z count as letters, so an accented letter followed by `=` keeps the `=` as part of its value.
- An option listed as an alias of itself is set twice each time it is given, so any values it collects appear in duplicate.
- A text default that looks like a number becomes a number if its option is named in `boolean` and is not a string option.
- Naming `_` in `boolean` makes `_` a plain false, or the value given to an option typed as `_`, instead of an array, and any plain word then causes an error.
- An argument like `--=x`, with nothing before its only `=`, is read as an option without a value whose name is `=x`, so it can take the next word as `--name` does.
- When a name appears in more than one `alias` entry, only the last of those entries counts for it, so setting that name, or filling in its default, leaves out the names it was linked to in earlier entries.
- A name repeated in an option's `alias` list is set once for each repeat, so a single value given to the option appears there as duplicates in an array.

## Examples

### Example 1 (ordinary user)

What was done:

```
parse(["-d","--port","80"], {"boolean":true})
```

What the real program showed:

```
{"_":[80],"d":true,"port":true}
```

1 build showed:

```
{"_":[80],"d":true,"port":true,"true":false}
```

### Example 2 (ordinary user)

What was done:

```
parse(["-hn","42","src/index.js"], {"unknown":"a function that returns false"})
```

What the real program showed:

```
{"_":[]} | unknown was given ["-hn","-hn","src/index.js"]
```

1 build showed:

```
{"_":[]} | unknown was given ["-h","-n","src/index.js"]
```

### Example 3 (ordinary user)

What was done:

```
parse(["--help","build"], {"boolean":true,"--":true})
```

What the real program showed:

```
{"--":[],"_":["build"],"help":true}
```

1 build showed:

```
{"--":[],"_":["build"],"help":true,"true":false}
```

### Example 4 (ordinary user)

What was done:

```
parse(["-h","-hn","42"], {"alias":{"h":"help"},"unknown":"a function that returns false"})
```

What the real program showed:

```
{"_":[],"h":true,"help":true} | unknown was given ["-hn"]
```

1 build showed:

```
{"_":[],"h":true,"help":true} | unknown was given ["-n"]
```

### Example 5 (ordinary user)

What was done:

```
parse(["--name="], {"boolean":true,"alias":{"n":"name"}})
```

What the real program showed:

```
{"_":[],"n":"","name":""}
```

1 build showed:

```
{"_":[],"n":"","name":"","true":false}
```

### Example 6 (ordinary user)

What was done:

```
parse(["-P","5432","-qo","out.txt","--db.port","5432"], {"--":true,"unknown":"a function that returns false"})
```

What the real program showed:

```
{"--":[],"_":[]} | unknown was given ["-P","-qo","-qo","--db.port"]
```

1 build showed:

```
{"--":[],"_":[]} | unknown was given ["-P","-q","-o","--db.port"]
```

### Example 7 (ordinary user)

What was done:

```
parse(["-h"], {"boolean":true,"alias":{"H":"db.host"},"--":true})
```

What the real program showed:

```
{"--":[],"_":[],"h":true}
```

1 build showed:

```
{"--":[],"_":[],"h":true,"true":false}
```

### Example 8 (ordinary user)

What was done:

```
parse(["-kn","web","2024","3","3"], {"boolean":["k"],"stopEarly":true,"unknown":"a function that returns false"})
```

What the real program showed:

```
{"_":["3","3"],"k":true} | unknown was given ["-kn","2024"]
```

1 build showed:

```
{"_":["3","3"],"k":true} | unknown was given ["-n","2024"]
```

### Example 9 (ordinary user)

What was done:

```
parse(["--dry-run","--color=true","-vd","-vk"], {"boolean":true})
```

What the real program showed:

```
{"_":[],"color":"true","d":true,"dry-run":true,"k":true,"v":true}
```

1 build showed:

```
{"_":[],"color":"true","d":true,"dry-run":true,"k":true,"true":false,"v":true}
```

### Example 10 (ordinary user)

What was done:

```
parse(["-h","true","-hk","--id","007","--help=false"], {"boolean":true,"--":true,"unknown":"a function that returns nothing"})
```

What the real program showed:

```
{"--":[],"_":[7],"h":["true",true],"help":"false","id":true,"k":true} | unknown was given ["-h","-hk","-hk","007","--help=false"]
```

1 build showed:

```
{"--":[],"_":[7],"h":["true",true],"help":"false","id":true,"k":true,"true":false} | unknown was given ["-h","-hk","-hk","007","--help=false"]
```

1 build showed:

```
{"--":[],"_":[7],"h":["true",true],"help":"false","id":true,"k":true} | unknown was given ["-h","-h","-k","007","--help=false"]
```

### Example 11 (ordinary user)

What was done:

```
parse(["--force","--no-force","--force","true"], {"boolean":true})
```

What the real program showed:

```
{"_":[],"force":true}
```

1 build showed:

```
{"_":[],"force":true,"true":false}
```

### Example 12 (ordinary user)

What was done:

```
parse(["--no-watch","3","-w","-wd"], {"boolean":["watch"],"default":{"watch":true},"unknown":"a function that returns false"})
```

What the real program showed:

```
{"_":[],"watch":false} | unknown was given ["3","-w","-wd","-wd"]
```

1 build showed:

```
{"_":[],"watch":false} | unknown was given ["3","-w","-w","-d"]
```

### Example 13 (ordinary user)

What was done:

```
parse(["-d"], {"boolean":true,"alias":{"db.host":["H","dbhost"]}})
```

What the real program showed:

```
{"_":[],"d":true}
```

1 build showed:

```
{"_":[],"d":true,"true":false}
```

### Example 14 (ordinary user)

What was done:

```
parse(["src/index.js","-fh","--force=true"], {"boolean":["force"],"alias":{"force":"f"},"unknown":"a function that returns false"})
```

What the real program showed:

```
{"_":[],"f":true,"force":true} | unknown was given ["src/index.js","-fh"]
```

1 build showed:

```
{"_":[],"f":true,"force":true} | unknown was given ["src/index.js","-h"]
```

### Example 15 (ordinary user)

What was done:

```
parse(["-v","-v"], {"boolean":true,"alias":{"verbose":["v","loud"]}})
```

What the real program showed:

```
{"_":[],"loud":true,"v":true,"verbose":true}
```

1 build showed:

```
{"_":[],"loud":true,"true":false,"v":true,"verbose":true}
```

### Example 16 (ordinary user)

What was done:

```
parse(["-kn","web"], {"string":["port","_"],"alias":{"port":"p"},"default":{"port":8080},"unknown":"a function that returns nothing"})
```

What the real program showed:

```
{"_":[],"k":true,"n":"web","p":8080,"port":8080} | unknown was given ["-kn","-kn"]
```

1 build showed:

```
{"_":[],"k":true,"n":"web","p":8080,"port":8080} | unknown was given ["-k","-n"]
```

### Example 17 (unusual user)

What was done:

```
parse(["--foo","--a.__proto__.polluted=1"])
```

What the real program showed:

```
{"_":[],"a":{},"foo":true}
```

3 builds showed:

```
{"_":[],"foo":true}
```

### Example 18 (unusual user)

What was done:

```
parse(["-A5"], {"string":"a.c","boolean":true})
```

What the real program showed:

```
{"A":5,"_":[]}
```

1 build showed:

```
{"A":5,"_":[],"true":false}
```

### Example 19 (unusual user)

What was done:

```
parse(["--_=007"])
```

What the real program showed:

```
{"_":[7]}
```

1 build showed:

```
{"_":[]}
```

### Example 20 (unusual user)

What was done:

```
parse(["-a","word"], {"boolean":["_"],"--":true})
```

What the real program showed:

```
{"--":[],"_":false,"a":"word"}
```

2 builds showed:

```
{"--":[],"_":[],"a":"word"}
```

### Example 21 (unusual user)

What was done:

```
parse(["0x1F"], {"string":["5"],"boolean":false})
```

What the real program showed:

```
{"_":[31]}
```

1 build showed:

```
{"_":[31],"false":false}
```

### Example 22 (unusual user)

What was done:

```
parse(["-_","NaN","--_","true"])
```

What the real program showed:

```
{"_":["NaN","true"]}
```

1 build showed:

```
{"_":[]}
```

### Example 23 (unusual user)

What was done:

```
parse(["-bb","-n= 5","-b"], {"string":"b","alias":{"b":"b"}})
```

What the real program showed:

```
{"_":[],"b":["","","","","",""],"n":" 5"}
```

3 builds showed:

```
{"_":[],"b":["","",""],"n":" 5"}
```

### Example 24 (unusual user)

What was done:

```
parse(["--dry-run","word","-0"], {"boolean":true})
```

What the real program showed:

```
{"0":true,"_":["word"],"dry-run":true}
```

1 build showed:

```
{"0":true,"_":["word"],"dry-run":true,"true":false}
```