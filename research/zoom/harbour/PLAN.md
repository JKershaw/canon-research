# Plan and prediction, committed before any reading or building

The subject is public Harbour v0.2.1 (`872b16d`), whose own unit suite passes in full here: 28,323 tests, no failures.

1. **Sample.** 24 modules drawn at random from `lib/`, six in each of four size bands ([sample.json](sample.json)). For each we keep only Harbour's own tests that pass on the original, pass on a minified copy (so they judge behaviour, not text) and fail when the module is gutted (so they notice it). That leaves 2,785 tests.
2. **Read.** One fresh request sees a module's source and [writes a definition](read.txt) with a surface and rules. It never sees the tests.
3. **Build.** A fresh request sees only the definition. Arm `surface` gets the surface alone. Arm `rules` gets both.
4. **Judge.** The rebuilt file replaces the original in Harbour and Harbour's own tests run. Nothing is repaired by hand.

Predictions:

- `surface` passes about 45% of the tests, `rules` about 90%.
- At least a third of the modules are perfect first time with rules.
- The definitions use about 0.4 words for each source token, and larger modules need fewer words per token.

`read/` and `builds/` describe or replace files from Harbour, which is AGPL-3.0-or-later, and are offered under the same licence.
