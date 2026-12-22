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
- A boolean option, any alias of one, and every `--name` under `boolean: true` takes the next word only if it is exactly `true` or `false`, and becomes that boolean; for other options those words stay text.
- An option left without a value becomes true, or an empty string if it is a string option.
- A single dash sets one option per character, so `-abc` sets `a`, `b` and `c`; the last one can take the next word as `--name` does, except that it never takes an empty word and `boolean: true` has no effect on it.
- Reading a single-dash group from the left, a character takes the whole rest of the group as its value, ending the group, in these cases: it is a letter and the rest starts with `=` (which is dropped); it is a letter and the rest ends in a digit or a digit and a dot (`-n5` gives `n` 5, `-abc5` gives `a` `bc5`); the rest is just `-`; or the next character is not a letter, digit or underscore and is not the last in the group (`-a/b` gives `a` `/b`).
- Those cases apply to boolean options too, and otherwise characters before the last never take a value, even for string options.
- A negative number on its own is read as a single-dash group, so `-5` sets the option `5`, and a lone `-` is a plain word.
- Values and plain words that look like numbers become numbers: decimals with an optional sign, a leading or trailing dot and a lowercase `e` exponent, or unsigned `0x` hexadecimal.
- String options and all their aliases keep their text, and naming `_` in `string` does the same for plain words.
- An option given again collects its values in an array in order, but if it is a boolean option or its current value is true or false, the new value replaces the old one.
- Setting an option under any of its names sets it under all of them.
- A dot in a name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and this also applies to names in `alias` and `default`.
- A name with `__proto__` or `constructor` as any of its dotted parts sets nothing.
- Options named in `boolean`, and their aliases, are false when not given, unless `default` has a value under the name listed in `boolean`; a default under an unlisted alias is ignored.
- Other defaults fill in options that were not given, under all their names and without number conversion, and other options not given are absent.
- Everything after the first `--` is kept as unconverted text and added to the end of `_`, or, if the `--` setting is on, put in an array under the key `--`, which is then always present.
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

Nothing yet.

## Examples

### Example 1 (ordinary user)

What was done:

```
parse(["--colour","false","--config","/etc/app.conf"], {"boolean":true,"string":["config","db.host"],"alias":{"force":"f","H":"db.host"}})
```

What the real program showed:

```
{"_":["/etc/app.conf"],"colour":false,"config":""}
```

1 build showed:

```
{"_":[],"colour":false,"config":"/etc/app.conf"}
```

### Example 2 (ordinary user)

What was done:

```
parse(["--watch=true","--watch","-wq","--live","--","npm"])
```

What the real program showed:

```
{"_":["npm"],"live":true,"q":true,"w":true,"watch":["true",true]}
```

1 build showed:

```
{"_":["npm"],"live":"--","q":true,"w":true,"watch":["true",true]}
```

### Example 3 (ordinary user)

What was done:

```
parse(["3","--db.port","5432","--db.port","5432","--db.port","3306"], {"boolean":true,"string":["db.port"],"alias":{"db.port":["P","dbport"]}})
```

What the real program showed:

```
{"P":["","",""],"_":[3,5432,5432,3306],"db":{"port":["","",""]},"dbport":["","",""]}
```

1 build showed:

```
{"P":["5432","5432","3306"],"_":[3],"db":{"port":["5432","5432","3306"]},"dbport":["5432","5432","3306"]}
```

### Example 4 (ordinary user)

What was done:

```
parse(["-f","false","-f","--force","--"], {"boolean":["f"]})
```

What the real program showed:

```
{"_":[],"f":true,"force":true}
```

1 build showed:

```
{"_":[],"f":true,"force":"--"}
```

### Example 5 (ordinary user)

What was done:

```
parse(["--db.port","5432","--yes","build","--no-force"], {"boolean":true,"string":["db.port","port"],"default":{"force":true,"port":8080},"--":true})
```

What the real program showed:

```
{"--":[],"_":[5432,"build"],"db":{"port":""},"force":false,"port":8080,"yes":true}
```

1 build showed:

```
{"--":[],"_":["build"],"db":{"port":"5432"},"force":false,"port":8080,"yes":true}
```

### Example 6 (ordinary user)

What was done:

```
parse(["-d","--dry-run","--","-x"], {"alias":{"dry-run":"d"}})
```

What the real program showed:

```
{"_":["-x"],"d":true,"dry-run":true}
```

1 build showed:

```
{"_":[],"d":"--","dry-run":"--","x":true}
```

### Example 7 (ordinary user)

What was done:

```
parse(["-o","./build/app.js","--id","3.10","README.md","--","npm","file.txt"], {"boolean":true,"string":["id"],"alias":{"o":"output"},"stopEarly":true})
```

What the real program showed:

```
{"_":[3.1,"README.md","npm","file.txt"],"id":"","o":"./build/app.js","output":"./build/app.js"}
```

1 build showed:

```
{"_":["README.md","npm","file.txt"],"id":"3.10","o":"./build/app.js","output":"./build/app.js"}
```

### Example 8 (ordinary user)

What was done:

```
parse(["-wq","--","-x","5"], {"alias":{"id":"i"},"default":{"id":42}})
```

What the real program showed:

```
{"_":["-x","5"],"i":42,"id":42,"q":true,"w":true}
```

1 build showed:

```
{"_":[],"i":42,"id":42,"q":"--","w":true,"x":5}
```

### Example 9 (ordinary user)

What was done:

```
parse(["-n","42","-k","--","file.txt","5"], {"string":["tag"],"alias":{"i":"id"}})
```

What the real program showed:

```
{"_":["file.txt","5"],"k":true,"n":42}
```

1 build showed:

```
{"_":["file.txt",5],"k":"--","n":42}
```

### Example 10 (ordinary user)

What was done:

```
parse(["-t","v1.2","--output","--","-x"], {"alias":{"t":"tag"},"default":{"tag":"v1.2"}})
```

What the real program showed:

```
{"_":["-x"],"output":true,"t":"v1.2","tag":"v1.2"}
```

1 build showed:

```
{"_":[],"output":"--","t":"v1.2","tag":"v1.2","x":true}
```

### Example 11 (ordinary user)

What was done:

```
parse(["-qp","80","3","-qd","--","-x","file.txt"], {"boolean":["quiet"],"alias":{"quiet":"q"}})
```

What the real program showed:

```
{"_":[3,"-x","file.txt"],"d":true,"p":80,"q":true,"quiet":true}
```

1 build showed:

```
{"_":[3],"d":"--","p":80,"q":true,"quiet":true,"x":"file.txt"}
```

### Example 12 (ordinary user)

What was done:

```
parse(["--dry-run","-f","--","npm"], {"alias":{"config":["c","conf"]},"default":{"db.port":3306}})
```

What the real program showed:

```
{"_":["npm"],"db":{"port":3306},"dry-run":true,"f":true}
```

1 build showed:

```
{"_":["npm"],"db":{"port":3306},"dry-run":true,"f":"--"}
```

### Example 13 (ordinary user)

What was done:

```
parse(["2024","--name","42","--help=false","--title","--","--watch"], {"alias":{"name":["n","title"]}})
```

What the real program showed:

```
{"_":[2024,"--watch"],"help":"false","n":[42,true],"name":[42,true],"title":[42,true]}
```

1 build showed:

```
{"_":[2024],"help":"false","n":[42,"--"],"name":[42,"--"],"title":[42,"--"],"watch":true}
```

### Example 14 (ordinary user)

What was done:

```
parse(["3","-qh","--","-x","-x"], {"boolean":["quiet"],"alias":{"q":"quiet"},"default":{"quiet":false}})
```

What the real program showed:

```
{"_":[3,"-x","-x"],"h":true,"q":true,"quiet":true}
```

1 build showed:

```
{"_":[3],"h":"--","q":true,"quiet":true,"x":true}
```

### Example 15 (ordinary user)

What was done:

```
parse(["--tag=v1.2","-nweb","--","-x","--watch"], {"alias":{"tag":"t"},"default":{"help":true,"tag":["2"]}})
```

What the real program showed:

```
{"_":["-x","--watch"],"b":true,"e":true,"help":true,"n":true,"t":"v1.2","tag":"v1.2","w":true}
```

1 build showed:

```
{"_":[],"b":"--","e":true,"help":true,"n":true,"t":"v1.2","tag":"v1.2","w":true,"watch":true,"x":true}
```

### Example 16 (ordinary user)

What was done:

```
parse(["-vk","-vp","8080","--db.host","10.0.0.5","-v","--"], {"string":"port","alias":{"port":["p","listen"]}})
```

What the real program showed:

```
{"_":[],"db":{"host":"10.0.0.5"},"k":true,"listen":"8080","p":"8080","port":"8080","v":true}
```

1 build showed:

```
{"_":[],"db":{"host":"10.0.0.5"},"k":true,"listen":"8080","p":"8080","port":"8080","v":"--"}
```

### Example 17 (unusual user)

What was done:

```
parse(["--_=007"])
```

What the real program showed:

```
{"_":[7]}
```

2 builds showed:

```
{"_":[]}
```

### Example 18 (unusual user)

What was done:

```
parse(["-_","NaN","--_","true"])
```

What the real program showed:

```
{"_":["NaN","true"]}
```

2 builds showed:

```
{"_":[]}
```

### Example 19 (unusual user)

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

### Example 20 (unusual user)

What was done:

```
parse(["--n","1e-2","-é=false"])
```

What the real program showed:

```
{"_":[],"n":0.01,"é":"=false"}
```

1 build showed:

```
{"_":[],"n":0.01,"é":"false"}
```

### Example 21 (unusual user)

What was done:

```
parse(["-a=b=c","-x_","1e-2","-a_"])
```

What the real program showed:

```
{"_":[0.01,true],"a":["b=c",true],"x":true}
```

2 builds showed:

```
{"_":[],"a":["b=c",true],"x":true}
```

### Example 22 (unusual user)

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

### Example 23 (unusual user)

What was done:

```
parse(["--foo","a=b","-nA","-_","0"])
```

What the real program showed:

```
{"A":true,"_":[0],"foo":"a=b","n":true}
```

2 builds showed:

```
{"A":true,"_":[],"foo":"a=b","n":true}
```

### Example 24 (unusual user)

What was done:

```
parse(["-_","true","-ab5","--é","-a"])
```

What the real program showed:

```
{"_":["true"],"a":["b5",true],"é":true}
```

2 builds showed:

```
{"_":[],"a":["b5",true],"é":true}
```