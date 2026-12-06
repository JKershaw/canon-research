# Definition-first change to why

C3, the [exploratory baseline](../C3/README.md), treats a query on a valid blank line and a query past the end of the same file as the same empty success. This makes an invalid input indistinguishable from a valid line with no mapped definition.

The [v4 definition](../../../../canon/definition/spec.json) requires `why` to report a query error and exit nonzero for an out-of-range line in a readable scoped file. It preserves success for valid blank lines, including the terminal empty line counted by fingerprinting. The `why` result still has the same three fields. The change is confined to the `why` rule.

## Frozen before rebuilding

| Input | SHA-256 |
|---|---|
| v4 definition | `e7f0d7ccde3eeda81dafae6c9c084b10e13118b46f877c945ddc8921e048e7c4` |
| Packet with the unchanged interface contract | `5b1a62a6b8a8e4b10d166528fef5dd9aa5d33475f7ce3e022b3ba3f57d3f1ea7` |
| New acceptance probe | `72a9940c96903e8cf40f81a92667dd16fc6b98455f6ad82f5c67bcdd71d80237` |

The [probe](acceptance.py) invokes the CLI on an anchored line, two valid blank lines and two nonexistent lines. The [C3 control](C3-control.json) returns success for all five queries and fails this new probe. Run it as `python3 acceptance.py /absolute/path/to/lab.cjs node` on Node.js 22.16.0 with Acorn 8.15.0 available beside the engine. The [v3 checkpoint](../README.md) remains a regression condition. Only the v4 definition and the interface contract go into the fresh reconstruction request.
