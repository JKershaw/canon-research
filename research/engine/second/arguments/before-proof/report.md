# Report

Settled: every working build in the last turn differs on no more than 2% of tries.

## How close the builds are

The share of tries on which a build differs from the real project.

| Turn | Builds that work | Ordinary use | Unusual use | Spent so far |
| --- | --- | --- | --- | --- |
| 1 | 3 of 3 | 0% to 4.6% | 36.6% to 43.2% | $0.68 |
| 2 | 3 of 3 | 0% to 1.1% | 11.3% to 20.3% | $1.16 |
| 3 | 3 of 3 | 0% | 4.5% to 9% | $1.71 |
| 4 | 3 of 3 | 0% | 1.6% to 5.9% | $2.47 |
| 5 | 3 of 3 | 0% | 0.2% to 0.6% | $2.69 |

## What was added

### Turn 1

- `unknown` is called for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, always with the whole argument as typed, such as `--name=value` or `-n=5`, so a single-dash group such as `-ab` is passed whole as `-ab` once for each such letter it sets.
  - In place of: `unknown` is called with the whole argument as typed, such as `--name=value`, for each ordinary word that is parsed and each option not named in `string`, `boolean` or `alias`, and once per such letter in a single-dash group.
  - Seen when (ordinary): parse(["-c=2.5","-v"], {"string":"name"} plus unknown: a function that returns false for everything). Real: result {"_":[]}; unknown was given ["-c=2.5","-v"]. Builds: saw: result {"_":[]}; unknown was given ["-c","-v"]
  - Seen when (ordinary): parse(["test","-p","8080","--no-watch","-fh"], {"--":true} plus unknown: a function that returns false for everything). Real: result {"--":[],"_":[]}; unknown was given ["test","-p","--no-watch","-fh","-fh"]. Builds: saw: result {"--":[],"_":[]}; unknown was given ["test","-p","--no-watch","-f","-h"]
  - Seen when (ordinary): parse(["-vw","-f","--"], {"string":["name","output","tag"]} plus unknown: a function that returns false for everything). Real: result {"_":[]}; unknown was given ["-vw","-vw","-f"]. Builds: saw: result {"_":[]}; unknown was given ["-v","-w","-f"]
- With `stopEarly`, parsing stops at the first ordinary word and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - In place of: With `stopEarly`, parsing stops at the first ordinary word, and everything after it goes into `_` as unchanged strings.
  - Seen when (ordinary): parse(["README.md","README.md","-p","3000","-n","alice","--","-x"], {"boolean":["verbose","help","force","watch"],"string":["name","output","_"],"default":{"name":"world"},"stopEarly":true}). Real: result {"_":["README.md","README.md","-p","3000","-n","alice","-x"],"force":false,"help":false,"name":"world","verbose":false,"watch":false}. Builds: saw: result {"_":["README.md","README.md","-p","3000","-n","alice","--","-x"],"force":false,"help":false,"name":"world","verbose":false,"watch":false}
  - Seen when (ordinary): parse(["README.md","--","file.txt"], {"alias":{"help":"h","force":"f","watch":"w","output":["o","out"],"tag":"t","port":"p"},"stopEarly":true,"--":true} plus unknown: a function that returns false for [cut short]. Real: result {"--":["file.txt"],"_":[]}; unknown was given ["README.md"]. Builds: saw: result {"--":[],"_":["--","file.txt"]}; unknown was given ["README.md"]
  - Seen when (ordinary): parse(["--port","8080","test","--","-x"], {"string":["name","output","tag"],"alias":{"h":"help","watch":"w"},"stopEarly":true,"--":true} plus unknown: a function that returns false for anything starti [cut short]. Real: result {"--":["-x"],"_":["test"]}; unknown was given ["--port","test"]. Builds: saw: result {"--":[],"_":["test","--","-x"]}; unknown was given ["--port","test"]
- An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - In place of: An option with `__proto__` or `constructor` as a part of its dotted name is ignored.
  - Seen when (unusual): parse(["--__proto__"]). Real: an error. Builds: saw: result {"_":[]}
- An argument that starts with `--=` and has another `=` later in it throws an error.
  - Seen when (unusual): parse(["--=="], {"--":true}). Real: an error. Builds: saw: result {"":"=","--":[],"_":[]} / saw: result {"--":[],"_":[]} / saw: result {"--":[],"=":"","_":[]}
- Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned hex starting with `0x` or `0X` with digits in either case.
  - In place of: Option values and ordinary words that look like numbers become numbers, including signs, decimals such as `.5` and `5.`, exponents with a lowercase `e`, and unsigned `0x` hex.
  - Seen when (unusual): parse(["-bc","-cn=0XfF"], {}). Real: result {"_":[],"b":true,"c":true,"n":255}. Builds: saw: result {"_":[],"b":true,"c":true,"n":"0XfF"}
- `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by a character that is not a dash, so `-5` is not taken but a lone `-` and any word starting with three dashes are.
  - In place of: `--name` takes the next word as its value, unless there is none or that word is one or two dashes followed by something else, so `-5` is not taken but a lone `-` is.
  - Seen when (unusual): parse(["-bc","---","--b=1e-2"]). Real: result {"_":[],"b":0.01,"c":"---"}. Builds: saw: result {"-":true,"_":[],"b":0.01,"c":true}
- An option named `_` (`--_` or `-_`) adds its value to the `_` array along with the ordinary words.
  - Seen when (unusual): parse(["--_","false","----a"]). Real: result {"--a":true,"_":["false"]}. Builds: saw: result {"--a":true,"_":[]}
  - Seen when (unusual): parse(["-ac","-x","--.a","-_"]). Real: result {"":{"a":true},"_":[true],"a":true,"c":true,"x":true}. Builds: saw: result {"":{"a":true},"_":[],"a":true,"c":true,"x":true}
  - Seen when (unusual): parse(["--5","NaN","--_","true","-bb=+5"]). Real: result {"5":"NaN","_":["true"],"b":"b=+5"}. Builds: saw: result {"5":"NaN","_":[],"b":"b=+5"}
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error.
  - Seen when (unusual): parse(["--5=+5","-a","--no-a.b","--b=-x"]). Real: an error. Builds: saw: result {"5":5,"_":[],"a":{"b":false},"b":"-x"}

### Turn 2

- With `stopEarly`, the first ordinary word is still handled as usual, including being turned into a number and passed to `unknown`, and then, even if `unknown` rejects it, parsing stops and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - In place of: With `stopEarly`, parsing stops at the first ordinary word and everything after it goes into `_` as unchanged strings, except that the first `--` is still dropped and the words after it still go where they would without `stopEarly`.
  - Seen when (ordinary): parse(["42","--colour","red","--db.port=3306","--watch","false"], {"boolean":"verbose","stopEarly":true,"--":true}). Real: result {"--":[],"_":[42,"--colour","red","--db.port=3306","--watch","false"],"verbose":false}. Builds: saw: result {"--":[],"_":["42","--colour","red","--db.port=3306","--watch","false"],"verbose":false}
  - Seen when (ordinary): parse(["--help","42"], {"boolean":"help","default":{"verbose":true,"watch":false,"count":1,"db.host":"localhost"},"stopEarly":true}). Real: result {"_":[42],"count":1,"db":{"host":"localhost"},"help":true,"verbose":true,"watch":false}. Builds: saw: result {"_":["42"],"count":1,"db":{"host":"localhost"},"help":true,"verbose":true,"watch":false}
  - Seen when (ordinary): parse(["--help","3.0","--colour","red","--db.host","db.example.com","-vp","3000"], {"boolean":["verbose","help","force","watch"],"stopEarly":true,"--":true}). Real: result {"--":[],"_":[3,"--colour","red","--db.host","db.example.com","-vp","3000"],"force":false,"help":true,"verbose":false,"watch":false}. Builds: saw: result {"--":[],"_":["3.0","--colour","red","--db.host","db.example.com","-vp","3000"],"force":false,"help":true,"verbose":false,"watch":false}
- Names in one `alias` entry all set each other, but entries that share a name are not joined into a bigger group: setting a name sets only the other names in the last entry that mentions it.
  - In place of: All names joined by an alias are equal, and setting any of them sets them all in the result.
  - Seen when (unusual): parse(["-bc"], {"boolean":"a","alias":{"c":["n","b"],"foo":"n"}}). Real: result {"_":[],"a":false,"b":true,"c":true,"n":true}. Builds: saw: result {"_":[],"a":false,"b":true,"c":true,"foo":true,"n":true}
  - Seen when (unusual): parse(["-an","1e999"], {"string":["b","foo.bar"],"alias":{"c":"c.d","a":"c"}}). Real: result {"_":[],"a":true,"c":true,"n":"number Infinity"}. Builds: saw: an error
- A name listed as its own alias receives every value twice, as if the option had been given twice.
  - Seen when (unusual): parse(["-a","true","-a-5","--a","-aw"], {"alias":{"a":"a"}}). Real: result {"_":[],"a":["true","true",-5,-5,true,true,true,true],"w":true}. Builds: saw: result {"_":[],"a":["true",-5,true,true],"w":true}
  - Seen when (unusual): parse(["-c=x=y","--.a","--foo"], {"boolean":"a","alias":{"c":"c","bar":"a"}}). Real: result {"":{"a":true},"_":[],"a":false,"bar":false,"c":["x=y","x=y"],"foo":true}. Builds: saw: result {"":{"a":true},"_":[],"a":false,"bar":false,"c":"x=y","foo":true}
- Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true).
  - In place of: Reading a single-dash group from left to right, a letter takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`).
  - Seen when (unusual): parse(["-12","-b","true","--no-a","--foo","-nc","v"]). Real: result {"1":true,"2":true,"_":[],"a":false,"b":"true","c":"v","foo":true,"n":true}. Builds: saw: result {"1":2,"_":[],"a":false,"b":"true","c":"v","foo":true,"n":true}
  - Seen when (unusual): parse(["-aa","v","--a","-0x10","-a==b","--b=5."], {"--":true}). Real: result {"0":true,"--":[],"_":[],"a":["v",true,"=b"],"b":5,"x":10}. Builds: saw: result {"0":"x10","--":[],"_":[],"a":["v",true,"=b"],"b":5}
  - Seen when (unusual): parse(["-0x10"], {"alias":{"c":"foo"},"stopEarly":true,"--":true}). Real: result {"0":true,"--":[],"_":[],"x":10}. Builds: saw: result {"0":"x10","--":[],"_":[]}
- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once collects its values in an array in order, but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Seen when (unusual): parse(["--foo.bar"], {"alias":{"foo.bar":["long-name","foo"]},"stopEarly":true}). Real: result {"_":[],"foo":[{"bar":true},true],"long-name":true}. Builds: saw: result {"_":[],"foo":true,"long-name":true}
  - Seen when (unusual): parse(["--b=NaN"], {"boolean":"foo.bar","alias":{"c":["foo.bar","foo"]},"--":false}). Real: result {"_":[],"b":"NaN","c":false,"foo":[{"bar":false},false]}. Builds: saw: result {"_":[],"b":"NaN","c":false,"foo":false}
- Any other default is filled in unchanged, for the option and its aliases, only if the result has nothing under that name yet, so a default for `a` is not used when `--a.b` was given, while options with no default are absent.
  - In place of: Other defaults are filled in unchanged for options that were not given, and for their aliases, while options with no default are absent.
  - Seen when (unusual): parse(["-nc-2.5","007","--foo.bar"], {"default":{"no-a":null,"foo":[]}}). Real: result {"_":[7],"foo":{"bar":true},"n":"c-2.5","no-a":null}. Builds: saw: result {"_":[7],"foo":[],"n":"c-2.5","no-a":null}

### Turn 3

- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the name is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), but if it is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Seen when (unusual): parse(["--b=NaN"], {"boolean":"foo.bar","alias":{"c":["foo.bar","foo"]},"--":false}). Real: result {"_":[],"b":"NaN","c":false,"foo":[{"bar":false},false]}. Builds: saw: result {"_":[],"b":"NaN","c":false,"foo":{"bar":false}}
  - Seen when (unusual): parse(["-n","-n"], {"boolean":["a","bar","foo.bar"],"alias":{"foo":"n","b":"c.d"},"default":{"a":"","b":{"baz":1}}}). Real: result {"_":[],"a":"","b":{"baz":1},"bar":false,"c":{"d":{"baz":1}},"foo":[{"bar":false},true,true],"n":true}. Builds: saw: an error
  - Seen when (unusual): parse(["--b","--foo","-a","1e999","--x-y"], {"boolean":["foo.bar"],"alias":{"a":"c.d"},"default":{"c":"5","foo.bar":5}}). Real: result {"_":[],"a":"number Infinity","b":true,"c":{"d":"number Infinity"},"foo":[{"bar":5},true],"x-y":true}. Builds: saw: an error
- Each option listed in `boolean`, along with its aliases, starts out as false before any argument is read, or as the value `default` has under the listed name, which is turned into a number if it looks like one, even as the only item in an array (`[5]` becomes 5), unless it is also a `string` option; a default under only its alias is ignored.
  - In place of: Each option listed in `boolean`, along with its aliases, is false when not given, unless `default` has a value under the listed name; a default under only its alias is ignored.
  - Seen when (unusual): parse(["--c=-x","-c","true"], {"boolean":["a","b","bar","foo.bar"],"default":{"foo.bar":[5],"c":[1,2]},"stopEarly":true}). Real: result {"_":[],"a":false,"b":false,"bar":false,"c":["-x","true"],"foo":{"bar":5}}. Builds: saw: result {"_":[],"a":false,"b":false,"bar":false,"c":["-x","true"],"foo":{"bar":[5]}}
- Any other default is filled in unchanged only if the result has nothing under the listed name yet, so a default for `a` is not used when `--a.b` was given, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options with no default are absent.
  - In place of: Any other default is filled in unchanged, for the option and its aliases, only if the result has nothing under that name yet, so a default for `a` is not used when `--a.b` was given, while options with no default are absent.
  - Seen when (unusual): parse(["--b","-2.5"], {"boolean":true,"alias":{"a":["n","bar"]},"default":{"a.b":[5],"n":0}}). Real: result {"2":0.5,"_":[],"a":[{"b":[5]},0],"b":true,"bar":0,"n":0}. Builds: saw: result {"2":0.5,"_":[],"a":{"b":[5]},"b":true,"bar":0,"n":0}
  - Seen when (unusual): parse(["--foo.bar","+5"], {"boolean":true,"alias":{"foo.bar":["n","a"],"foo":"bar"},"default":{"a":true,"bar":"text"}}). Real: result {"_":[5],"a":true,"bar":"text","foo":[{"bar":true},"text"],"n":true}. Builds: saw: result {"_":[5],"a":true,"bar":"text","foo":{"bar":true},"n":true}
- Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error, even if `a` only holds the false or default it starts with as a `boolean` option, so listing `a` and then `a.b` in `boolean` throws even when neither is given.
  - In place of: Setting a dotted name such as `a.b` when `a` already holds true, false, a number or text throws an error.
  - Seen when (unusual): parse(["--foo","true","--no-a","1e999","true"], {"boolean":"c","alias":{"a":["n","c.d"]}}). Real: an error. Builds: saw: result {"_":["number Infinity","true"],"a":false,"c":{"d":false},"foo":"true","n":false}
  - Seen when (unusual): parse(["-ac","NaN"], {"boolean":["foo","foo.bar"],"alias":{"b":["foo.bar","c"]},"--":true}). Real: an error. Builds: saw: result {"--":[],"_":["NaN"],"a":true,"b":true,"c":true,"foo":{"bar":true}}
  - Seen when (unusual): parse(["--b=line\nbreak","-cbInfinity"], {"boolean":["foo","foo.bar"],"default":{"foo.bar":[]}}). Real: an error. Builds: saw: result {"I":true,"_":[],"b":["line\nbreak",true],"c":true,"f":true,"foo":{"bar":[]},"i":true,"n":true,"t":true,"y":true}
- Listing `_` in `boolean` replaces the `_` array with false, or with the default for `_`, and any ordinary word that would then be added to it throws an error unless that default is an array.
  - Seen when (unusual): parse(["-a","false","--bar","--no-a"], {"boolean":"_","default":{"_":"text"},"stopEarly":true}). Real: result {"_":"text","a":["false",false],"bar":true}. Builds: saw: result {"_":[],"a":["false",false],"bar":true}
  - Seen when (unusual): parse(["-b0xg"], {"boolean":"_","default":{"n":{"baz":1}},"--":true} plus unknown: a function that always returns true). Real: result {"0":true,"--":[],"_":false,"b":true,"g":true,"n":{"baz":1},"x":true}; unknown was given ["-b0xg","-b0xg","-b0xg","-b0xg"]. Builds: saw: result {"0":true,"--":[],"_":[],"b":true,"g":true,"n":{"baz":1},"x":true}; unknown was given ["-b0xg","-b0xg","-b0xg","-b0xg"]
  - Seen when (unusual): parse(["","-a-","--bar","true"], {"string":["foo","foo.bar"],"boolean":"_","alias":{"foo":"n"},"default":{"b":0},"--":true}). Real: an error. Builds: saw: result {"--":[],"_":[""],"a":"-","b":0,"bar":"true"}
- A name listed as its own alias receives every value twice, including its default, as if the option had been given twice (a default of 0 gives `[0, 0]`).
  - In place of: A name listed as its own alias receives every value twice, as if the option had been given twice.
  - Seen when (unusual): parse(["--no-foo.bar"], {"boolean":true,"alias":{"a":"a"},"default":{"a":0,"a.b":"text"}}). Real: result {"_":[],"a":[0,0],"foo":{"bar":false}}. Builds: saw: an error
  - Seen when (unusual): parse(["--no-a=false"], {"alias":{"b":["long-name","b"],"a":"a"},"default":{"a":"","foo.bar":""}}). Real: result {"_":[],"a":["",""],"foo":{"bar":""},"no-a":"false"}. Builds: saw: result {"_":[],"a":"","foo":{"bar":""},"no-a":"false"}
  - Seen when (unusual): parse(["-a","line\nbreak"], {"string":"a","alias":{"b":["b","c"],"foo":"c"},"default":{"b":{"baz":1}},"--":true}). Real: result {"--":[],"_":[],"a":"line\nbreak","b":[{"baz":1},{"baz":1}],"c":{"baz":1}}. Builds: saw: result {"--":[],"_":[],"a":"line\nbreak","b":{"baz":1},"c":{"baz":1}}
- An option with no value is true, or an empty string if it is a `string` option, even one also listed in `boolean`.
  - In place of: An option with no value is true, or an empty string if it is a `string` option.
  - Seen when (unusual): parse(["--c","1e999","--a.b","-","-nbline\nbreak"], {"string":["a","b","c","foo.bar"],"boolean":["b","c"]}). Real: result {"_":["number Infinity"],"a":{"b":"-"},"b":"","c":"","e":"\nbreak","i":true,"l":true,"n":true}. Builds: saw: result {"_":["number Infinity"],"a":{"b":"-"},"b":"","c":true,"e":"\nbreak","i":true,"l":true,"n":true}
  - Seen when (unusual): parse(["--bar"], {"string":["a","c","bar","_"],"boolean":["c","bar","foo.bar"],"default":{"bar":5,"n":[1,2],"foo":"5"}}). Real: result {"_":[],"bar":"","c":false,"foo":{"bar":false},"n":[1,2]}. Builds: saw: result {"_":[],"bar":true,"c":false,"foo":{"bar":false},"n":[1,2]}

### Turn 4

- An option with `__proto__` or `constructor` as one part of a longer dotted name sets no value, but the parts before it are still created as empty objects if they are missing (`--x.__proto__.y` gives `{x: {}}`), while an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - In place of: An option with `__proto__` or `constructor` as one part of a longer dotted name is ignored, but an option whose whole name is `__proto__`, `constructor` or another name built into every object, such as `toString`, throws an error.
  - Seen when (unusual): parse(["--foo=-2.5","--a.__proto__.polluted","false","-0x10","null"], {"alias":{"b":"a","foo.bar":"b"},"stopEarly":true,"--":true}). Real: result {"0":true,"--":[],"_":["null"],"a":{},"foo":-2.5,"x":10}. Builds: saw: result {"0":true,"--":[],"_":["null"],"foo":-2.5,"x":10}
  - Seen when (unusual): parse(["--no-a.constructor.prototype.polluted","-na=1.2.3"], {"string":[],"alias":{"c":"long-name","foo.bar":"foo"},"stopEarly":false}). Real: result {"_":[],"a":{},"n":"a=1.2.3"}. Builds: saw: result {"_":[],"n":"a=1.2.3"}
  - Seen when (unusual): parse(["--b","true","--a.__proto__.polluted"], {"string":["c","foo","foo.bar","_"],"boolean":true,"alias":{"b":"n","foo.bar":"foo"},"stopEarly":true}). Real: result {"_":[],"a":{},"b":true,"n":true}. Builds: saw: result {"_":[],"b":true,"n":true}
- Setting a dotted name such as `a.b`, including from a default or an alias, when `a` already holds an array does not throw: the value becomes a property `b` of the array itself, and the array's items stay as they were.
  - Seen when (unusual): parse(["--no-foo.bar"], {"boolean":true,"alias":{"a":"a"},"default":{"a":0,"a.b":"text"}}). Real: result {"_":[],"a":[0,0],"foo":{"bar":false}}. Builds: saw: an error
  - Seen when (unusual): parse(["-bc=1"], {"alias":{"a":["foo.bar","foo"]},"default":{"foo":["x"]}} plus unknown: a function that always returns true). Real: result {"_":[],"a":["x"],"b":"c=1","foo":["x"]}; unknown was given ["-bc=1"]. Builds: saw: an error
  - Seen when (unusual): parse(["--foo.bar.baz=false","--a.b","-a","true"], {"boolean":true,"default":{"foo":false,"a":[5],"a.b":false},"stopEarly":true}). Real: result {"_":[],"a":[{"b":true},"true"],"foo":{"bar":{"baz":"false"}}}. Builds: saw: an error
- `--no-name` sets `name` to false, but `--no-` with nothing after it is an ordinary option named `no-`.
  - In place of: `--no-name` sets `name` to false.
  - Seen when (unusual): parse(["--no-","-bb","-"]). Real: result {"_":[],"b":"-","no-":true}. Builds: saw: result {"":false,"_":[],"b":"-"}
  - Seen when (unusual): parse(["-nc","--no-"], {"default":{"foo.bar":0,"c":"5","a.b":5}}). Real: result {"_":[],"a":{"b":5},"c":true,"foo":{"bar":0},"n":true,"no-":true}. Builds: saw: result {"":false,"_":[],"a":{"b":5},"c":true,"foo":{"bar":0},"n":true}
- An argument that starts with `--=` is an ordinary option without a value attached, named by everything after the two dashes including the `=`, but it throws an error if it has another `=` later in it.
  - In place of: An argument that starts with `--=` and has another `=` later in it throws an error.
  - Seen when (unusual): parse(["--c=.5","--=x"], {"string":"a","alias":{"foo.bar":"bar"},"default":{"foo":0,"c":0,"no-a":[]}}). Real: result {"=x":true,"_":[],"c":0.5,"foo":0,"no-a":[]}. Builds: saw: result {"":"x","_":[],"c":0.5,"foo":0,"no-a":[]}
- A default that is an array is used itself, not copied, so an option and its aliases share that one array, and a value added to it under one name appears under all of them and in the `default` object that was passed in.
  - Seen when (unusual): parse(["--","-nn=9007199254740993"], {"string":["foo.bar"],"alias":{"foo.bar":"n","c":["bar","n"]},"default":{"foo.bar":["x"],"bar":{"baz":1}}}). Real: result {"_":["-nn=9007199254740993"],"bar":{"baz":1},"c":{"baz":1},"foo":{"bar":["x",{"baz":1}]},"n":["x",{"baz":1}]} \| the words or options that were passed in are now [[["--","-nn=9007199254740993"] [cut short]. Builds: saw: result {"_":["-nn=9007199254740993"],"bar":{"baz":1},"c":{"baz":1},"foo":{"bar":["x"]},"n":["x",{"baz":1}]}
  - Seen when (unusual): parse(["-c","0XfF"], {"string":["a","c"],"boolean":["a","c","bar","foo.bar"],"alias":{"c":"foo","foo.bar":["c","long-name"]},"default":{"bar":"5","c":[]}}). Real: result {"_":[255],"a":false,"bar":5,"c":"","foo":{"bar":""},"long-name":[false,""]} \| the words or options that were passed in are now [[["-c","0XfF"]],{"string":["a","c"],"boolean":["a","c","bar","fo [cut short]. Builds: saw: result {"_":[255],"a":false,"bar":5,"c":"","foo":{"bar":""},"long-name":[false,""]} / saw: an error
- An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the part of the name after its last dot (or the whole name if it has no dot) is itself listed in `boolean`, or the current value is true or false, the new value replaces the old one.
  - In place of: An option given more than once, directly or through an alias, collects its values in an array in order, with a nested object already there from a dotted name kept as the first item (`--a.b 5 --a 3` gives `a` the value `[{b: 5}, 3]`), and the starting value of a `boolean` option counts as given here, but if the name is listed in `boolean` or its current value is true or false, the new value replaces the old one.
  - Seen when (unusual): parse(["--no-a=b","-bc"], {"string":"a","boolean":["b","bar"],"alias":{"a":"bar","b":["long-name","foo.bar"]},"default":{"foo.bar":[1,2],"b":{"baz":1}}}). Real: result {"_":[],"a":false,"b":true,"bar":false,"c":true,"foo":{"bar":true},"long-name":[{"baz":1},true],"no-a":"b"}. Builds: saw: result {"_":[],"a":false,"b":true,"bar":false,"c":true,"foo":{"bar":[{"baz":1},true]},"long-name":[{"baz":1},true],"no-a":"b"}
- Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true), and even for a `boolean` option this value is never turned into true or false (`-b=` gives an empty string and `-b=false` the text `false`).
  - In place of: Reading a single-dash group from left to right, a letter from A to Z in either case, but never a digit, takes the rest of the group as its value, even if it is a boolean, when the rest starts with `=` (which is dropped), or ends in a digit or a digit and a dot (`-n5`, and `-abc5` gives `a` the value `bc5`, but `-12` sets `1` and `2` to true).
  - Seen when (unusual): parse(["é","-ab=","--5","-","-1"], {"string":"_","boolean":"b","alias":{"foo.bar":"b","foo":["n","long-name"]},"default":{"c":[]}}). Real: result {"1":true,"5":"-","_":["é"],"a":true,"b":"","c":[],"foo":{"bar":""}}. Builds: saw: result {"1":true,"5":"-","_":["é"],"a":true,"b":true,"c":[],"foo":{"bar":true}}
  - Seen when (unusual): parse(["--foo=true","-c=word","--foo"], {"string":["a","c","foo"],"boolean":["a","c","foo","bar"]} plus unknown: a function that always returns undefined). Real: result {"_":[],"a":false,"bar":false,"c":"word","foo":""}; unknown was given []. Builds: saw: result {"_":[],"a":false,"bar":false,"c":true,"foo":""}; unknown was given []
- After all arguments are read, any default, even one already used as the starting value of a `boolean` option, is filled in unchanged if the result has nothing under the listed name, so a default for `a` is not used when `--a.b` was given, but one for `a.b` is used when `a` holds an array without its own property `b`, whatever its items contain, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options that are not `boolean` and have no default are absent.
  - In place of: Any other default is filled in unchanged only if the result has nothing under the listed name yet, so a default for `a` is not used when `--a.b` was given, and it is then also given to every alias, even one that already has a value, by the same rules as an option given again, while options with no default are absent.
  - Seen when (unusual): parse(["-nc"," 5","true"], {"boolean":["b","c","foo.bar"],"alias":{"foo":"foo.bar"},"default":{"no-a":0,"foo.bar":[]}} plus unknown: a function that always returns 0). Real: result {"_":[" 5","true"],"b":false,"c":true,"foo":[{"bar":[]},[],[]],"n":true,"no-a":0}; unknown was given ["-nc"," 5","true"]. Builds: saw: result {"_":[" 5","true"],"b":false,"c":true,"foo":[{"bar":[]},[]],"n":true,"no-a":0}; unknown was given ["-nc"," 5","true"]
- Each option listed in `boolean`, along with its aliases, starts out before any argument is read as false, or as the value `default` has under the listed name, while a default under only its alias is ignored; unless it is also a `string` option, a starting value that looks like a number becomes one, as does an array whose only item looks like a number (`[5]` becomes 5), but any other array stays an array.
  - In place of: Each option listed in `boolean`, along with its aliases, starts out as false before any argument is read, or as the value `default` has under the listed name, which is turned into a number if it looks like one, even as the only item in an array (`[5]` becomes 5), unless it is also a `string` option; a default under only its alias is ignored.
  - Seen when (unusual): parse(["--a=TRUE","--b","true"], {"boolean":["foo.bar"],"alias":{"b":["long-name","b"],"a":"bar"},"default":{"bar":"5","a":"text","foo.bar":["x"]}}). Real: result {"_":[],"a":"TRUE","b":["true","true"],"bar":"TRUE","foo":{"bar":["x"]},"long-name":"true"}. Builds: saw: result {"_":[],"a":"TRUE","b":["true","true"],"bar":"TRUE","foo":{"bar":"x"},"long-name":"true"}


## Offered to you

Nothing.

## Cost

$2.69 of $4.00, of which getting ready was $0.42.

## Builders

| Builder | Builds | Worked | Points | Cost | Points per dollar |
| --- | --- | --- | --- | --- | --- |
| C low | 7 | 7 | 514.0 | $0.17 | 3099.0 |
| C high | 3 | 3 | 179.0 | $0.11 | 1678.5 |
| B low | 2 | 2 | 141.0 | $0.22 | 638.4 |
| B high | 1 | 1 | 43.0 | $0.28 | 155.9 |
| A low | 1 | 1 | 35.0 | $0.32 | 108.3 |
| A high | 1 | 1 | 32.0 | $0.47 | 68.2 |
| D low | 0 | 0 | 0.0 | $0.00 | - |
| D high | 0 | 0 | 0.0 | $0.00 | - |

## Starts

| Start | Builds | Points | Points per build |
| --- | --- | --- | --- |
| nothing | 4 | 339.0 | 84.8 |
| on call | 2 | 160.0 | 80.0 |
| small | 2 | 142.0 | 71.0 |
| daily user | 1 | 43.0 | 43.0 |
| misuse | 2 | 109.0 | 54.5 |
| number | 1 | 67.0 | 67.0 |
| title | 1 | 35.0 | 35.0 |
| poem | 1 | 25.0 | 25.0 |
| picture | 1 | 24.0 | 24.0 |
