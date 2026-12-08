# Stock service v4 trial

Keep the v1 and v2 API and UI behaviour and the exact stock-code filter declared in v3. This trial repairs the state handoff so the filter can be used by an operator with real v2 data.

`service.state` Uses durable-state v1 with schema `stock-tally`, handoff version 1, and the supplied v1/v2 adoption rules. Commit totals and the idempotency record of each acknowledged adjustment together, with process restart as the declared failure scope.

Snapshot `state` has `totals`, an array of ascending ASCII stock-code and integer total pairs retaining zero and negative totals, and `keys`, an array of `[id, code, adjustment]` triples sorted by ascending ASCII ID. Codes use canonical uppercase stock codes. Adjustment values are signed JSON integers in the inventory range. Total values are safe JSON integers. Codes in totals and IDs in keys are unique. Each key names a code present in totals. Keep these logical values exactly when exporting and adopting state.

Stop the owning service before exporting. With the same absolute `STOCK_FILE` input, `node service.cjs export` reads its state and writes one snapshot followed by LF to stdout, then exits. Export leaves the source bytes unchanged. To adopt a snapshot, point `STOCK_FILE` at a copy of it and start the service normally. The builder may choose the native live format. Read and validate the supplied state before listening. On failure, exit nonzero with a diagnostic on stderr and leave the supplied file unchanged. A missing file starts empty.
