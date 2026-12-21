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

## Added after the module results: areas, and everything at once

- [areas.mjs](areas.mjs) repeats the trial one zoom level up. A whole area behind one front door is read into one definition, rebuilt as a single file and judged through that door. The areas were chosen for having one door and many tests, not at random. The first round ran before a prediction was written down, so there is none to report for it.
- Next, one revision round for the areas, then everything goes into Harbour together: the 24 modules and the 3 areas, 36 files and about 69,000 tokens.

Prediction for the last step: the areas reach at least 805 of 809, and the full suite shows no failure beyond those already explained (tests that read source code, and the exact whitespace and attribute order of the page frame).
