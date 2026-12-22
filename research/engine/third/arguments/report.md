# Report

Not finished.

## What crashes the real project

117 of 2000 tries crashed it.

- unusual: parse(["NaN","--constructor=1","--a","5"])
- unusual: parse(["--A=Infinity","-a","--a..b"], {"boolean":"A"})
- unusual: parse(["--==x","--no-x=1e1000"], {"boolean":["bar","no-x"]})
- unusual: parse(["--_","+7","--n"], {"boolean":"_","default":{"n":"5","a":[]}})
- unusual: parse(["--a","5","--a.b","1e1000"], {"string":["a"],"alias":{"a":"a.b"}})
- unusual: parse(["-b0xZZ","--==x","-n","-x"], {"string":["foo"],"boolean":["foo"]})
- unusual: parse(["-a","x","--","-a"], {"alias":{"a":"a.b","b":"A","_":["n","a.b"]}})
- unusual: parse(["-b",".5"], {"string":["x"],"boolean":["b","foo.bar"],"alias":{"b":"foo"}})
- unusual: parse(["--bar=true","--foo","false"], {"default":{"foo.bar":1.5},"stopEarly":true})
- unusual: parse(["--__proto__=1"], {"boolean":["A"],"default":{"foo":false,"A":"<undefined>"}})
- unusual: parse(["-a","false","--a.b","1.50"], {"string":"a.b","default":{"a.b":null},"--":true})
- unusual: parse(["-na=Infinity"], {"string":["n"],"boolean":true,"alias":{"a.b":["a","dry-run"]}})
- unusual: parse(["-a1E3"], {"string":["a"],"boolean":["a","a"],"default":{"a.b":[1,2],"a":"word"}})
- unusual: parse(["--n"], {"boolean":"a","alias":{"a":"a.b"},"unknown":"a function that returns 0"})
- unusual: parse(["--__proto__=1","é","--x=.5"], {"string":["x"],"boolean":[],"default":{"x":[1,2]}})
- unusual: parse(["--==x","--no-a.b"], {"default":{"n":["x"]},"unknown":"a function that returns 0"})
- unusual: parse(["-xa","5.","--","--"], {"string":["bar","_"],"alias":{"a.c":"a"},"default":{"a":5}})
- unusual: parse(["-x5","x","--5","1e3","--foo.bar","true"], {"boolean":["foo"],"default":{"5":["x"]}})
- unusual: parse(["-ax\ny","-b","0x1F","-a1e-2"], {"string":["a.c","dry-run"],"default":{"a.c":false}})
- unusual: parse(["-a","-A=a b","-ab-","-A","true"], {"boolean":["A"],"default":{"a.c":{},"a.b":false}})

## What looks like an accident

- An option named `_`, whether typed with one dash or two, adds its value to the plain words in `_`. (turn 1)
  - unusual: parse(["--_=007"])
  - unusual: parse(["-_","NaN","--_","true"])
  - unusual: parse(["-a=b=c","-x_","1e-2","-a_"])
- When a dotted name is refused because of `__proto__` or `constructor`, the parts before that one are still created as empty objects. (turn 1)
  - unusual: parse(["--foo","--a.__proto__.polluted=1"])
- In a single-dash group only the unaccented letters A to Z count as letters, so an accented letter followed by `=` keeps the `=` as part of its value. (turn 1)
  - unusual: parse(["--n","1e-2","-é=false"])
- An option listed as an alias of itself is set twice each time it is given, so any values it collects appear in duplicate. (turn 1)
  - unusual: parse(["-bb","-n= 5","-b"], {"string":"b","alias":{"b":"b"}})
- A text default that looks like a number becomes a number if its option is named in `boolean` and is not a string option. (turn 2)
  - unusual: parse(["word","-n-5",""], {"boolean":"a","default":{"a":"5"}})
- Naming `_` in `boolean` makes `_` a plain false, or the value given to an option typed as `_`, instead of an array, and any plain word then causes an error. (turn 2)
  - unusual: parse(["-a","word"], {"boolean":["_"],"--":true})
  - unusual: parse(["--_","true"], {"boolean":["b","_"],"default":{"b":1.5}})
- An argument like `--=x`, with nothing before its only `=`, is read as an option without a value whose name is `=x`, so it can take the next word as `--name` does. (turn 3)
  - unusual: parse(["--=","-xn=é"], {"string":"_","alias":{"n":"_"},"--":true})
  - unusual: parse(["-_","false","--=","-n5x"], {"boolean":true,"stopEarly":true})
  - unusual: parse(["1e1000","--constructor.prototype.polluted=1","--n"," 5","--="])
- When a name appears in more than one `alias` entry, only the last of those entries counts for it, so setting that name, or filling in its default, leaves out the names it was linked to in earlier entries. (turn 3)
  - unusual: parse(["-1.5"], {"alias":{"a":"x","x":"foo"},"default":{"x":"word"},"--":true})
  - unusual: parse(["-nx","-a1.50"], {"string":["n","a"],"alias":{"n":"foo.bar","a":["5","n"]}})
- A name repeated in an option's `alias` list is set once for each repeat, so a single value given to the option appears there as duplicates in an array. (turn 3)
  - unusual: parse(["--no-x=+7","1E3","-xA","false"], {"alias":{"no-x":["n","n"]},"--":false})

## How close the builds are

The share of tries on which a working build differs from the real project, best to worst.

Tries compared: 1000 ordinary, 883 unusual.

| Turn | Builds that work | Ordinary | Unusual |
|---|---|---|---|
| 1 | 3 of 3 | 0.0% to 2.1% | 18.9% to 32.0% |
| 2 | 3 of 3 | 0.0% to 0.4% | 24.3% to 34.2% |
| 3 | 3 of 3 | 0.0% to 0.0% | 21.9% to 24.9% |
| 4 | 3 of 3 | 0.0% to 6.3% | 19.7% to 29.3% |
| 5 | 3 of 3 | 0.0% to 0.0% | 19.0% to 27.5% |

## What was added

- The first `--` is never taken as an option's value, and everything after it is kept as unconverted text and added to the end of `_`, or, if the `--` setting is on, put in an array under the key `--`, which is then always present. (turn 1)
  - replaces: Everything after the first `--` is kept as unconverted text and added to the end of `_`, or, if the `--` setting is on, put in an array under the key `--`, which is then always present.
  - ordinary: parse(["--watch=true","--watch","-wq","--live","--","npm"])
  - ordinary: parse(["-f","false","-f","--force","--"], {"boolean":["f"]})
  - ordinary: parse(["-d","--dry-run","--","-x"], {"alias":{"dry-run":"d"}})
- A boolean option, any alias of one, and every `--name` under `boolean: true`, even one listed in `string`, takes the next word only if it is exactly `true` or `false`, and becomes that boolean; any other next word is read separately, so a string option written that way under `boolean: true` becomes an empty string. For other options `true` and `false` stay text. (turn 2)
  - replaces: A boolean option, any alias of one, and every `--name` under `boolean: true` takes the next word only if it is exactly `true` or `false`, and becomes that boolean; for other options those words stay text.
  - ordinary: parse(["--colour","false","--config","/etc/app.conf"], {"boolean":true,"string":["config","db.host"],"alias":{"force":"f","H":"db.host"}})
  - ordinary: parse(["3","--db.port","5432","--db.port","5432","--db.port","3306"], {"boolean":true,"string":["db.port"],"alias":{"db.port":["P","dbport"]}})
  - ordinary: parse(["--db.port","5432","--yes","build","--no-force"], {"boolean":true,"string":["db.port","port"],"default":{"force":true,"port":8080},"--":true})
- Setting an option that already has a value, which may be an object made by dotted names, collects the old and new values in an array in order, but if it is a boolean option or its current value is true or false, the new value replaces the old one. (turn 2)
  - replaces: An option given again collects its values in an array in order, but if it is a boolean option or its current value is true or false, the new value replaces the old one.
  - unusual: parse(["--a.b=true","--no-a.b","--foo.bar","--foo","a b"])
  - unusual: parse(["-abn"], {"string":["a.c","_","é"],"boolean":["a.c"]})
- A dot in a name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and this also applies to names in `alias` and `default`; an empty part before, between or after dots counts as an empty name, so `--x. 1` gives `{x: {'': 1}}`. (turn 2)
  - replaces: A dot in a name makes nested objects, so `--a.b 1` gives `{a: {b: 1}}`, and this also applies to names in `alias` and `default`.
  - unusual: parse(["--a..b","é","--n"])
  - unusual: parse(["-.5","NaN","0x1F","-A"])
- Options named in `boolean`, and their aliases, are set before any words are read, to the `default` value under the name listed in `boolean` or else to false (a default under an unlisted alias is ignored), and this counts as a value already there, so with `a.c` in `boolean`, `--a 1` gives `a` the array `[{c: false}, 1]`. (turn 3)
  - replaces: Options named in `boolean`, and their aliases, are false when not given, unless `default` has a value under the name listed in `boolean`; a default under an unlisted alias is ignored.
  - unusual: parse(["-abn"], {"string":["a.c","_","é"],"boolean":["a.c"]})
  - unusual: parse(["--a","a b","-n"], {"boolean":"a.c","alias":{"foo.bar":"foo.bar"}})
  - unusual: parse(["-a=","--a."], {"string":["A","_"],"boolean":["A","a.b"],"default":{"A":[]}})
- `string` and `boolean` each name one option or an array of options. `boolean` can also be `true` or `false`; neither is the name of an option, so neither adds anything to the result by itself, and `false` is the same as leaving `boolean` out. (turn 4)
  - replaces: `string` and `boolean` each name one option or an array of options. `boolean` can also be `true`.
  - ordinary: parse(["-d","--port","80"], {"boolean":true})
  - ordinary: parse(["--help","build"], {"boolean":true,"--":true})
  - ordinary: parse(["--name="], {"boolean":true,"alias":{"n":"name"}})

## Offered to you

Not in the description. Add any that you want.

Nothing else.

## Cost

$2.4710 of $4.0000. Getting ready cost $0.5298.

## Builders

- C low: 5764.2 points for each dollar
- C high: 2237.8 points for each dollar
- B low: 1324.4 points for each dollar
- B high: 671.4 points for each dollar
- A low: 146.9 points for each dollar
- A high: 105.9 points for each dollar

## Starts

- nothing: 122.7 points for each build
- on call: 78.5 points for each build
- small: 101.0 points for each build
- daily user: 135.0 points for each build
- misuse: 98.0 points for each build
- number: 109.0 points for each build
- title: 45.0 points for each build
- poem: 99.0 points for each build
- picture: 49.0 points for each build
