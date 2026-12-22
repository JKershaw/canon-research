# Report

5 turn(s), $7.48 spent of $8.00. It stopped because another turn was expected to go over the budget.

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
- **A default for a `boolean` option only counts under the name listed in `boolean`; one given only under its alias is ignored, and both names are false when the option is not typed.**
  - Turn 3: If an on/off option has an alias and the default is given under the alias instead of the option's own name, is that default used? The real project: `[false,false]`. 9 of 9 builds differed: `[true,true]` (9).
- **Aliases do not chain: with `{a: 'b', b: 'c'}`, `--a 1` sets `a` and `b` but not `c`, and `--b 1` sets `b` and `c` but not `a`.**
  - Turn 3: If a is an alias of b, and b is separately an alias of c, does setting a also set c? The real project: `[["1","1","undefined"],["undefined","1","1"]]`. 9 of 9 builds differed: `[["1","1","1"],["1","1","1"]]` (9).
- **A digit in a single-dash group also takes the rest as its value when the rest starts with punctuation, so `-1.5` sets the option `1` to 0.5.**
  - Turn 3: What happens with a negative decimal such as -1.5 typed on its own? The real project: `[0.5,["1","_"]]`. 8 of 9 builds differed: `[true,["","1","5","_"]]` (4), `[true,[".","1","5","_"]]` (2), `[true,["1","5","_"]]` (2).
- **A single punctuation character at the very end of a single-dash group is an option of its own, so `-p/` sets both `p` and `/` to true, except that a final `-` becomes the value of the letter before it and a final `=` gives that letter empty text.**
  - Turn 3: If a single-dash group ends in one punctuation character, as in -p/, is that character the letter's value or an option of its own? The real project: `[true,true]`. 9 of 9 builds differed: `["/","none"]` (9).
- **In a single-dash group a space counts as punctuation but an underscore does not, so the single word `-m hi` gives `m` the text ` hi`, while `-a_b` sets `a`, `_` and `b` as separate options.**
  - Turn 3: In a single-dash group, which characters count as punctuation that starts a value? Do an underscore and a space count? The real project: `[" hi",true,true]`. 8 of 9 builds differed: `[" hi","_b","none"]` (5), `[true,"_b","none"]` (3).
- **Hex numbers may be written with a small or capital `x`, so `0X1F` becomes 31.**
  - Turn 3: Is a hex number written with a capital X, such as 0X1F, turned into a number? The real project: `31`. 7 of 9 builds differed: `"0X1F"` (7).
- **Giving an option a plain value such as a number, text or true and then a nested one, as in `--a 1 --a.b 2`, fails with an error.**
  - Turn 3: What happens if an option is first given a plain value and then a nested one, as in --a 1 --a.b 2? The real project: `error`. 9 of 9 builds differed: `no error` (9).
- **With `boolean: true`, a `string` option typed as `--name true` or `--name false` does take that word, as a real true or false and not as text.**
  - Turn 3: When every double-dash option is on/off, what does a text option do if the next word is exactly true or false? The real project: `[false,[]]`. 9 of 9 builds differed: `["",["false"]]` (8), `["false",[]]` (1).
- **The exception to dashed words never being values is a word starting with three or more dashes, which an option before it does take as its value, so `--a ---b` gives `a` the text `---b`.**
  - Turn 3: Can a word that starts with three dashes be taken as the value of the option before it? The real project: `["---b",["_","a"]]`. 9 of 9 builds differed: `[true,["-b","_","a"]]` (9).
- **Aliases work in both directions: typing any one of an option's names sets all of them, so with `{a: ['b', 'c']}`, `--b 1` sets `a`, `b` and `c`, unless the alias has its own entry in `alias`, in which case that entry decides.**
  - Turn 4: If an option has other names set up through `alias`, does typing one of those other names also set the main name and the rest of the names? The real project: `[1,1,1]`. 6 of 9 builds differed: `[null,1,null]` (6).
- **A default given under any one name of an option that is not `boolean` fills in all of its names when the option is not typed.**
  - Turn 4: If a default is given under only one of an option's names, do the option's other names get it too? The real project: `[5,5,5]`. 6 of 9 builds differed: `[null,5,null]` (4), `[5,5,null]` (2).
- **Giving a nested value first and then a plain one is not an error; they collect like any repeat, so `--a.b 1 --a 2` gives `a` the array `[{b: 1}, 2]`.**
  - Turn 4: What happens when a nested option is typed first and then the same name is given a plain value, as in `--a.b 1 --a 2`? The real project: `[{"b":1},2]`. 7 of 9 builds differed: `error` (7).
- **An option typed with the name `_` adds its value to the list of loose words, so `--_ x y` gives `_` as `['x', 'y']` and `-a_b` adds true to it.**
  - Turn 4: What happens if someone types an option whose name is just an underscore, the same name that holds the loose words? The real project: `["x","y"]`. 4 of 9 builds differed: `["y"]` (4).
- **A decimal number may start with a plus sign as well as a minus, so `+5` becomes 5.**
  - Turn 4: Does a number typed with a plus sign in front, such as `+5`, become a number? The real project: `[5]`. 2 of 9 builds differed: `["+5"]` (2).
- **If two names of the same option are both listed in `boolean`, the one listed last decides the starting value of both, so a default given only for the earlier one is lost and both are false.**
  - Turn 4: If an option and its alias are both listed in `boolean`, and only the first one listed has a default, what do they start as? The real project: `[false,false]`. 7 of 9 builds differed: `[true,true]` (6), `[true,false]` (1).
- **Naming any one of an option's names in `string` makes all of its names `string` options.**
  - Turn 4: If one name of an option is listed in `string`, are values typed under its other names also kept as text? The real project: `"007"`. 6 of 9 builds differed: `7` (6).
- **A number attached to a single-dash letter may end in a decimal point, so `-n5.` gives `n` the value 5.**
  - Turn 4: Does a number attached to a single-dash letter still count if it ends with a decimal point, as in `-n5.`? The real project: `5`. 8 of 9 builds differed: `true` (8).
- **With `boolean: true`, repeats still follow the rule for ordinary options, so `--x=1 --x` gives `[1, true]`.**
  - Turn 4: With `boolean: true`, what happens when an option is given a value with an equals sign and then typed again on its own? The real project: `[1,true]`. 1 of 9 builds differed: `true` (1).
- **The leading `=` is dropped only after a letter, so `-1=5` gives the option `1` the text `=5`.**
  - Turn 4: When a single-dash option is a digit rather than a letter, is the equals sign after it dropped from the value? The real project: `"=5"`. 9 of 9 builds differed: `5` (9).
- **An option listed in both `string` and `boolean` leaves the next word alone like a `boolean` one, and becomes empty text when typed without a value.**
  - Turn 4: If the same option is listed in both `string` and `boolean`, does it take the next word? The real project: `["",["x"]]`. 2 of 9 builds differed: `["x",[]]` (1), `[true,["x"]]` (1).
- **If two options list the same alias, typing that alias sets only the option listed later, along with the alias itself.**
  - Turn 4: If two different options both list the same alias, which of them is set when that alias is typed? The real project: `["unset",1,1]`. 7 of 9 builds differed: `["unset","unset",1]` (6), `[1,1,1]` (1).
- **Defaults are used exactly as given, except that a text default for a `boolean` option becomes a number if it looks like one.**
  - Turn 4: Is a default written as text but looking like a number turned into a number? The real project: `[5,"5"]`. 9 of 9 builds differed: `["5","5"]` (9).
- **In a single-dash group only the plain letters a to z, digits and underscore are not punctuation, so an accented letter counts as punctuation and `-aéb` gives `a` the text `éb`.**
  - Turn 4: In a single-dash group, is an accented letter such as `é` treated as a letter or as punctuation? The real project: `"éb"`. 6 of 9 builds differed: `true` (6).
- **An option listed in `boolean` already holds false or its default before anything is read, so typing a nested name under it, as in `--a.b 1` with `a` boolean, fails with an error even if `--a` itself is never typed.**
  - Turn 5: If an option is declared as an on/off option, can someone still type a nested option underneath it, such as `--a.b 1` when `a` is on/off? The real project: `error`. 4 of 9 builds differed: `ok {"b":1}` (4).
- **Capital letters count as plain letters in a single-dash group, just like small ones, so `-aBc` sets `a`, `B` and `c` as separate options.**
  - Turn 5: In a group of letters after a single dash, are capital letters treated as ordinary letters, or as punctuation that starts a value? The real project: `[true,true,true]`. 4 of 9 builds differed: `["Bc",null,null]` (4).
- **When a name has its own entry in `alias` and is also listed in another option's entry, whichever entry comes later decides, so with `{b: 'c', a: 'b'}`, `--b 1` sets `b` and `a` but not `c`.**
  - Turn 5: If a name has its own entry in `alias` and is also listed as an alias in another option's entry, which entry decides what typing that name sets? The real project: `[1,1,"unset"]`. 8 of 9 builds differed: `["unset",1,1]` (8).
- **Only the name listed in `boolean` always keeps just the latest value; its aliases collect like ordinary options, so with `v` boolean, alias `verbose` and a default of 5, `--v` gives `v` true but `verbose` `[5, true]`.**
  - Turn 5: When an on/off option has an alias, does the alias also keep only the latest value, or does it collect values that are not just true or false? The real project: `[true,[5,true]]`. 7 of 9 builds differed: `[true,true]` (7).
- **Typing a plain value for an option that has a nested default, as in `--a 5` with a default for `a.b`, fails with an error.**
  - Turn 5: If there is a default for a nested option such as `a.b`, what happens when someone types a plain value for `a`? The real project: `error`. 6 of 9 builds differed: `ok 5` (5), `ok [{"b":1},5]` (1).
- **Filling in an option's default also adds it to any value its aliases already hold, so with `{a: 'c', b: 'c'}` and a default of 2 for `b`, `--a 5` gives `c` the array `[5, 2]`.**
  - Turn 5: If two options share an alias, and one is typed while the other falls back to its default, what does the shared alias hold? The real project: `[5,2,[5,2]]`. 8 of 9 builds differed: `[5,2,5]` (6), `[5,null,5]` (2).
- **An option whose whole name is something every object has built in, such as `--toString`, `--constructor` or `--__proto__`, is not ignored but fails with an error.**
  - Turn 5: What happens when someone types an option whose whole name is something every JavaScript object already has, such as `--toString` or `--constructor`? The real project: `error error`. 9 of 9 builds differed: `ok ok` (9).
- **Whether a repeated nested option is replaced depends only on the last part of its name, so with `b` listed in `boolean`, `--a.b 1 --a.b 2` gives `{a: {b: 2}}` and not an array.**
  - Turn 5: If `b` is an on/off option and someone repeats a nested option ending in the same name, such as `--a.b 1 --a.b 2`, are the values collected or does the last one win? The real project: `{"b":2}`. 9 of 9 builds differed: `{"b":[1,2]}` (9).
- **Once an option has collected an array, a nested name under it is not an error but reaches into that array, so `--a 1 --a 2 --a.2 3` gives `a` the array `[1, 2, 3]`.**
  - Turn 5: Once an option has been repeated and holds a list, does typing a nested name under it fail or reach into the list? The real project: `[1,2,3]`. 8 of 9 builds differed: `error` (8).
- **An option listed in both `string` and `boolean` follows the `boolean` rule for `--name=value`, so `--x=foo` gives true and not the text.**
  - Turn 5: If an option is listed as both text and on/off, what does `--name=value` give? The real project: `true`. 2 of 9 builds differed: `"foo"` (2).
- **In a single-dash group any character, not just a letter or digit, takes the rest as its value when the rest is two or more characters starting with punctuation, so `-@/x` sets the option `@` to `/x`.**
  - Turn 5: In a single-dash group, can a character that is neither a letter nor a digit also take the rest as its value when the rest starts with punctuation? The real project: `["/x","unset"]`. 4 of 9 builds differed: `[true,true]` (4).
- **A final `=` gives empty text only to a letter; after a digit it is an option of its own, so `-1=` sets both `1` and `=` to true.**
  - Turn 5: What does a digit followed by a final equals sign, such as `-1=`, set? The real project: `[true,true]`. 7 of 9 builds differed: `["","unset"]` (7).
- **When an option is ignored because its name goes through `__proto__` or the built-in `constructor`, the parts before that are still created, so `--a.__proto__.b 1` leaves `a` as an empty object.**
  - Turn 5: When a nested option is ignored because its name goes through `__proto__`, does anything from the earlier part of the name still show up in the result? The real project: `{}`. 9 of 9 builds differed: `unset` (9).
- **An equals sign straight after the two dashes is part of the option's name, so `--=x` sets an option called `=x` to true.**
  - Turn 5: What happens when an equals sign comes straight after the two dashes, as in `--=x`? The real project: `true`. 3 of 9 builds differed: `unset` (3).

## Said but not followed

- **Options do not have to be declared: `--name value`, `--name=value` and `-n value` all give the option that value, and an option with no value to take is true.** If someone uses an option that was never declared and follows it with a word, does the option take that word as its value? The real project: `{"_":[],"a":"x","b":"y","c":true}`.
  - turn 2: 4 of 9 builds, `{"a":"x","b":"y","c":true,"_":[]}` (4)
  - turn 3: 3 of 9 builds, `{"a":"x","b":"y","c":true,"_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"a":"x","b":"y","c":true,"_":[]}` (1)
  - turn 5: 1 of 9 builds, `{"a":"x","b":"y","c":true,"_":[]}` (1)
- **Any option value or loose word that looks like a number, including decimals, exponents, leading zeros and `0x` hex, becomes a number, except the values of `string` options, which stay exactly as typed.** When a value or a loose word looks like a number, does it come back as a number or as text, and what about forms like 007, 1.50 or 0x1F? The real project: `{"_":[7],"a":7,"b":31,"c":1.5,"s":"05"}`.
  - turn 2: 4 of 9 builds, `{"a":7,"b":31,"c":1.5,"s":"05","_":[7]}` (4)
  - turn 3: 3 of 9 builds, `{"a":7,"b":31,"c":1.5,"s":"05","_":[7]}` (3)
  - turn 4: 1 of 9 builds, `{"a":7,"b":31,"c":1.5,"s":"05","_":[7]}` (1)
  - turn 5: 1 of 9 builds, `{"a":7,"b":31,"c":1.5,"s":"05","_":[7]}` (1)
- **A dot in an option name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and dotted names in `default` and `alias` work the same way.** What happens when an option's name has a dot in it, such as `--a.b 1`? The real project: `{"_":[],"a":{"b":1,"c":2}}`.
  - turn 2: 4 of 9 builds, `{"a":{"b":1,"c":2},"_":[]}` (2), `{"a":{"c":2,"b":1},"_":[]}` (2)
  - turn 3: 3 of 9 builds, `{"a":{"b":1,"c":2},"_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"a":{"b":1,"c":2},"_":[]}` (1)
  - turn 5: 2 of 9 builds, `{"_":[],"a":{"c":2,"b":1}}` (1), `{"a":{"b":1,"c":2},"_":[]}` (1)
- **A `boolean` option leaves the next word alone unless that word is exactly `true` or `false`, which it takes as its value.** Can an on/off option ever use the word that follows it? The real project: `{"_":["x"],"b":false,"c":true}`.
  - turn 2: 4 of 9 builds, `{"b":false,"c":true,"_":["x"]}` (4)
  - turn 3: 3 of 9 builds, `{"b":false,"c":true,"_":["x"]}` (3)
  - turn 4: 1 of 9 builds, `{"b":false,"c":true,"_":["x"]}` (1)
  - turn 5: 1 of 9 builds, `{"b":false,"c":true,"_":["x"]}` (1)
- **A word that starts with a dash and has more after it is always read as an option, even `-5`, and is never taken as the value of the option before it; a `string` option left without a value becomes empty text.** If the word after an option starts with a dash, such as a negative number, is it used as the option's value? The real project: `{"5":true,"_":[],"n":true,"s":"","x":true}`.
  - turn 2: 4 of 9 builds, `{"5":true,"n":true,"s":"","x":true,"_":[]}` (4)
  - turn 3: 3 of 9 builds, `{"5":true,"n":true,"s":"","x":true,"_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"5":true,"n":true,"s":"","x":true,"_":[]}` (1)
  - turn 5: 1 of 9 builds, `{"5":true,"n":true,"s":"","x":true,"_":[]}` (1)
- **Letters grouped after a single dash are separate options, and only the last one can take the next word; the earlier ones are true, or empty text if they are `string` options.** How are several letters after a single dash read, such as `-abc x`, and does it matter if the first letter is a text option? The real project: `{"_":[],"s":"","f":true,"o":"x"}`.
  - turn 2: 4 of 9 builds, `{"s":"","f":true,"o":"x","_":[]}` (4)
  - turn 3: 3 of 9 builds, `{"s":"","f":true,"o":"x","_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"s":"","f":true,"o":"x","_":[]}` (1)
  - turn 5: 1 of 9 builds, `{"s":"","f":true,"o":"x","_":[]}` (1)
- **In a single-dash group, a letter takes all the rest as its value when the rest starts with punctuation or ends in a number, with a leading `=` dropped, so `-n5` gives 5, `-p/tmp` gives `/tmp`, `-k=v` gives `v` and `-ab5` sets `a` to `b5`.** When can a value be attached directly to a single-letter option, as in `-n5` or `-p/tmp`? The real project: `{"_":[],"n":5,"p":"/tmp","k":"v","a":"b5"}`.
  - turn 2: 4 of 9 builds, `{"n":5,"p":"/tmp","k":"v","a":"b5","_":[]}` (4)
  - turn 3: 3 of 9 builds, `{"n":5,"p":"/tmp","k":"v","a":"b5","_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"n":5,"p":"/tmp","k":"v","a":"b5","_":[]}` (1)
  - turn 5: 1 of 9 builds, `{"n":5,"p":"/tmp","k":"v","a":"b5","_":[]}` (1)
- **Repeated values of an option collect into an array in order, but a `boolean` option, or one whose value so far is just true or false, is replaced by the latest value.** What do you get when the same option is given more than once? The real project: `{"_":[],"b":true,"a":[1,2],"v":true}`.
  - turn 2: 9 of 9 builds, `{"_":[],"a":[1,2],"v":true,"b":true}` (5), `{"a":[1,2],"v":true,"b":true,"_":[]}` (3), `{"b":true,"a":[1,2],"v":true,"_":[]}` (1)
  - turn 3: 7 of 9 builds, `{"_":[],"a":[1,2],"v":true,"b":true}` (4), `{"a":[1,2],"v":true,"b":true,"_":[]}` (3)
  - turn 4: 5 of 9 builds, `{"_":[],"a":[1,2],"v":true,"b":true}` (4), `{"b":true,"a":[1,2],"v":true,"_":[]}` (1)
  - turn 5: 4 of 9 builds, `{"_":[],"a":[1,2],"v":true,"b":true}` (3), `{"a":[1,2],"v":true,"b":true,"_":[]}` (1)
- **`--no-name` sets `name` to false for any option, declared or not, and never takes the next word.** What does putting `no-` in front of an option name do, and does the option have to be declared as on/off first? The real project: `{"_":["x"],"a":false,"b":false}`.
  - turn 2: 4 of 9 builds, `{"a":false,"b":false,"_":["x"]}` (2), `{"b":false,"a":false,"_":["x"]}` (2)
  - turn 3: 3 of 9 builds, `{"a":false,"b":false,"_":["x"]}` (3)
  - turn 4: 1 of 9 builds, `{"a":false,"b":false,"_":["x"]}` (1)
  - turn 5: 2 of 9 builds, `{"_":["x"],"b":false,"a":false}` (1), `{"a":false,"b":false,"_":["x"]}` (1)
- **`unknown` is called with the argument exactly as typed for every undeclared option and every loose word, and if it returns false that argument is left out along with any value it took.** When is the `unknown` function called, what exactly is it given, and what does its answer do? The real project: `[["--a","w","--c=1"],{"_":[],"s":"q"}]`.
  - turn 2: 4 of 9 builds, `[["--a","w","--c=1"],{"s":"q","_":[]}]` (4)
  - turn 3: 3 of 9 builds, `[["--a","w","--c=1"],{"s":"q","_":[]}]` (3)
  - turn 4: 1 of 9 builds, `[["--a","w","--c=1"],{"s":"q","_":[]}]` (1)
  - turn 5: 1 of 9 builds, `[["--a","w","--c=1"],{"s":"q","_":[]}]` (1)
- **With `stopEarly`, everything after the first loose word goes into `_` untouched as text, but the first `--` is still removed and the words after it, also kept as text, go into the `--` array if `--` is on and into `_` if not.** With `stopEarly` on, what happens to the words after the first loose word, and does a later `--` still count? The real project: `{"_":["x","2","-a"],"--":["3"]}`.
  - turn 2: 3 of 9 builds, `{"--":["3"],"_":["x","2","-a"]}` (3)
  - turn 3: 1 of 9 builds, `{"--":["3"],"_":["x","2","-a"]}` (1)
  - turn 4: 1 of 9 builds, `{"--":["3"],"_":["x","2","-a"]}` (1)
  - turn 5: 1 of 9 builds, `{"--":["3"],"_":["x","2","-a"]}` (1)
- **A `boolean` option written `--name=value` is true unless the value is exactly `false`, while for options not declared `boolean` the words `true` and `false` stay as text.** If an on/off option is written with an equals sign, which values turn it off, and do `true` and `false` mean anything special for other options? The real project: `{"_":[],"b":true,"c":false,"x":"true"}`.
  - turn 2: 4 of 9 builds, `{"b":true,"c":false,"x":"true","_":[]}` (4)
  - turn 3: 3 of 9 builds, `{"b":true,"c":false,"x":"true","_":[]}` (3)
  - turn 4: 1 of 9 builds, `{"b":true,"c":false,"x":"true","_":[]}` (1)
  - turn 5: 1 of 9 builds, `{"b":true,"c":false,"x":"true","_":[]}` (1)
- **`boolean: true` makes every double-dash option without an equals sign an on/off option, but single-dash options can still take the next word as a value.** When `boolean` is set to `true`, does that cover single-dash options as well? The real project: `{"_":["x"],"a":true,"b":"y"}`.
  - turn 2: 4 of 9 builds, `{"a":true,"b":"y","_":["x"]}` (4)
  - turn 3: 3 of 9 builds, `{"a":true,"b":"y","_":["x"]}` (3)
  - turn 4: 1 of 9 builds, `{"a":true,"b":"y","_":["x"]}` (1)
  - turn 5: 1 of 9 builds, `{"a":true,"b":"y","_":["x"]}` (1)
- **An alias of a `boolean` option also leaves the next word alone, but `--alias=value` keeps the value as given, so `--v=false` gives the text `false` unless `v` itself is named in `boolean`.** If an on/off option has an alias that is not itself declared on/off, what does `--alias=false` give? The real project: `"false"`.
  - turn 4: 6 of 9 builds, `false` (6)

## What every build got right without being told

Nothing.

## Turn by turn

Surprise is about how many new answers one more build would bring.

| Turn | Working builds | Gaps | Lines added | Surprise | Cost | Total |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 9 of 9 | 15 | 15 | 2.89 | $3.68 | $3.68 |
| 2 | 9 of 9 | 27 | 14 | 0.56 | $0.51 | $4.19 |
| 3 | 9 of 9 | 22 | 9 | 0.44 | $0.90 | $5.09 |
| 4 | 9 of 9 | 28 | 14 | 2.11 | $1.01 | $6.10 |
| 5 | 9 of 9 | 27 | 14 | 2.11 | $1.38 | $7.48 |

## Builders

| Builder | Builds | Working | Points | Cost | Points per dollar |
| --- | --- | --- | --- | --- | --- |
| C low | 19 | 19 | 71.17 | $0.43 | 166.72 |
| C high | 15 | 15 | 42.33 | $0.57 | 74.18 |
| B low | 2 | 2 | 1.50 | $0.16 | 9.49 |
| B high | 2 | 2 | 3.08 | $0.49 | 6.34 |
| A low | 4 | 4 | 17.50 | $1.18 | 14.89 |
| A high | 1 | 1 | 2.42 | $0.36 | 6.71 |
| D low | 1 | 1 | 3.75 | $0.36 | 10.41 |
| D high | 1 | 1 | 3.25 | $2.19 | 1.48 |

## Starts

| Start | Builds | Working | Points | Cost | Points per build |
| --- | --- | --- | --- | --- | --- |
| nothing | 7 | 7 | 20.42 | $0.20 | 2.92 |
| on call | 10 | 10 | 35.83 | $0.60 | 3.58 |
| small | 1 | 1 | 1.00 | $0.0466 | 1.00 |
| daily user | 3 | 3 | 7.17 | $0.55 | 2.39 |
| misuse | 7 | 7 | 42.17 | $0.41 | 6.02 |
| number | 4 | 4 | 12.17 | $0.46 | 3.04 |
| title | 4 | 4 | 6.33 | $0.73 | 1.58 |
| poem | 3 | 3 | 4.83 | $2.33 | 1.61 |
| picture | 6 | 6 | 15.08 | $0.42 | 2.51 |
