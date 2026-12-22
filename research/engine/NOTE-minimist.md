# What the engine found in minimist

The [engine](README.md) was pointed at minimist to write its description. On the way it found three ways to make it crash. We have not reported this to anyone. The project owner will decide about that separately.

**What was tested:** minimist 1.2.8, as published on npm (MIT licence), on Node 22. One example of each kind below was run again on the untouched package, with the same result. The rest were run on our copy, which differs only in how it is exported.

## Three ways it crashes on what somebody types

| What was typed | What happens | Why |
|---|---|---|
| `--toString 5`, `--constructor`, `--valueOf=1`, `--hasOwnProperty`, `--__proto__ 5` | `TypeError: (aliases[key] \|\| []).forEach is not a function` | The table of aliases is an ordinary object, so looking up `toString` finds the function every object has, instead of nothing (line 127 of `index.js`) |
| `--=a=b`, `--==x` | `TypeError: Cannot read properties of null` | Line 148 decides it is `--name=value`, and line 152 then fails to find a name |
| `--a 1 --a.b 2`, or `--a --a.b 2` | `TypeError: Cannot create property 'b' on number '1'` | `a` already holds a plain value, so nothing can be put inside it |

A similar error happens without anything being typed if the program's own defaults hold both `a` and `a.b`.

## How much it matters

- These look like accidents, not choices. Its own tests cover `__proto__` inside a longer name, but not as the whole name.
- The effect we saw is that the program stops with an error, caused by the person typing the command. We saw no sign of anything worse. We did not look for security problems, so this is not a statement that there are none.
- It could matter to a program that passes text from strangers to minimist and does not catch errors.
- **We have not checked whether any of this is already known** or reported.

## What it says about the engine

- It copies accidents as faithfully as choices. Its rules for minimist include lines such as "throws an error" for `toString`. In a project of your own, a line like that should be a question, "is this what you want?", and not a rule.
- The random user found these. The 61 tests that come with minimist do not.
