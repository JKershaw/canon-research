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

- Options do not have to be declared: `--name value`, `--name=value` and `-n value` all give the option that value, and an option with no value to take is true.
- Any option value or loose word that looks like a number, including decimals, exponents, leading zeros and `0x` hex, becomes a number, except the values of `string` options, which stay exactly as typed.
- A dot in an option name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and dotted names in `default` and `alias` work the same way.
- A `boolean` option leaves the next word alone unless that word is exactly `true` or `false`, which it takes as its value.
- A word that starts with a dash and has more after it is always read as an option, even `-5`, and is never taken as the value of the option before it; a `string` option left without a value becomes empty text.
- Letters grouped after a single dash are separate options, and only the last one can take the next word; the earlier ones are true, or empty text if they are `string` options.
- In a single-dash group, a letter takes all the rest as its value when the rest starts with punctuation or ends in a number, with a leading `=` dropped, so `-n5` gives 5, `-p/tmp` gives `/tmp`, `-k=v` gives `v` and `-ab5` sets `a` to `b5`.
- Repeated values of an option collect into an array in order, but a `boolean` option, or one whose value so far is just true or false, is replaced by the latest value.
- `--no-name` sets `name` to false for any option, declared or not, and never takes the next word.
- `unknown` is called with the argument exactly as typed for every undeclared option and every loose word, and if it returns false that argument is left out along with any value it took.
- With `stopEarly`, everything after the first loose word goes into `_` untouched as text, but the first `--` is still removed and the words after it, also kept as text, go into the `--` array if `--` is on and into `_` if not.
- A `boolean` option written `--name=value` is true unless the value is exactly `false`, while for options not declared `boolean` the words `true` and `false` stay as text.
- `boolean: true` makes every double-dash option without an equals sign an on/off option, but single-dash options can still take the next word as a value.
- Only being named in `string`, `boolean` or `alias` makes an option known; one that only has a `default` is still passed to `unknown`.
- Options whose names go through `__proto__` or the built-in `constructor` are ignored, so typed arguments can never alter objects elsewhere in the program.
- A `boolean` option that is not typed and has no default is still in the result as false, under its aliases too.
- Words after the first `--` are always kept as text and never passed to `unknown`, with or without `stopEarly`.
- Naming `_` in `string` keeps all loose words as text, even ones that look like numbers.
- For a single-dash group, `unknown` is called once for each undeclared letter, each time with the whole group as typed, and only the letters it rejects are left out.
- A single-dash option with a value attached takes that value even if it is a `boolean` option, so `-v=false` gives the text `false` and `-v5` gives 5.
- Only letters can take the digits that follow them as a value, so `-10` sets the options `1` and `0` to true.
- `--no-name` follows the usual rule for repeats, so after an ordinary value the false is collected alongside it, and `--x 1 --no-x` gives `[1, false]`.
- With `boolean: true`, every double-dash option without an equals sign counts as known and is not passed to `unknown`.
- `--no-color` always sets `color` to false, even if an option called `no-color` is declared.
- An alias of a `boolean` option also leaves the next word alone, but `--alias=value` keeps the value as given, so `--v=false` gives the text `false` unless `v` itself is named in `boolean`.
- A double-dash option takes an empty next word as its value, but a single-dash option does not, so it becomes true and the empty word goes into `_`.
- Exponents count only with a small `e` and hex only without a sign, so `1E5` and `-0x10` stay as text.
- With `stopEarly`, the first loose word stops option reading even if `unknown` rejects it and it is left out.
- With `boolean: true`, even a `string` option typed as `--name word` does not take the word; it becomes empty text and needs an equals sign to get a value.
- A default for a `boolean` option only counts under the name listed in `boolean`; one given only under its alias is ignored, and both names are false when the option is not typed.
- Aliases do not chain: with `{a: 'b', b: 'c'}`, `--a 1` sets `a` and `b` but not `c`, and `--b 1` sets `b` and `c` but not `a`.
- A digit in a single-dash group also takes the rest as its value when the rest starts with punctuation, so `-1.5` sets the option `1` to 0.5.
- A single punctuation character at the very end of a single-dash group is an option of its own, so `-p/` sets both `p` and `/` to true, except that a final `-` becomes the value of the letter before it and a final `=` gives that letter empty text.
- In a single-dash group a space counts as punctuation but an underscore does not, so the single word `-m hi` gives `m` the text ` hi`, while `-a_b` sets `a`, `_` and `b` as separate options.
- Hex numbers may be written with a small or capital `x`, so `0X1F` becomes 31.
- Giving an option a plain value such as a number, text or true and then a nested one, as in `--a 1 --a.b 2`, fails with an error.
- With `boolean: true`, a `string` option typed as `--name true` or `--name false` does take that word, as a real true or false and not as text.
- The exception to dashed words never being values is a word starting with three or more dashes, which an option before it does take as its value, so `--a ---b` gives `a` the text `---b`.
- Aliases work in both directions: typing any one of an option's names sets all of them, so with `{a: ['b', 'c']}`, `--b 1` sets `a`, `b` and `c`, unless the alias has its own entry in `alias`, in which case that entry decides.
- A default given under any one name of an option that is not `boolean` fills in all of its names when the option is not typed.
- Giving a nested value first and then a plain one is not an error; they collect like any repeat, so `--a.b 1 --a 2` gives `a` the array `[{b: 1}, 2]`.
- An option typed with the name `_` adds its value to the list of loose words, so `--_ x y` gives `_` as `['x', 'y']` and `-a_b` adds true to it.
- A decimal number may start with a plus sign as well as a minus, so `+5` becomes 5.
- If two names of the same option are both listed in `boolean`, the one listed last decides the starting value of both, so a default given only for the earlier one is lost and both are false.
- Naming any one of an option's names in `string` makes all of its names `string` options.
- A number attached to a single-dash letter may end in a decimal point, so `-n5.` gives `n` the value 5.
- With `boolean: true`, repeats still follow the rule for ordinary options, so `--x=1 --x` gives `[1, true]`.
- The leading `=` is dropped only after a letter, so `-1=5` gives the option `1` the text `=5`.
- An option listed in both `string` and `boolean` leaves the next word alone like a `boolean` one, and becomes empty text when typed without a value.
- If two options list the same alias, typing that alias sets only the option listed later, along with the alias itself.
- Defaults are used exactly as given, except that a text default for a `boolean` option becomes a number if it looks like one.
- In a single-dash group only the plain letters a to z, digits and underscore are not punctuation, so an accented letter counts as punctuation and `-aéb` gives `a` the text `éb`.
- An option listed in `boolean` already holds false or its default before anything is read, so typing a nested name under it, as in `--a.b 1` with `a` boolean, fails with an error even if `--a` itself is never typed.
- Capital letters count as plain letters in a single-dash group, just like small ones, so `-aBc` sets `a`, `B` and `c` as separate options.
- When a name has its own entry in `alias` and is also listed in another option's entry, whichever entry comes later decides, so with `{b: 'c', a: 'b'}`, `--b 1` sets `b` and `a` but not `c`.
- Only the name listed in `boolean` always keeps just the latest value; its aliases collect like ordinary options, so with `v` boolean, alias `verbose` and a default of 5, `--v` gives `v` true but `verbose` `[5, true]`.
- Typing a plain value for an option that has a nested default, as in `--a 5` with a default for `a.b`, fails with an error.
- Filling in an option's default also adds it to any value its aliases already hold, so with `{a: 'c', b: 'c'}` and a default of 2 for `b`, `--a 5` gives `c` the array `[5, 2]`.
- An option whose whole name is something every object has built in, such as `--toString`, `--constructor` or `--__proto__`, is not ignored but fails with an error.
- Whether a repeated nested option is replaced depends only on the last part of its name, so with `b` listed in `boolean`, `--a.b 1 --a.b 2` gives `{a: {b: 2}}` and not an array.
- Once an option has collected an array, a nested name under it is not an error but reaches into that array, so `--a 1 --a 2 --a.2 3` gives `a` the array `[1, 2, 3]`.
- An option listed in both `string` and `boolean` follows the `boolean` rule for `--name=value`, so `--x=foo` gives true and not the text.
- In a single-dash group any character, not just a letter or digit, takes the rest as its value when the rest is two or more characters starting with punctuation, so `-@/x` sets the option `@` to `/x`.
- A final `=` gives empty text only to a letter; after a digit it is an option of its own, so `-1=` sets both `1` and `=` to true.
- When an option is ignored because its name goes through `__proto__` or the built-in `constructor`, the parts before that are still created, so `--a.__proto__.b 1` leaves `a` as an empty object.
- An equals sign straight after the two dashes is part of the option's name, so `--=x` sets an option called `=x` to true.
