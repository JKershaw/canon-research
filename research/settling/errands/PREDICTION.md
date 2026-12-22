# Trying the Settling page on something else

Written before any build. The [page](../../../canon/tree/process/settling.md) is now part of Canon. This tries it on a definition that has no list of decisions behind it, and hands the page itself to the readers in place of a special instruction.

The subject is a [small server](project-1.md) made with three packs from the tree: Dispatch API, Storage, and one of Node, Python or Rust. Three flavours by four builders is twelve builds. They run as real programs, and get killed and restarted.

[Eleven checks](firm.mjs) cover what the pages say outright. They are there to see whether swapping the flavour leaves the firm parts alone, and are never shown to a builder or a reader.

Reader A's questions are answered and become lines. Reader D's are kept back to measure with. Then twelve new builds.

I expect:

- Most builds pass all eleven checks in Node and Python. Rust without libraries has to write its own HTTP and JSON, so I expect at least one Rust build to fail to compile or to miss a check.
- The flavour makes no more difference to behaviour than the builder does.
- The builds differ on what "the best one that is ready" means.
- The kept-back questions move less than half as much after one round.
