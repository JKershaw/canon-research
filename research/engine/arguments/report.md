# Report

2 turn(s), $4.19 spent of $8.00. It has not finished yet.

## What was added, and why

- **Options do not have to be declared: `--name value`, `--name=value` and `-n value` all give the option that value, and an option with no value to take is true.**
  - Turn 1: If someone uses an option that was never declared and follows it with a word, does the option take that word as its value? The real project: `{"_":[],"a":"x","b":"y","c":true}`. 1 of 9 builds differed: `{"a":true,"b":true,"c":true,"_":["x","y"]}` (1).
- **Any option value or loose word that looks like a number, including decimals, exponents, leading zeros and `0x` hex, becomes a number, except the values of `string` options, which stay exactly as typed.**
  - Turn 1: When a value or a loose word looks like a number, does it come back as a number or as text, and what about forms like 007, 1.50 or 0x1F? The real project: `{"_":[7],"a":7,"b":31,"c":1.5,"s":"05"}`. 6 of 9 builds differed: `{"_":["7"],"a":"007","b":"0x1F","c":"1.50","s":"05"}` (1), `{"_":["7"],"a":7,"b":"0x1F","c":1.5,"s":"05"}` (1), `{"_":["7"],"a":7,"b":31,"c":1.5,"s":"05"}` (1), `{"_":[7],"a":"007","b":"0x1F","c":"1.50","s":"05"}` (1), `{"_":[7],"s":"05","a":"007","b":31,"c":1.5}` (1), `{"a":true,"b":"0x1F","c":true,"s":"05","_":["7","007","1.50"]}` (1).
- **A dot in an option name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and dotted names in `default` and `alias` work the same way.**
  - Turn 1: What happens when an option's name has a dot in it, such as `--a.b 1`? The real project: `{"_":[],"a":{"b":1,"c":2}}`. 6 of 9 builds differed: `{"_":[],"a.b":1,"a.c":2}` (4), `{"_":[],"a.c":2,"a.b":1}` (1), `{"a.c":2,"a.b":true,"_":["1"]}` (1).
- **A `boolean` option leaves the next word alone unless that word is exactly `true` or `false`, which it takes as its value.**
  - Turn 1: Can an on/off option ever use the word that follows it? The real project: `{"_":["x"],"b":false,"c":true}`. 2 of 9 builds differed: `{"_":["false","x"],"b":true,"c":true}` (1), `{"b":true,"c":true,"_":["false","x"]}` (1).
- **A word that starts with a dash and has more after it is always read as an option, even `-5`, and is never taken as the value of the option before it; a `string` option left without a value becomes empty text.**
  - Turn 1: If the word after an option starts with a dash, such as a negative number, is it used as the option's value? The real project: `{"5":true,"_":[],"n":true,"s":"","x":true}`. 7 of 9 builds differed: `{"_":[],"n":-5,"s":"","x":true}` (4), `{"_":[],"n":-5,"s":"-x"}` (1), `{"_":[],"s":"","n":-5,"x":true}` (1), `{"n":true,"s":"","x":true,"_":["-5"]}` (1).
- **Letters grouped after a single dash are separate options, and only the last one can take the next word; the earlier ones are true, or empty text if they are `string` options.**
  - Turn 1: How are several letters after a single dash read, such as `-abc x`, and does it matter if the first letter is a text option? The real project: `{"_":[],"s":"","f":true,"o":"x"}`. 7 of 9 builds differed: `{"_":["x"],"s":"fo"}` (6), `{"s":"fo","_":["x"]}` (1).
- **In a single-dash group, a letter takes all the rest as its value when the rest starts with punctuation or ends in a number, with a leading `=` dropped, so `-n5` gives 5, `-p/tmp` gives `/tmp`, `-k=v` gives `v` and `-ab5` sets `a` to `b5`.**
  - Turn 1: When can a value be attached directly to a single-letter option, as in `-n5` or `-p/tmp`? The real project: `{"_":[],"n":5,"p":"/tmp","k":"v","a":"b5"}`. 7 of 9 builds differed: `{"_":[],"n":5,"p":"/tmp","k":"v","a":true,"b":5}` (6), `{"5":[true,true],"n":true,"p":[true,true],"/":true,"t":true,"m":true,"k":"v","a":true,"b":true,"_":[]}` (1).
- **Repeated values of an option collect into an array in order, but a `boolean` option, or one whose value so far is just true or false, is replaced by the latest value.**
  - Turn 1: What do you get when the same option is given more than once? The real project: `{"_":[],"b":true,"a":[1,2],"v":true}`. 6 of 9 builds differed: `{"_":[],"a":[1,2],"v":true,"b":true}` (3), `{"_":[],"a":[1,2],"v":[true,true],"b":[true,true]}` (2), `{"b":[true,true],"a":[true,true],"v":[true,true],"_":["1","2"]}` (1).
- **`--no-name` sets `name` to false for any option, declared or not, and never takes the next word.**
  - Turn 1: What does putting `no-` in front of an option name do, and does the option have to be declared as on/off first? The real project: `{"_":["x"],"a":false,"b":false}`. 2 of 9 builds differed: `{"_":["x"],"b":false,"a":false}` (1), `{"b":false,"no-a":true,"_":["x"]}` (1).
- **`unknown` is called with the argument exactly as typed for every undeclared option and every loose word, and if it returns false that argument is left out along with any value it took.**
  - Turn 1: When is the `unknown` function called, what exactly is it given, and what does its answer do? The real project: `[["--a","w","--c=1"],{"_":[],"s":"q"}]`. 3 of 9 builds differed: `[["--a","--c=1"],{"_":["x","w"],"s":"q"}]` (2), `[["--a","--c"],{"s":"q","_":["x","w"]}]` (1).
- **With `stopEarly`, everything after the first loose word goes into `_` untouched as text, but the first `--` is still removed and the words after it, also kept as text, go into the `--` array if `--` is on and into `_` if not.**
  - Turn 1: With `stopEarly` on, what happens to the words after the first loose word, and does a later `--` still count? The real project: `{"_":["x","2","-a"],"--":["3"]}`. 6 of 9 builds differed: `{"_":["x","2","-a","--","3"],"--":[]}` (6).
- **A `boolean` option written `--name=value` is true unless the value is exactly `false`, while for options not declared `boolean` the words `true` and `false` stay as text.**
  - Turn 1: If an on/off option is written with an equals sign, which values turn it off, and do `true` and `false` mean anything special for other options? The real project: `{"_":[],"b":true,"c":false,"x":"true"}`. 5 of 9 builds differed: `{"_":[],"b":false,"c":false,"x":"true"}` (2), `{"_":[],"b":false,"c":false,"x":true}` (1), `{"_":[],"b":true,"c":false,"x":true}` (1), `{"b":false,"c":false,"x":"true","_":[]}` (1).
- **`boolean: true` makes every double-dash option without an equals sign an on/off option, but single-dash options can still take the next word as a value.**
  - Turn 1: When `boolean` is set to `true`, does that cover single-dash options as well? The real project: `{"_":["x"],"a":true,"b":"y"}`. 5 of 9 builds differed: `{"_":["x","y"],"a":true,"b":true}` (4), `{"a":true,"b":true,"_":["x","y"]}` (1).
- **Only being named in `string`, `boolean` or `alias` makes an option known; one that only has a `default` is still passed to `unknown`.**
  - Turn 1: Does giving an option a default value count as declaring it, so that `unknown` is not called for it? The real project: `["--d"]`. 8 of 9 builds differed: `[]` (8).
- **Options whose names go through `__proto__` or the built-in `constructor` are ignored, so typed arguments can never alter objects elsewhere in the program.**
  - Turn 1: Could someone typing a specially chosen option name, such as `--__proto__.x 1`, change things in the rest of the program? The real project: `[["_","ok"],[false,false]]`. 8 of 9 builds differed: `[["_","__proto__.zz","constructor.prototype.yy","ok"],[false,false]]` (6), `[["_","constructor","ok"],[false,false]]` (2).
- **A `boolean` option that is not typed and has no default is still in the result as false, under its aliases too.**
  - Turn 2: If an option is declared as on/off but the user never types it and it has no default, what does the result show for it? The real project: `false,false`. 5 of 9 builds differed: `undefined,undefined` (5).
- **Words after the first `--` are always kept as text and never passed to `unknown`, with or without `stopEarly`.**
  - Turn 2: When early stopping is off, are words after a bare `--` still turned into numbers or shown to the `unknown` function? The real project: `[["5","x"],[]]`. 2 of 9 builds differed: `[[5,"x"],["5","x"]]` (1), `[[5,"x"],[]]` (1).
- **Naming `_` in `string` keeps all loose words as text, even ones that look like numbers.**
  - Turn 2: Is there a way to stop loose words that look like numbers from being turned into numbers? The real project: `["5","007"]`. 9 of 9 builds differed: `[5,7]` (9).
- **For a single-dash group, `unknown` is called once for each undeclared letter, each time with the whole group as typed, and only the letters it rejects are left out.**
  - Turn 2: When several undeclared letters are grouped after one dash, such as `-abc`, how often is the `unknown` function called and what is it given? The real project: `[["-abc","-abc"],true,true,true]`. 5 of 9 builds differed: `[["-a","-c"],true,true,true]` (4), `[["-abc"],true,null,true]` (1).
- **A single-dash option with a value attached takes that value even if it is a `boolean` option, so `-v=false` gives the text `false` and `-v5` gives 5.**
  - Turn 2: If an on/off option is typed with a single dash and a value attached, such as `-v=false` or `-v5`, does it become true or false, or does it keep that value? The real project: `["false",5]`. 9 of 9 builds differed: `[false,true]` (9).
- **Only letters can take the digits that follow them as a value, so `-10` sets the options `1` and `0` to true.**
  - Turn 2: What happens when someone types a negative number with several digits, such as `-10`? The real project: `[true,true]`. 9 of 9 builds differed: `[0,null]` (9).
- **`--no-name` follows the usual rule for repeats, so after an ordinary value the false is collected alongside it, and `--x 1 --no-x` gives `[1, false]`.**
  - Turn 2: If an option already has an ordinary value and `--no-name` is typed later for it, does false replace the value or get added to it? The real project: `[1,false]`. 5 of 9 builds differed: `false` (5).
- **With `boolean: true`, every double-dash option without an equals sign counts as known and is not passed to `unknown`.**
  - Turn 2: When every double-dash option is made on/off with `boolean: true`, is the `unknown` function still called for those options? The real project: `["--y=1"]`. 9 of 9 builds differed: `["--x","--y=1"]` (9).
- **`--no-color` always sets `color` to false, even if an option called `no-color` is declared.**
  - Turn 2: If a program declares an option whose own name starts with `no-`, such as `no-color`, what does typing `--no-color` do? The real project: `[false,false]`. 7 of 9 builds differed: `[false,null]` (4), `["unset",true]` (3).
- **An alias of a `boolean` option also leaves the next word alone, but `--alias=value` keeps the value as given, so `--v=false` gives the text `false` unless `v` itself is named in `boolean`.**
  - Turn 2: If an on/off option has an alias that is not itself declared on/off, what does `--alias=false` give? The real project: `"false"`. 9 of 9 builds differed: `false` (9).
- **A double-dash option takes an empty next word as its value, but a single-dash option does not, so it becomes true and the empty word goes into `_`.**
  - Turn 2: What happens when the word after an option is empty text, such as `-n ""` or `--name ""`? The real project: `[true,[""],"",[]]`. 9 of 9 builds differed: `["",[],"",[]]` (9).
- **Exponents count only with a small `e` and hex only without a sign, so `1E5` and `-0x10` stay as text.**
  - Turn 2: Do numbers written with a capital E, such as `1E5`, or hex numbers with a sign, such as `-0x10`, become numbers? The real project: `["1E5","-0x10"]`. 9 of 9 builds differed: `[100000,-16]` (5), `[100000,"-0x10"]` (4).
- **With `stopEarly`, the first loose word stops option reading even if `unknown` rejects it and it is left out.**
  - Turn 2: With early stopping on, if the `unknown` function rejects the first loose word, does reading of options still stop there? The real project: `[["--b"],true]`. 1 of 9 builds differed: `[[],false]` (1).
- **With `boolean: true`, even a `string` option typed as `--name word` does not take the word; it becomes empty text and needs an equals sign to get a value.**
  - Turn 2: If `boolean: true` is set and an option is also declared as `string`, does `--name word` take the word as its value? The real project: `["",["word"]]`. 9 of 9 builds differed: `["word",[]]` (7), `[true,["word"]]` (2).

## Said but not followed

- **Options do not have to be declared: `--name value`, `--name=value` and `-n value` all give the option that value, and an option with no value to take is true.** If someone uses an option that was never declared and follows it with a word, does the option take that word as its value? The real project: `{"_":[],"a":"x","b":"y","c":true}`.
  - turn 2: 4 of 9 builds, `{"a":"x","b":"y","c":true,"_":[]}` (4)
- **Any option value or loose word that looks like a number, including decimals, exponents, leading zeros and `0x` hex, becomes a number, except the values of `string` options, which stay exactly as typed.** When a value or a loose word looks like a number, does it come back as a number or as text, and what about forms like 007, 1.50 or 0x1F? The real project: `{"_":[7],"a":7,"b":31,"c":1.5,"s":"05"}`.
  - turn 2: 4 of 9 builds, `{"a":7,"b":31,"c":1.5,"s":"05","_":[7]}` (4)
- **A dot in an option name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and dotted names in `default` and `alias` work the same way.** What happens when an option's name has a dot in it, such as `--a.b 1`? The real project: `{"_":[],"a":{"b":1,"c":2}}`.
  - turn 2: 4 of 9 builds, `{"a":{"b":1,"c":2},"_":[]}` (2), `{"a":{"c":2,"b":1},"_":[]}` (2)
- **A `boolean` option leaves the next word alone unless that word is exactly `true` or `false`, which it takes as its value.** Can an on/off option ever use the word that follows it? The real project: `{"_":["x"],"b":false,"c":true}`.
  - turn 2: 4 of 9 builds, `{"b":false,"c":true,"_":["x"]}` (4)
- **A word that starts with a dash and has more after it is always read as an option, even `-5`, and is never taken as the value of the option before it; a `string` option left without a value becomes empty text.** If the word after an option starts with a dash, such as a negative number, is it used as the option's value? The real project: `{"5":true,"_":[],"n":true,"s":"","x":true}`.
  - turn 2: 4 of 9 builds, `{"5":true,"n":true,"s":"","x":true,"_":[]}` (4)
- **Letters grouped after a single dash are separate options, and only the last one can take the next word; the earlier ones are true, or empty text if they are `string` options.** How are several letters after a single dash read, such as `-abc x`, and does it matter if the first letter is a text option? The real project: `{"_":[],"s":"","f":true,"o":"x"}`.
  - turn 2: 4 of 9 builds, `{"s":"","f":true,"o":"x","_":[]}` (4)
- **In a single-dash group, a letter takes all the rest as its value when the rest starts with punctuation or ends in a number, with a leading `=` dropped, so `-n5` gives 5, `-p/tmp` gives `/tmp`, `-k=v` gives `v` and `-ab5` sets `a` to `b5`.** When can a value be attached directly to a single-letter option, as in `-n5` or `-p/tmp`? The real project: `{"_":[],"n":5,"p":"/tmp","k":"v","a":"b5"}`.
  - turn 2: 4 of 9 builds, `{"n":5,"p":"/tmp","k":"v","a":"b5","_":[]}` (4)
- **Repeated values of an option collect into an array in order, but a `boolean` option, or one whose value so far is just true or false, is replaced by the latest value.** What do you get when the same option is given more than once? The real project: `{"_":[],"b":true,"a":[1,2],"v":true}`.
  - turn 2: 9 of 9 builds, `{"_":[],"a":[1,2],"v":true,"b":true}` (5), `{"a":[1,2],"v":true,"b":true,"_":[]}` (3), `{"b":true,"a":[1,2],"v":true,"_":[]}` (1)
- **`--no-name` sets `name` to false for any option, declared or not, and never takes the next word.** What does putting `no-` in front of an option name do, and does the option have to be declared as on/off first? The real project: `{"_":["x"],"a":false,"b":false}`.
  - turn 2: 4 of 9 builds, `{"a":false,"b":false,"_":["x"]}` (2), `{"b":false,"a":false,"_":["x"]}` (2)
- **`unknown` is called with the argument exactly as typed for every undeclared option and every loose word, and if it returns false that argument is left out along with any value it took.** When is the `unknown` function called, what exactly is it given, and what does its answer do? The real project: `[["--a","w","--c=1"],{"_":[],"s":"q"}]`.
  - turn 2: 4 of 9 builds, `[["--a","w","--c=1"],{"s":"q","_":[]}]` (4)
- **With `stopEarly`, everything after the first loose word goes into `_` untouched as text, but the first `--` is still removed and the words after it, also kept as text, go into the `--` array if `--` is on and into `_` if not.** With `stopEarly` on, what happens to the words after the first loose word, and does a later `--` still count? The real project: `{"_":["x","2","-a"],"--":["3"]}`.
  - turn 2: 3 of 9 builds, `{"--":["3"],"_":["x","2","-a"]}` (3)
- **A `boolean` option written `--name=value` is true unless the value is exactly `false`, while for options not declared `boolean` the words `true` and `false` stay as text.** If an on/off option is written with an equals sign, which values turn it off, and do `true` and `false` mean anything special for other options? The real project: `{"_":[],"b":true,"c":false,"x":"true"}`.
  - turn 2: 4 of 9 builds, `{"b":true,"c":false,"x":"true","_":[]}` (4)
- **`boolean: true` makes every double-dash option without an equals sign an on/off option, but single-dash options can still take the next word as a value.** When `boolean` is set to `true`, does that cover single-dash options as well? The real project: `{"_":["x"],"a":true,"b":"y"}`.
  - turn 2: 4 of 9 builds, `{"a":true,"b":"y","_":["x"]}` (4)

## What every build got right without being told

Nothing.

## Turn by turn

Surprise is about how many new answers one more build would bring.

| Turn | Working builds | Gaps | Lines added | Surprise | Cost | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 9 of 9 | 15 | 15 | 2.89 | $3.68 | $3.68 |
| 2 | 9 of 9 | 27 | 14 | 0.56 | $0.51 | $4.19 |

## Builders

| Builder | Builds | Working | Points | Cost | Points per dollar |
| --- | --- | --- | --- | --- | --- |
| C low | 7 | 7 | 22.17 | $0.0964 | 230.03 |
| C high | 5 | 5 | 24.33 | $0.14 | 169.45 |
| B low | 1 | 1 | 1.00 | $0.0466 | 21.45 |
| B high | 1 | 1 | 2.00 | $0.16 | 12.89 |
| A low | 1 | 1 | 5.08 | $0.23 | 21.96 |
| A high | 1 | 1 | 2.42 | $0.36 | 6.71 |
| D low | 1 | 1 | 3.75 | $0.36 | 10.41 |
| D high | 1 | 1 | 3.25 | $2.19 | 1.48 |

## Starts

| Start | Builds | Working | Points | Cost | Points per build |
| --- | --- | --- | --- | --- | --- |
| nothing | 2 | 2 | 11.92 | $0.0325 | 5.96 |
| on call | 4 | 4 | 22.00 | $0.0816 | 5.50 |
| small | 1 | 1 | 1.00 | $0.0466 | 1.00 |
| daily user | 1 | 1 | 2.00 | $0.16 | 2.00 |
| misuse | 3 | 3 | 10.83 | $0.29 | 3.61 |
| number | 1 | 1 | 2.42 | $0.36 | 2.42 |
| title | 2 | 2 | 4.75 | $0.38 | 2.38 |
| poem | 2 | 2 | 4.33 | $2.22 | 2.17 |
| picture | 2 | 2 | 4.75 | $0.0211 | 2.38 |
