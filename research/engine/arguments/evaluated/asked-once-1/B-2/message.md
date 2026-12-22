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

- `--name=value` sets the option to everything after the first `=`, and `--no-name` sets it to false without taking the next word.
- `--name` takes the next word as its value, unless that word starts with one or two dashes followed by another character (so `-5` is never taken), or there is no next word.
- An option left without a value becomes true, or an empty string if it is a `string` option.
- A `boolean` option, or an alias of one, takes the next word only if it is exactly `true` or `false`, and becomes that boolean.
- For a `boolean` option written `--name=value`, only `false` gives false and any other value gives true, but an alias not itself listed in `boolean` keeps the value as typed.
- `boolean: true` makes every double-dash option without `=` behave as a boolean, but does not affect single-dash options or fill in false for missing ones.
- For options that are not boolean, the words `true` and `false` given as values stay strings.
- In a single-dash group such as `-abc`, each character is its own option, and the last one takes the next word by the same rules as `--name`, except that it never takes an empty string.
- Going through a single-dash group from the left, a letter directly followed by `=` takes what comes after the `=` as its value and ends the group.
- Otherwise, a letter takes the whole rest of the group as its value if that rest ends in a number, so `-n5` gives n the value 5 and `-abc5` gives a the value `bc5`.
- Otherwise, a character takes the whole rest as its value if the next character is not a letter, digit or underscore and is not the last in the group, so `-a/b/c` gives a the value `/b/c`.
- A group ending in `-` gives the character before it the value `-`.
- A negative number typed as a word is read as a single-dash group, while `-` alone is an ordinary word.
- Values and ordinary words that look like numbers become numbers, including signs, decimals, exponents with a lowercase `e`, and unsigned `0x` hex.
- Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
- An option given more than once collects its values in an array in order, except that a `boolean` option, or any option whose current value is true or false, has its value replaced.
- A dot in an option name, alias or default name makes nested objects, so `--a.b 5` gives `{a: {b: 5}}`.
- Names that would reach an object's prototype, such as `__proto__`, are ignored.
- Setting an option under any of its names sets it under all of its aliases too, and all the names in one alias entry are aliases of each other.
- Options listed in `boolean` are false when not given, but other options that are not given and have no default are absent.
- Defaults apply under all aliases when the option is not given and are not turned into numbers, but a default given only under an alias of a listed `boolean` option has no effect.
- The first `--` is dropped and ends parsing, and the words after it are added unchanged, as strings, to the end of `_`.
- With the `--` option true, the words after `--` go into a `--` array instead, which is always present even if empty.
- With `stopEarly`, everything after the first ordinary word, up to any `--`, goes into `_` unchanged as strings.
- `unknown` is called with the whole argument as typed for each ordinary word and for each option not named in `string`, `boolean` or `alias`, even if it has a default, and once per such character in a single-dash group.
- `unknown` is not called for double-dash options without `=` when `boolean` is true, nor for words after `--` or after a `stopEarly` stop.
- If `unknown` returns exactly false the word or option is left out of the result, though a next word the option took as its value is still used up.
