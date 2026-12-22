# Engine report

Still running, or interrupted.

## How close the builds are

Each figure is the share of visits on which a working build differs from the real project: the average, then the worst. Close enough means no more than 2% for both users.

| Turn | Builds that work | Ordinary | Unusual | Lines changed | Spent |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 of 3 | 1.8% / 4.6% | 40.3% / 43.2% | 8 | $0.6847 |
| 2 | 3 of 3 | 0.4% / 1.1% | 16.0% / 20.3% | 6 | $1.1608 |
| 3 | 3 of 3 | 0.0% / 0.0% | 7.2% / 9.0% | 7 | $1.7080 |
| 4 | 3 of 3 | 0.0% / 0.0% | 4.1% / 5.9% | 9 | $2.4675 |
| 5 | 3 of 3 | 0.0% / 0.0% | 0.4% / 0.6% | 0 | $2.6863 |
| 6 (proof) | 10 of 10 | 0.6% / 4.7% | 5.4% / 9.7% | 6 | $3.1703 |

## What was added

- Turn 1: `unknown` is called for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, always with the whole argument as typed, such as `--name=value` or `-n=5`, so a single-dash group such as `-ab` is passed whole as `-ab` once for each such letter it sets.
  - In place of: `unknown` is called with the whole argument as typed, such as `--name=value`, for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, and once per such letter in a single-dash group.
  - Shown by example 1
  - Shown by example 3
  - Shown by example 5
- Turn 1: With `stopEarly`, parsing stops at the first ordinary word and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - In place of: With `stopEarly`, parsing stops at the first ordinary word, and everything after it goes into `_` as unchanged strings.
  - Shown by example 2
  - Shown by example 4
  - Shown by example 6
- Turn 1: An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - In place of: An option with `__proto__` or `constructor` as a part of its dotted name is ignored.
  - Shown by example 17
- Turn 1: An argument that starts with `--=` and has another `=` later in it throws an error.
  - Shown by example 18
- Turn 1: Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
  - In place of: Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned `0x` hex.
  - Shown by example 19
- Turn 1: `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by a character that is not a dash, so `-5` is not taken but a lone `-` and any word starting with three dashes are.
  - In place of: `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by something else, so `-5` is not taken but a lone `-` is.
  - Shown by example 20
- Turn 1: An option named `_` (`--_` or `-_`) adds its value to the `_` array along with the ordinary words.
  - Shown by example 21
  - Shown by example 22
  - Shown by example 24
- Turn 1: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error.
  - Shown by example 23
- Turn 2: With `stopEarly`, the first ordinary word is still handled as usual, including being turned into a number and passed to `unknown`, and then, even if `unknown` rejects it, parsing stops and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - In place of: With `stopEarly`, parsing stops at the first ordinary word and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - Shown by example 1
  - Shown by example 2
  - Shown by example 3
- Turn 2: Names in one `alias` entry all set each other, but entries that share a name are not joined into a bigger group: setting a name sets only the other names in the last entry that mentions it.
  - In place of: All names joined by an alias are equal, and setting any of them sets them all in the result.
  - Shown by example 13
  - Shown by example 18
- Turn 2: A name listed as its own alias receives every value twice, as if the option had been given twice.
  - Shown by example 12
  - Shown by example 15
- Turn 2: Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true).
  - In place of: Reading a single-dash group from left to right, a letter takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`).
  - Shown by example 14
  - Shown by example 17
  - Shown by example 20
- Turn 2: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once collects its values in an array in order, but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Shown by example 21
  - Shown by example 24
- Turn 2: Any other default is filled in unchanged, for the option and its aliases, only if the result has nothing under that name yet, so a default for `a` is not used when `--a.b` was given, while options with no default are absent.
  - In place of: Other defaults are filled in unchanged for options that were not given, and for their aliases, while options with no default are absent.
  - Shown by example 16
- Turn 3: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the name is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Shown by example 1
  - Shown by example 20
  - Shown by example 21
- Turn 3: Each option listed in `boolean`, along with its aliases, starts out as false before any argument is read, or as the value `default` has under the listed name, which is turned into a number if it looks like one, even as the only item in an array (`[5]` becomes 5), unless it is also a `string` option; a default under only its alias is ignored.
  - In place of: Each option listed in `boolean`, along with its aliases, is false when not given, unless `default` has a value under the listed name; a default under only its alias is ignored.
  - Shown by example 16
- Turn 3: Any other default is filled in unchanged only if the result has nothing under the listed name yet, so a default for `a` is not used when `--a.b` was given, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options with no default are absent.
  - In place of: Any other default is filled in unchanged, for the option and its aliases, only if the result has nothing under that name yet, so a default for `a` is not used when `--a.b` was given, while options with no default are absent.
  - Shown by example 4
  - Shown by example 13
- Turn 3: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given.
  - In place of: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error.
  - Shown by example 2
  - Shown by example 5
  - Shown by example 7
- Turn 3: Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and any ordinary word that would then be added to it throws an error unless that default is an array.
  - Shown by example 6
  - Shown by example 10
  - Shown by example 19
- Turn 3: A name listed as its own alias receives every value twice, including its default, as if the option had been given twice (a default of 0 gives `[0, 0]`).
  - In place of: A name listed as its own alias receives every value twice, as if the option had been given twice.
  - Shown by example 3
  - Shown by example 12
  - Shown by example 15
- Turn 3: An option with no value is true, or an empty string if it is a `string` option, even one also listed in `boolean`.
  - In place of: An option with no value is true, or an empty string if it is a `string` option.
  - Shown by example 14
  - Shown by example 24
- Turn 4: An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - In place of: An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - Shown by example 1
  - Shown by example 4
  - Shown by example 10
- Turn 4: Setting a dotted name such as `a.b`, including from a default or an alias, when `a` already holds an array does not throw: the value becomes a property `b` of the array itself, and the array's items stay as they were.
  - Shown by example 2
  - Shown by example 8
  - Shown by example 11
- Turn 4: `--no-name` sets `name` to false, but `--no-` with nothing after it is an ordinary option named `no-`.
  - In place of: `--no-name` sets `name` to false.
  - Shown by example 3
  - Shown by example 6
- Turn 4: An argument that starts with `--=` is an ordinary option without a value attached, named by everything after the two dashes including the `=`, but it throws an error if it has another `=` later in it.
  - In place of: An argument that starts with `--=` and has another `=` later in it throws an error.
  - Shown by example 5
- Turn 4: A default that is an array is used itself, not copied, so an option and its aliases share that one array, and a value added to it under one name appears under all of them and in the `default` object that was passed in.
  - Shown by example 7
  - Shown by example 16
- Turn 4: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the part of the name after its last dot (or the whole name if it has no dot) is itself listed in `boolean`, or the current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the name is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Shown by example 13
- Turn 4: Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true), and even for a `boolean` option this value is never turned into true or false (`-b=` gives an empty string and `-b=false` the text `false`).
  - In place of: Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true).
  - Shown by example 14
  - Shown by example 23
- Turn 4: After all arguments are read, any default, even one already used as the starting value of a `boolean` option, is filled in unchanged if the result has nothing under the listed name, so a default for `a` is not used when `--a.b` was given, but one for `a.b` is used when `a` holds an array without its own property `b`, whatever its items contain, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options that are not `boolean` and have no default are absent.
  - In place of: Any other default is filled in unchanged only if the result has nothing under the listed name yet, so a default for `a` is not used when `--a.b` was given, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options with no default are absent.
  - Shown by example 19
- Turn 4: Each option listed in `boolean`, along with its aliases, starts out before any argument is read as false, or as the value `default` has under the listed name, while a default under only its alias is ignored; unless it is also a `string` option, a starting value that looks like a number becomes one, as does an array whose only item looks like a number (`[5]` becomes 5), but any other array stays an array.
  - In place of: Each option listed in `boolean`, along with its aliases, starts out as false before any argument is read, or as the value `default` has under the listed name, which is turned into a number if it looks like one, even as the only item in an array (`[5]` becomes 5), unless it is also a `string` option; a default under only its alias is ignored.
  - Shown by example 21
- Turn 6: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given, but if the part right after `a` is `__proto__` or `constructor` nothing is set and nothing is thrown.
  - In place of: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given.
  - Shown by example 17, unusual: parse(["--a.__proto__.polluted","--foo=é"], {"boolean":"a","stopEarly":true})
- Turn 6: A name repeated within one `alias` list is set once per repeat when another name in that entry is given, but only once when it is given itself.
  - Shown by example 18, unusual: parse(["--foo=null"], {"string":["bar","_"],"boolean":"foo.bar","alias":{"a":["foo.bar","a"],"foo.bar":["foo","foo"]},"default":{"bar":"5"}})
- Turn 6: Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and `--_` or `-_` then replaces that value instead of adding to it, while any ordinary word that would be added throws an error unless `_` holds an array at that point.
  - In place of: Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and any ordinary word that would then be added to it throws an error unless that default is an array.
  - Shown by example 20, unusual: with one shared options object, parse(["--_"], {"boolean":"_"}) then parse(["-a.5","-nn=1e999"], {"boolean":"_"})
- Turn 6: A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean, even if the option is also a `string` option.
  - In place of: A `boolean` option or any alias of one takes the next word only if it is exactly `true` or `false`, and the value is then a real boolean.
  - Shown by example 21, unusual: parse(["-bb","-a","false"], {"string":"a","boolean":["a","b","c","bar"],"--":false})
- Turn 6: An option counts as a `string` option if it is listed in `string` or if setting a listed option also sets it, even when setting it does not set the listed one back, and its values are never turned into numbers; only the name typed decides this, and every other name it sets gets the same value, while listing `_` in `string` keeps ordinary words as text.
  - In place of: Values of `string` options and their aliases are never turned into numbers, and listing `_` in `string` does the same for ordinary words.
  - Shown by example 22, unusual: parse(["-b5.","-b","-c","007"], {"string":"foo","alias":{"foo":["c","c"],"a":["bar","c"]}})
  - Shown by example 24, unusual: parse(["--foo=","-c-","-a=Infinity","-a1b"], {"string":["c","bar","_"],"boolean":"foo","alias":{"c":"b","b":"long-name"}})
- Turn 6: An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, always throws an error and is never passed to `unknown`, so `unknown` cannot reject it first.
  - In place of: An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - Shown by example 23, unusual: parse(["--b","-x","--b","--toString=0","--a"], {"alias":{"foo":"b"}} plus unknown: a function that returns false for anything starting with - and true otherwise)

## Offered to you

Only unusual use showed these, so they were not made. Add any that you care about to the description.

Nothing.

## What it cost

$3.1703 of a budget of $4.0000: $0.4177 to get ready, $1.8505 for builds and $0.9021 for explaining.

## Builders

| Builder | Builds | Cost | Points | Points per dollar |
| --- | --- | --- | --- | --- |
| C low | 17 | $0.4544 | 696.0 | 1531.6 |
| C high | 3 | $0.1066 | 179.0 | 1678.5 |
| B low | 2 | $0.2209 | 141.0 | 638.4 |
| B high | 1 | $0.2757 | 43.0 | 155.9 |
| A low | 1 | $0.3233 | 35.0 | 108.3 |
| A high | 1 | $0.4695 | 32.0 | 68.2 |

## Starts

| Start | Builds | Points | Points per build |
| --- | --- | --- | --- |
| nothing | 6 | 393.0 | 65.5 |
| on call | 3 | 166.0 | 55.3 |
| small | 3 | 205.2 | 68.4 |
| daily user | 2 | 53.9 | 26.9 |
| misuse | 3 | 153.9 | 51.3 |
| number | 2 | 68.5 | 34.2 |
| title | 2 | 35.2 | 17.6 |
| poem | 2 | 26.2 | 13.1 |
| picture | 2 | 24.2 | 12.1 |
