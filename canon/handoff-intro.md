# Canon

This document defines the Canon v10 research engine as a standalone build handoff. Canon reads behavioural definitions, maps them to source ranges, checks that the map is complete and current, and lets a reader follow the relationships in both directions.

Build a runnable command that implements this contract. Choose the implementation language, architecture and libraries locally. The subject source is JavaScript. The syntax and location reference is Acorn 8.15.0 with `ecmaVersion: 'latest'`, line locations enabled, and the source type specified below. An equivalent parser and tokenizer are valid choices if the observable results agree. Canon’s commands use local files and can run offline. An ordinary build may use language and dependency documentation.

The command interface is portable. For full compatibility with existing CommonJS callers, also provide the synchronous `audit` and `pin` interface in this document. That adapter can call an engine implemented in another language. Report the interface you implemented, the steps to run it, any dependencies and their versions, and any assumptions that affect compatibility.
