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
- A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean, even if the option is also a `string` option.
- `boolean: true` makes every `--name` without `=` behave as a boolean, but does not affect single-dash options and sets nothing to false in advance.
- `-abc` sets `a`, `b` and `c` as separate options, where only the last can take the next word, by the same rules as `--name` except that an empty word is never taken.
- Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true), and even for a `boolean` option this value is never turned into true or false (`-b=` gives an empty string and `-b=false` the text `false`).
- Any character in a group also takes the rest as its value when the rest is just `-`, or is longer than one character and starts with something other than a letter, digit or underscore (`-a/b`).
- A lone `-` is an ordinary word.
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
- An option counts as a `string` option if it is listed in `string` or if setting a listed option also sets it, even when setting it does not set the listed one back, and its values are never turned into numbers; only the name typed decides this, and every other name it sets gets the same value, while listing `_` in `string` keeps ordinary words as text.
- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the part of the name after its last dot (or the whole name if it has no dot) is itself listed in `boolean`, or the current value is true or false, the new value replaces the old one.
- Dots in an option name make nested objects, so `--a.b 5` gives `{a: {b: 5}}`, and this also applies to names in `alias` and `default`.
- An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, always throws an error and is never passed to `unknown`, so `unknown` cannot reject it first.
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
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given, but if the part right after `a` is `__proto__` or `constructor` nothing is set and nothing is thrown.
- A name listed as its own alias receives every value twice, including its default, as if the option had been given twice (a default of 0 gives `[0, 0]`).
- Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and `--_` or `-_` then replaces that value instead of adding to it, while any ordinary word that would be added throws an error unless `_` holds an array at that point.
- Setting a dotted name such as `a.b`, including from a default or an alias, when `a` already holds an array does not throw: the value becomes a property `b` of the array itself, and the array's items stay as they were.
- A default that is an array is used itself, not copied, so an option and its aliases share that one array, and a value added to it under one name appears under all of them and in the `default` object that was passed in.
- A name repeated within one `alias` list is set once per repeat when another name in that entry is given, but only once when it is given itself.
