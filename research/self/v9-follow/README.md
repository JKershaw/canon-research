# Generation 9: a map that follows the code

Canon links each rule to lines of source. When code moved, every link below the edit broke, and `pin` made it worse by fingerprinting whatever now sat at the old line numbers. Generation 9 changes one rule in [CANON.md](../../../CANON.md). `pin` follows code that has moved, and leaves code that has changed for a person to review. To accept a changed range, clear its digest and pin again.

The definition and [checks](check.cjs) were frozen at `efe3e7d`. One fresh, tool-free request built the [candidate](candidate/lab.cjs) from CANON.md alone, for $0.50 in under three minutes. It was not edited. [Receipt](candidate/receipt.json)

| Check | Generation 8 | Generation 9 |
| --- | --- | --- |
| New `pin` behaviour | 8/18 | **18/18** |
| Everything else, compared with the reviewed v8 engine | | 52/53 |

The one difference is the change we asked for. In the old example, pinning again accepted edited code.

## On a real codebase

[The replay](replay.cjs) maps every top-level statement in the files public Harbour changed between v0.2.0 and v0.2.1, moves the source to v0.2.1, then pins. [Output](replay-harbour.txt)

| 412 links across 12 changed files | Generation 8 | Generation 9 |
| --- | ---: | ---: |
| Broken by the release | 305 | 305 |
| Followed to the same code | 0 | **291** |
| Accepted on different code | **240** | **0** |
| Left for review | 65 | 14 |
| Left for review although the text was unchanged | 60 | 0 |

## Limits

- One build, from one model vendor. The builder may have seen public Canon sources.
- `pin` searches the same file only. Code moved to another file goes to review.
- Following proves the text is the same. It does not prove that the link was right to begin with, or that a change elsewhere has not altered what the code means.
- The map in the replay is mechanical, with one made-up rule per statement.

## Replay

```sh
eng=$(mktemp -d) && cp candidate/lab.cjs "$eng" && (cd "$eng" && npm install --ignore-scripts acorn@8.15.0)
node check.cjs "$eng/lab.cjs"
git clone https://github.com/JKershaw/Harbour harbour
node replay.cjs "$eng/lab.cjs" harbour cc15469 872b16d
```
