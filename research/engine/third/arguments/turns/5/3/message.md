You have run services like this for years, and it is you who gets woken at night when one goes wrong.

Build the module below. Return one complete JavaScript ES module in a single fenced code block, using only the language and Node.js built-ins. Where the definition leaves something open, choose what you think a good version of this would do.

# Command-line arguments

Turn the words typed after a command into an object that a program can use.

## Interface

`export default function parse(args, opts)` takes an array of strings and returns an object. Words that belong to no option go into its `_` array. `opts` can be missing, and so can any part of it.

- `string` and `boolean` each name one option or an array of options. `boolean` can also be `true` or `false`; neither is the name of an option, so neither adds anything to the result by itself, and `false` is the same as leaving `boolean` out.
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
