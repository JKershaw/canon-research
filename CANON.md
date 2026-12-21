# Canon

This document defines the Canon v9 research engine as a standalone build handoff. Canon reads behavioural definitions, maps them to source ranges, checks that the map is complete and current, and lets a reader follow the relationships in both directions.

Build a runnable command that implements this contract. Choose the implementation language, architecture and libraries locally. The subject source is JavaScript. The syntax and location reference is Acorn 8.15.0 with `ecmaVersion: 'latest'`, line locations enabled, and the source type specified below. An equivalent parser and tokenizer are valid choices if the observable results agree. Canon’s commands use local files and can run offline. An ordinary build may use language and dependency documentation.

The command interface is portable. For full compatibility with existing CommonJS callers, also provide the synchronous `audit` and `pin` interface in this document. That adapter can call an engine implemented in another language. Report the interface you implemented, the steps to run it, any dependencies and their versions, and any assumptions that affect compatibility.

## Subject files

Each subject is a directory containing the following files. The definition records what the subject must do. The map belongs to the implementation being audited and may change when its source changes.

| File | Contents |
| --- | --- |
| `spec.json` | An object with a string `title`, a string `root` naming the root definition, and a `nodes` array. Each node is an object with a string `id`, string `rule`, and `requires` array of IDs. An empty `requires` array denotes a leaf. |
| `map.json` | An object with a `scope` array of relative file paths and a `links` object keyed by definition ID. Each `links` value is an array of anchors `{file, lines: [start, end], sha256}`. The optional `sourceTypes` object maps exact normalized scoped paths to `script` or `module`. |
| `cases.cjs` | A CommonJS module exporting an array of `[ids, name, fn]` tuples for linked evidence. `ids` is an array of definition IDs, `name` is a string, and `fn` is a synchronous function that signals failure by throwing. Audits that enable evidence execute this code with the caller’s privileges. Use trusted subject directories. |

## Rules and dependencies

The definition has root ID `engine`. A dependency means that understanding or satisfying one rule requires another rule. Definitions can share dependencies. Each rule has one stable ID.

| ID | Requires |
| --- | --- |
| `engine` | `audit`, `pin`, `cli` |
| `audit` | `definitions`, `scope`, `closure`, `anchors`, `coverage`, `evidence`, `report` |
| `definitions` | — |
| `scope` | — |
| `closure` | — |
| `fingerprint` | — |
| `anchors` | `fingerprint` |
| `coverage` | — |
| `evidence` | — |
| `report` | — |
| `pin` | `fingerprint` |
| `cli` | `pin`, `audit`, `why`, `where` |
| `why` | — |
| `where` | — |

### Engine and audit

**`engine`** provides the commands and programmatic interface for auditing a definition and its map, keeping anchors attached to code that moves, and querying the connections between definitions and source.

**`audit`** reads `spec.json` and `map.json`, checks the definition and in-scope source, and produces the report below. When evidence is enabled, it also reads and runs `cases.cjs`. Report missing or malformed required inputs as errors and continue checking the usable data. Audit uses read-only access to the subject files. Any effects of executing evidence come from the evidence functions.

**`definitions`** indexes nodes by their exact IDs. Reject duplicate IDs and IDs that are empty or whitespace-only. Check that each rule is a string and each dependency list is an array of strings. To detect duplicate rule text, trim it, collapse consecutive whitespace to one space, and lowercase it. Reject empty rules and duplicate normalized text. Keep the first validly identified node for graph and query lookup. Detecting paraphrases or judging the meaning of a rule requires review.

**`closure`** computes each known node’s reflexive transitive dependency closure. Every node belongs to its own closure. Report an unknown root, unknown dependency IDs, cycles and known nodes unreachable from the root as errors. A cycle still has a closure: include every known node reachable from the starting node once and stop following a node after visiting it. The order of closure members and the sequence of graph diagnostics are flexible. A two-node cycle `A → B → A` therefore produces a cycle error and both closures contain `A` and `B`.

### Source scope and ownership

**`scope`** normalizes relative scope entries and anchor paths by replacing backslashes with `/` and applying POSIX path normalization. Reject empty paths, absolute and drive-prefixed paths, the directory itself, and paths whose normalized form escapes the subject. Keep the first occurrence of each normalized scoped path. Read source as UTF-8. Report unreadable scoped files as errors. Discover JavaScript files recursively by `.js`, `.cjs` and `.mjs` extension, ignoring letter case, including hidden directories and `node_modules`. Report every undeclared file as an audit error. The root `cases.cjs` is exempt from this discovery check.

Choose the parser mode independently for each scoped file. The default is `script`. A valid `sourceTypes` entry chooses `script` or `module`, regardless of filename extension or package metadata. Keys must be exact normalized scoped paths. Report an error for a non-object `sourceTypes`, a key outside that set, or an invalid value. Keep applying valid entries and use the default for files without a valid declaration. Parse the complete program and report a syntax error if it fails. Separately tokenize using the same grammar and source type, retaining token start and end lines and excluding EOF. A syntax error still matters when all the tokens are mapped. For example, `export const x = 1;` succeeds in module mode and fails in script mode. A `with` statement fails in module mode.

**`fingerprint`** splits source on literal LF and counts lines from 1. Retain carriage returns and the final empty line when a file ends in LF. For a valid inclusive range `[start, end]`, join the selected lines with literal LF and compute SHA-256 over that exact text encoded as UTF-8. Use lowercase hexadecimal for the digest. A range must consist of two integers with `1 ≤ start ≤ end ≤ line count`.

**`anchors`** accepts a link only when its definition exists, the normalized path names a readable scoped file, the range is valid, and the stored digest matches. The range must contain at least one complete token. If it intersects a token extending beyond the range, reject it. An invalid anchor produces an audit error and contributes no ownership. Valid anchors are retained in the report with normalized file paths. A token’s owners are the distinct definition IDs whose accepted anchors contain it. Report an error if a definition has no accepted anchor of its own or in its dependency closure.

**`coverage`** counts all scoped tokens, those with one or more owners, and those with more than one distinct owner. Multiple anchors from one definition still give that token one owner. Report each uncovered token’s start line in the file’s sorted, distinct `missing` list. Any uncovered scoped token is an audit error. Coverage describes the map’s structure. Behavioural evidence and semantic review determine whether a mapped range serves the rule.

### Evidence and report

**`evidence`** loads the subject’s CommonJS cases when enabled. Report loading errors, malformed tuples and references to unknown IDs. Run valid synchronous functions in declaration order and record their outcomes. A throw adds an error for the failed test. Warn for every leaf that lacks a passing test directly linked to its ID. With evidence disabled, skip loading, test execution and these warnings.

**`report`** returns a plain object with these fields. Diagnostic strings must identify the problem. The exact wording can vary.

| Field | Shape and meaning |
| --- | --- |
| `title`, `root` | Values from the subject definition. |
| `nodes` | Declared nodes with their original properties plus `anchors` and `closure` arrays. `anchors` contains accepted `{file, lines, sha256}` records. `closure` contains IDs. |
| `scope` | Normalized paths in first-occurrence order. |
| `stats` | Counts with keys `nodes`, `anchors`, `tokens`, `covered`, `shared`, `tests`, `passed`. `nodes` counts distinct indexed IDs. `anchors` counts accepted links. `tests` and `passed` count executed evidence and passing evidence. |
| `files` | Entries `{name, source, tokens, covered, shared, missing}` for readable scoped files. `source` is the decoded source text. `tokens`, `covered` and `shared` are counts. `missing` contains uncovered start lines. |
| `evidence` | Entries `{ids, name, pass}` with an additional string `error` for a failure. |
| `errors`, `warnings` | Arrays of diagnostic strings. Warnings alone leave an audit successful. |

### Updating and querying

**`pin`** keeps the map pointing at the same code while files change around it. It follows code that has moved. It never decides that changed code still serves its rule. Read `map.json` and treat each anchor independently.

- An absent or empty `sha256` means a reviewer has accepted the recorded lines. Compute and store their digest if the file is readable and the range is valid.
- If the stored digest matches the recorded lines, leave the anchor alone.
- Otherwise look through the same file for every range with the same number of lines whose fingerprint equals the stored digest. Include ranges that overlap the recorded one, and include files that are now too short for the recorded range. If there is exactly one, set `lines` to it and keep the digest.
- If there is no such range, or more than one, leave the anchor as it is. The next audit reports it as stale, which is the request for review.

To accept an edit after reviewing it, correct the anchor’s `lines`, clear its `sha256` and pin again. Leave anchors that cannot be resolved, and all other map fields including `sourceTypes`, intact. Write the updated map as JSON with two-space indentation and a terminal LF. `pin` returns the updated map via the programmatic interface.

**`why`** takes a file and a one-based line number. Run an audit with evidence disabled. Return `{direct, dependent, errors}`. Both match arrays contain `[id, rule]` pairs in definition declaration order. `direct` contains definitions with a valid anchor spanning the line. `dependent` contains every definition whose closure includes a direct match, including the direct matches themselves. Accept an absolute path and a relative path that resolve to the same readable scoped file and give both the same result. With an unreadable or out-of-scope file or an invalid or out-of-bounds line, return empty match arrays and add the query error. Keep the other audit errors in `errors`.

**`where`** takes a definition ID. Run an audit with evidence disabled and return the definitions in that node’s closure, in specification declaration order, as an array of `{id, rule, anchors}`. An unknown ID is a command error. To inspect the subject’s other audit findings, run `audit`.

**`cli`** dispatches these commands. `canon` means the runnable command supplied by the builder. A CommonJS executable invoked with `node lab.cjs` can expose the same command arguments.

| Invocation | Output and status |
| --- | --- |
| `canon audit [DIR]` | Write the audit report to stdout with `source` removed from the file entries. Use status 1 when the report contains errors. |
| `canon pin [DIR]` | Update `map.json` in place. Anchors left for review do not make pinning fail. Successful pinning requires no stdout. |
| `canon why [DIR] FILE LINE` | Write the query object to stdout. Use status 1 when `errors` is nonempty. |
| `canon where [DIR] ID` | Write the query array to stdout. An unknown ID uses status 1 and a diagnostic on stderr. |

An omitted directory means the current working directory. JSON output has two-space indentation and a terminal LF. Successful calls exit 0. Invalid invocations and command failures that prevent a normal result use a diagnostic on stderr and status 1. For CommonJS compatibility export `{audit, pin}`. `audit(dir, {runTests: true})` returns a synchronous report and defaults `runTests` to true when omitted. `pin(dir)` updates the map and returns it synchronously. Make these exports available before CLI dispatch so a linked evidence case can import the engine during its own audit. Importing the module leaves CLI execution to the caller.

## Build it, then use it

Create four files in a directory called `sample`. These are ordinary subject inputs and can be copied directly from this example.

`spec.json`

```json
{
  "title": "Initial stock",
  "root": "stock",
  "nodes": [
    {"id": "stock", "rule": "Provide an initial stock count.", "requires": ["initial-stock"]},
    {"id": "initial-stock", "rule": "The initial count is four.", "requires": []}
  ]
}
```

`map.json`

```json
{
  "scope": ["stock.cjs"],
  "links": {
    "initial-stock": [{"file": "stock.cjs", "lines": [1, 1], "sha256": ""}]
  }
}
```

`stock.cjs`

```js
module.exports = 4;
```

`cases.cjs`

```js
const assert = require('node:assert/strict');
module.exports = [[['initial-stock'], 'starts at four', () => {
  assert.equal(require('./stock.cjs'), 4);
}]];
```

Run the new engine from the parent directory.

```sh
canon pin sample
canon audit sample
canon where sample stock
canon why sample stock.cjs 1
```

After pinning, the audit reports two nodes, one anchor, six scoped tokens, all six covered, zero shared tokens, one test and one pass. There are no errors or warnings. `where stock` returns `stock` then `initial-stock`, with the anchor attached to `initial-stock`. `why stock.cjs 1` returns `initial-stock` directly and `stock`, then `initial-stock`, in `dependent`.

Now add a comment line above the export in `stock.cjs`. The audit reports a stale anchor. Pin again and the anchor follows the export to line 2, with the same digest, and the audit is clean.

Then change the export to `5`. The audit reports a stale anchor again, and this time pinning leaves it stale, because the code itself changed. Clear the anchor’s `sha256` to record that you have reviewed the line, and pin. The structure now passes, while the evidence still fails because the definition says four. To make five the intended behaviour, update the reviewed rule and its linked evidence. Once the implementation conforms, audit it again and keep the definition, map and evidence for the next generation.
