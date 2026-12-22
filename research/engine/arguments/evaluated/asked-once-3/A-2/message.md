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

- An option is written `--name value`, `--name=value` (split at the first `=`), `-n value` or with a value attached as in `-n5`; a lone `-` is an ordinary word.
- An option takes the next word as its value unless that word starts with one or two dashes followed by another character, so `-5` is never taken as a value but `-` is.
- An empty next word is taken as a value by a double-dash option but not by a single-dash one.
- An option with no value is `true`, or an empty string if it is declared `string`.
- `--no-name` sets `name` to `false` and never takes a value.
- In a single-dash word each character is its own option (even digits, so `-5` sets option `5`), and only the last one can take the next word.
- Reading a single-dash word from the left, a letter takes everything after it as its value if that remainder ends in a number, so `-n5` gives `n` 5 and `-ab5` gives `a` the text `b5`.
- Also in a single-dash word, a letter followed by `=` takes what comes after the `=`, and any character followed by other punctuation takes the rest including that punctuation (`-a/x` gives `/x`), except that a final punctuation mark other than `-` or `=` is an option itself.
- A value attached to a single-dash option is used even if the option is boolean, and `-b=false` gives the text `false`.
- Values and ordinary words that look entirely like a number become numbers: decimals with an optional sign, a leading or trailing dot or a lowercase `e` exponent, and unsigned `0x` hex.
- Values of `string` options always stay text, and putting `_` in `string` keeps the ordinary words as text.
- The words `true` and `false` stay text when they are values of options that are not boolean.
- A boolean option, or an alias of one, takes the next word only if it is exactly `true` or `false`, which becomes a real boolean.
- `--name=value` for a declared boolean gives `false` for `false` and `true` for anything else, but if only its alias is declared, or under `boolean: true`, the value is treated as for a non-boolean option.
- `boolean: true` makes every double-dash option without `=` boolean, and does not affect single-dash options.
- Declared booleans that are not given are `false` in the result, while other options that are not given and have no default are absent.
- A repeated option collects its values into an array in order, except that a declared boolean keeps only the last value and an earlier `true` or `false` is replaced rather than collected.
- All aliases of an option appear in the result with the same value, and declaring any one of them `string` makes them all `string`.
- A default is used unconverted, for the option and all its aliases, only when the option is not given.
- A default for a declared boolean must be under the declared name, because one under an alias is ignored.
- Dots in an option or default name make nested objects, so `--a.b 1` gives `{a: {b: 1}}`.
- An option with `__proto__` or `constructor` as any part of its name is ignored.
- The first `--` ends the options and is never itself a value or part of the result.
- Words after `--` are kept as text and added to the end of `_`, or, if the `--` option is true, put instead in an array under `--` that is always present.
- With `stopEarly`, everything after the first ordinary word goes into `_` untouched as text, though `--` still works as above.
- `unknown` is called with the whole word as typed for each ordinary word and for each option not named in `string`, `boolean` or `alias` (having a default does not count), once per option in a single-dash group.
- If `unknown` returns exactly `false` the word or option is left out, along with any value the option took, and any other result keeps it.
- `unknown` is not called for words after `--`, for words after the one where `stopEarly` stops, or for options made boolean by `boolean: true`.
