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
