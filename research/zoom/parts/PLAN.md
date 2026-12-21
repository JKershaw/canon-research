# Plan and prediction, committed before any build

A small working Harbour, defined as one page that opens into seven parts. Each part goes to a fresh builder who sees only that part's `canon zoom` page. Nobody sees anybody else's code, or the whole.

- Two complete sets, 14 separate builders. Then every mixture of the two sets, 2^7 = 128 assembled systems, each run through 29 checks of real use over HTTP, across restarts and through the worker command. Nothing is edited.
- Control: two builders who each get the whole definition and write all seven parts in one go.

Predictions:

1. Each pure set passes at least 26 of 29 checks at the first assembly.
2. Mixing builders adds no failures of its own. Every failure can be traced to one part from one builder, whatever it is mixed with.
3. The control does as well as the parts at this size. The reason to build in parts is what happens when the whole no longer fits.

## Change, added after the first result and committed before the rebuilds

Each receipt records a hash of the page its part was built from. A part is out of date only when its page changes ([plan.mjs](plan.mjs)).

- [definition-2](definition-2/tasks.json) changes a rule inside `tasks`. Only `tasks` should need rebuilding.
- [definition-3](definition-3/tasks.json) adds a `link` to the surface of `tasks`, and asks `page` and `prompts` to use it. Everything that relies on `tasks` is out of date: `tasks`, `prompts`, `page` and `server`.

Prediction: rebuilding only those parts, with every other file byte for byte as it was, gives systems that pass all the old checks and the new ones, in every mixture.
