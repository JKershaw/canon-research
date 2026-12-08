# Deterministic Node package renderer

Canon V1 trial 6 tests whether a repeated pack operation can run without a model. Two accepted dependency-free Node applications use the operation: the [Stock Tally CLI](../../stock-tally/README.md) and the [Stock Service](../../stock-service/v4/README.md). The operation generates their `package.json`.

The [node-package-v1 contract](node-package-v1.md) refines the `node-app.runtime` and `node-app.check` rules of the [draft Node app pack](../packs/node-app-draft.md). It covers only the package name, the privacy flag, `main`, the Node major and the `start` and `test` scripts. Dependencies, installation, publishing and deployment are out of scope, and the renderer refuses them. Each project's own definition still owns behaviour and its exact entry and check commands. They are recorded in one pinned input per consumer: [Stock Tally](inputs/stock-tally.json) and [Stock Service](inputs/stock-service.json). The draft pack, the accepted package files and the implementations are unchanged. [Hashes](inputs.sha256)

[`render_package.py`](render_package.py) uses only the Python standard library. It validates the input and writes the manifest to stdout. If the input is invalid, it exits with status 2, writes nothing to stdout and names the member at fault.

```sh
python3 -I render_package.py inputs/stock-tally.json > package.json
```

## Results

`python3 -I check.py` passed. Its output is in [result.json](result.json).

| Check | Outcome |
| --- | --- |
| Repeated rendering | Two separate renderer processes per project gave identical bytes. A compact copy of each input with its members reordered gave the same bytes. |
| Accepted manifests | Both outputs are semantically equal to the accepted files. Stock Tally is also byte-identical. Stock Service differs only in whitespace, because the accepted file puts `engines` and `scripts` on single lines. |
| Intended change | Renaming the Stock Tally package to `canon-stock-tally-cli` ([input](fixtures/stock-tally-renamed.json)) changed only `name`. `npm test` still passed with the renamed manifest. |
| Invalid input | 12 inputs were refused, including `dependencies` ([fixture](fixtures/invalid-dependencies.json)), `devDependencies`, `private: false`, a missing script, a string, boolean or unsupported Node major, a scoped name, a parent `main` path, a multi-line command and a duplicate member. |
| Stock Tally | In a disposable copy with the accepted v2 CLI and smoke test, `npm test` passed. `npm start` grouped stdin to `[["A",0]]`, matched a direct CSV run and failed on invalid input. |
| Stock Service | In a disposable copy of the accepted v4 service, `npm test` ran the v4 durable-state check and passed. `npm start` used the published check's lifecycle: `PORT=0`, a temporary `STOCK_FILE` and a `LISTENING <port>` line on loopback. The copied check helpers then read the totals, posted an adjustment and read the same totals after a restart. |

Rendering both projects twice took 4 Python processes and about 0.14 seconds of wall time. It used no model calls. The check made the same observations on two runs, apart from timing.

| Output | SHA-256 |
| --- | --- |
| Stock Tally | `c3f5f6db765702f943c898a86058a1ea6f700f0af9866b29f19b0ad85a352991` |
| Stock Service | `1da34b0f5fcf49cba3da2f50e44dec6ab1d0303b90be45ed6afba5682580268a` |
| Renamed Stock Tally | `9b5d82e94bcd2cfa58dd8338bfa324975b3196bbe2a233a7af2471df3000b2c2` |

## Tooling and limitations

The trial ran on macOS 27.2 arm64 with Python 3.13.5, Node 25.9.0 and npm 11.12.1. Node 24 was not installed and nothing was installed globally. The manifests declare `24.x`, and npm does not enforce `engines` when it runs scripts, so the npm runs show only that the commands work on Node 25. The earlier Node 24 results were not reproduced. npm ran with a temporary `HOME` and cache.

The renderer, contract and check were written in one Claude Code session, with Claude Opus 5.5 working as an agent with tools. That one-off implementation took roughly a dozen agent turns and a few minutes. Token counts were not observable. The comparison uses two consumers and a finite set of invalid inputs. It does not show that the contract suits other Node projects. Both consumers are CommonJS command or service packages with no `type`, `bin` or `files` member. A project that needs any of these, or needs dependencies, needs a revised contract.

A separate replay on Linux with Node 24.22.3, npm 11.19.1 and Python 3.12.14 passed all eight check groups. Both generated manifests worked with the pinned Node major, including the service restart check. [Node 24 replay](result-node24.json)
