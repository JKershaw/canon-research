Build the module below. Return one complete JavaScript ES module in a single fenced code block, using only the language and Node.js built-ins. Where the definition leaves something open, choose what you think a good version of this would do.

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

- `--name=value` gives the option everything after the first `=`, and `--no-name` sets `name` to false.
- `--name` takes the next word as its value unless that word starts with one or two dashes followed by something else, so `-5` is never taken but a lone `-` is.
- An option with no value to take becomes true, or an empty string if it is listed in `string`.
- An option that is listed in `boolean`, or has an alias that is, takes the next word only if it is exactly `true` or `false`, and becomes that boolean.
- `boolean: true` treats every double-dash option without `=` that way, but does not affect single-dash options.
- `--name=value` for a name listed in `boolean` gives false for `false` and true for anything else, but with an alias of it, with `boolean: true` or with `-n=value` the value is kept as for any other option.
- For options that are not boolean, the words `true` and `false` stay as text.
- `-abc` sets `a`, `b` and `c` separately, and only the last can take the next word, by the same rules as `--name` except that it never takes an empty word.
- Within a single-dash group, reading left to right, a letter takes the whole rest of the group as its value if the rest ends in a digit (or a digit and a dot), so `-n5` gives `n` 5 and `-ab5` gives `a` the text `b5`.
- A letter followed by `=` takes what comes after the `=`, as in `-n=5`.
- A character followed by any other character that is not a letter, digit or underscore takes the rest including that character, as in `-a/path`, unless that character ends the group and is not `-`.
- Digits work as single-dash option names, so `-5` sets option `5`.
- A lone `-` is an ordinary word.
- Values and ordinary words that look like numbers become numbers: decimals with an optional sign and optional lowercase `e` exponent, including `.5` and `5.`, and unsigned `0x` hexadecimal.
- Options listed in `string`, and all their aliases, keep their values as text, and listing `_` there does the same for ordinary words.
- An option given more than once collects its values in an array in order, but a listed boolean option, or one whose current value is true or false, has its value replaced instead.
- A dot in an option name, alias or default name makes nested objects, so `--a.b 5` gives `{ a: { b: 5 } }`.
- An option with `__proto__` or `constructor` as a part of its name is ignored.
- Setting an option by any of its aliased names sets all of them.
- An option that is not given gets its default, unconverted, under all its aliased names.
- Options listed in `boolean` are false when they are not given and have no default, while other options are left out of the result.
- A default given only under an alias of a name listed in `boolean` has no effect.
- The first `--` anywhere is dropped, and all words after it are left unparsed and unconverted and added to the end of `_`.
- With the `--` option true, those words go into an array under the key `--` instead, which is empty if there are none.
- With `stopEarly`, everything after the first ordinary word goes into `_` unparsed and unconverted.
- `unknown` is called with the whole argument as typed, for each ordinary word and for each option not named in `string`, `boolean` or `alias`, once per such letter in a single-dash group.
- `unknown` is not called for words left unparsed after `--` or by `stopEarly`, nor for double-dash options without `=` when `boolean` is true, and having a default does not make an option known.
- If `unknown` returns false, the word or option is left out of the result along with any value it took, and otherwise it is kept as usual.
