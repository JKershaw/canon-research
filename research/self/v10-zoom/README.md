# Generation 10: rules that open

Until now a Canon definition was one flat file, and it had to be read whole. Now a rule can open into a definition of its own. The opened definition's root rule is its **surface**, the sentence everyone else reads. `canon zoom` prints any part as one page with its surface, where it sits, its rules, and the surfaces of the parts it relies on. Nothing about the inside of another part appears, and no part can depend on one.

Subsystems, shared packs and composition all become the same thing, a definition that something else opens.

Canon's own [definition](../../../canon/definition/spec.json) now works this way, and [CANON.md](../../../CANON.md) is rendered from it.

| Check | Generation 9 (control) | Build 1 | Build 2 |
| --- | ---: | ---: | ---: |
| Opening and zooming | 8/37 | **37/37** | **37/37** |
| Following moved code | 18/18 | 18/18 | 18/18 |
| Everything else, compared with the reviewed v8 engine | 52/53 | 52/53 | 52/53 |

The one difference from v8 is the same in all three. It is generation 9's intended change to `pin`.

Two fresh, tool-free builds from CANON.md, about four minutes and $0.69 each, neither edited. Build 1 was named as the candidate [beforehand](PLAN.md) and is now [the engine](../../../canon/engine/lab.cjs). Its `zoom --all` reproduces, byte for byte, the document it was built from.

## Two of our checks were wrong

As frozen, both builds scored 35/37 and failed the same two checks ([build 1](results-1.as-frozen.json), [build 2](results-2.as-frozen.json)). One check read a report field called `results`, which the definition calls `evidence`. The other expected no warnings where the definition asks for one per untested leaf. Both builders had followed the definition, so we corrected the checks. Two independent builds failing in the same way was the clue.

## Replay

```sh
(cd ../../../canon/engine && npm install --ignore-scripts)
node check.cjs ../../../canon/engine/lab.cjs
../../../canon/render.sh node ../../../canon/engine/lab.cjs zoom ../../../canon/definition --all | cmp - ../../../CANON.md
```

## Limits

- Both builds come from one model vendor. The builder may have seen public Canon sources, though not this feature.
- Seams are enforced between definitions. Nothing yet checks that code respects them.
