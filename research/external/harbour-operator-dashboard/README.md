# Harbour snapshot dashboard (Canon V1 trial 2)

Job: when the operator opens a saved workspace snapshot, see what is waiting, what needs attention and what finished recently. A static, read-only page; no network requests; snapshot values handled as text.

## Trial

- [Definition and input format](v1/definition.md) (`harbour-dashboard-snapshot/1`), frozen at local commit `c52dbf1`, sha256 `a764643a…1cb798`.
- One fresh tool-free build: `claude -p --tools "" --no-session-persistence --model claude-opus-5-5` in an empty temporary directory, given only the definition. Returned [page](v1/index.html) preserved byte for byte, sha256 `f8a0696d…9c50`. [Receipt](v1/receipt.json)
- [Evaluator](v1/check.mjs): synthetic fixtures (waiting, blocked via status and via stepState, quiet with the 15-minute boundary, missing and unparseable activity, completions inside, at and beyond 24 h, unknown completion, other status, hostile title, URL field, heartbeat host fields, partial list with total and truncated without total, four invalid inputs and recovery), Chromium 143 at 320, 390 and 1440 px, request and page-error monitoring. Result 71/71. [Evaluation](v1/evaluation.json). A 14-minute quiet-threshold mutant failed 4 checks.
- Live: one private snapshot through the local broker using the documented commands; dashboard counts matched an independent script count. Only aggregates were reported; the snapshot is not committed.

## Limitations

- Same operator wrote definition and evaluator and saw the live response shape; not an independent reconstruction. Default Claude Code framing was present, so the build is exploratory.
- `GET /api/proxy/dispatch` returned a first page (20 of 36) with `truncated: false`. The dashboard flags this from `total`, but counts cover only the listed items; waiting or blocked work outside the page would be missed.
- The status vocabulary beyond `done` and `taken` was not observed live; other values were taken from the definition and land in "Other".
- Snapshot age uses the viewer clock; classifications use `capturedAt`.

## Replay

```sh
tmp=$(mktemp -d) && cp v1/check.mjs "$tmp" && cd "$tmp" && npm init -y >/dev/null && npm i playwright-core@1.57.0
node check.mjs /path/to/v1/index.html   # needs a cached Playwright Chromium
```

The follow-up shows workspace-wide queue counts alongside the paginated recent list. [Dashboard v2](v2/README.md)
