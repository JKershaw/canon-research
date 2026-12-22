You have run services like this for years, and it is you who gets woken at night when one goes wrong.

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
