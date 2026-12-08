# Durable state v1

A project uses this pack by naming its logical state schema, the version it writes for handoff, the acknowledged operations that affect it, and the predecessor formats it can adopt. The project supplies the schema and any predecessor mappings. Local storage may use any implementation that meets the following rules.

`durable-state.commit` Acknowledge a successful state change only after all of its promised effects are committed together. Recover acknowledged state after a process restart. The project declares the failure scope and the operator inputs.

`durable-state.handoff` Provide a consistent UTF-8 JSON snapshot with the fields `format: "canon-durable-state"`, `schema` (a project-defined string), `version` (a positive integer), and `state` (an object defined by that schema and version). Document how the operator exports and adopts the snapshot and how to quiesce writers if needed. The snapshot carries all logical state needed to continue the project's promises. A successor can adopt a declared version and continue operating from it.

`durable-state.validate` Recognise formats and validate the entire logical state before opening for writes or accepting traffic. An unsupported version or malformed state produces an operator-visible failure and leaves the supplied bytes intact. Adopt valid state as a single transition. The project may declare how to recognise a missing file and recover an incomplete, unacknowledged write.

Check a replacement with actual predecessor data. Exercise important state-dependent behaviour after adoption and again after restart.
