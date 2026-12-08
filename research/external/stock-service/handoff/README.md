# Stock Tally v4 runtime replacement and recovery drill

Canon V1 trial 4 hands an evolved stateful application to another builder. The accepted [v4 service](../v4/README.md) keeps its behaviour. Only the build and runtime packaging change: a Python 3.12+ standard-library [runtime contract](runtime.md) replaces the Node.js runtime contract and the Node app draft. The [handoff definition](definition.md) states this and adds no product features. Moving live state still uses v4's own export command and the `stock-tally` version 1 snapshot.

## Frozen inputs

The builder packet held the handoff definition, the runtime contract and the unchanged v4, adoption, v3 filter, v2 retry/UI, base service and inventory rules. It also held the durable-state and editorial style packs and the existing deterministic `theme.css` bytes (`52acb43f…`, identical to v2–v4). No source, evaluator, earlier builder output or Node pack was included. These files were committed locally as `7476630` before the builder call. That commit was not pushed. [Hashes](inputs.sha256) · [Builder packet](evidence/builder-packet.md)

## Builder

One fresh Claude Opus 5.5 request ran in an empty directory, with no tools and no earlier messages:

```
claude -p --model claude-opus-5-5 --tools "" --strict-mcp-config --no-session-persistence --output-format json < packet.md
```

Claude Code 2.1.336 completed it in one turn. It took 322 s and produced 39,400 output tokens, 25,940 of them thinking tokens, at a reported cost of $0.85. The response held one Python block. That block was saved as [`service.py`](service.py) with only a trailing LF added: 33,251 bytes, SHA-256 `d583169f…`. The file was not edited. The builder chose a live file that always holds one complete snapshot, rewritten via temporary file, fsync and `os.replace` before each 204. Claude Code adds its own system context, so this is an exploratory build and not an independent rebuild. [Response](evidence/builder-response.md) · [Receipt](evidence/receipt.json)

## Trial check

[`check.py`](check.py) runs the accepted v4 `service.cjs` and the candidate side by side on disposable files. All 11 checks passed on Python 3.12.5, Node v25.9.0 and Playwright Chromium 149.0.7827.55. [Result](evidence/trial.json)

1. v4 wrote a fresh file over HTTP with mixed records: unkeyed and keyed adjustments (`old-ack`, `old-2`), a zero balance (`B-4`) and a negative one (`Z9`). The state survived a v4 restart.
2. `node service.cjs export` produced the expected snapshot and left the live file's bytes unchanged.
3. The replacement adopted that export into a fresh file. Totals kept the zero and negative balances. The exact filter passed over HTTP: case, percent-decoding, unseen codes, empty, malformed and repeated parameters, and ignored parameters.
4. Old keys gave 204 on a matching retry and 409 on a conflict. New unkeyed and keyed changes were accepted. Bad keys and records returned 400, and theme bytes and 404s matched.
5. In the UI at 320 px, the filter showed `B-4` at 0. An old key was retried and conflicted through the form. A new keyed change was recorded under the filter. Invalid and no-match filters, Show all, the theme colour and the absence of horizontal overflow all passed.
6. After a forced kill and restart, old and new totals and keys kept their retry and conflict behaviour.
7. `python3 service.py export` left its file unchanged and wrote the v4 snapshot contract. The accepted v4 service adopted that snapshot and kept old and new keys across two runs.
8. **Recovery drill:** a disposable copy of the v4 export with `version: 2` was refused before listening. It exited 1 with `stock-tally: refusing to start: unsupported stock-tally snapshot version 2` and left the bytes unchanged. Wrong schema, wrong format and malformed state (a key naming an absent code) were also refused, and their bytes were unchanged.
9. **Switch-back:** the held v4 live file still had its recorded hash `7ff520be…`. v4 restarted on it with the old totals, 204 on old-key retries and 409 on conflicts.

## Earlier suites

The v1, v2, v3 and v4 evaluators also passed on the candidate. They ran from temporary copies in which only the launch path was changed: `python3` for `.py` sources, `service.py` for the candidate and the Chromium path. Fixtures and assertions were unchanged. Predecessor fixtures were still written by the original Node v1 and v2 services. [Launch diff](evidence/evaluator-launch.diff) · [v1](evidence/regression-v1.json) · [v2](evidence/regression-v2.json) · [v3](evidence/regression-v3.json) · [v4](evidence/regression-v4.txt)

## Limitations

- Node was v25.9.0, not the pinned 24.x. The v1 report's `runtime` field prints the Node version even though the candidate ran on Python 3.12.5.
- Chromium was Playwright build 1228 (149.0.7827.55) under Python Playwright 1.65.3, in a disposable virtual environment.
- This trial covers forced process stops on a local macOS filesystem. Power loss, concurrent owners and large state were not tested. The candidate rewrites the whole snapshot on every write.
- The finite checks show agreement on these scenarios, not equivalence. The builder's strict readings, such as refusing extra snapshot fields and lowercase v2 codes, were not compared with v4 beyond the existing suites.
- `--strict-mcp-config` was added to the command used in trial 3. Builder context is exploratory.
- All data was disposable. No production data, pushes or global installs were used.
