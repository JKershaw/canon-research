# Stock service v3 (exploratory, problem found)

The [v3 definition](definition.md) adds an exact `code` filter to `GET /totals` and to the page. The filter is case-insensitive, an unseen code returns `[]`, and Show all resets the view. The [frozen inputs](inputs.sha256) pin it with the v1 and v2 rules and the packs. One tool-free Claude Code request in an empty directory returned [service.cjs](service.cjs), extracted unchanged from the [raw response](builder-response.txt). [Receipt](receipt.json)

Against the candidate, the v1 scenarios passed 4 of 4 and the v2 API and browser check passed 6 of 6. The filter passed 18 API requests and one 320 px browser scenario on state written by v3. The upgrade from v2 failed. v3 read a state file written by v2 as empty, because v2's storage encoding was left to its builder and was recorded only in the withheld v2 source. The next revision should freeze the v2 state encoding as a v3 input before rebuilding. The candidate has not been patched. [Results](evaluation.json)

Run with Node 24 and Python Playwright: `CHROMIUM=/path/to/chromium python3 check.py`.

## Operator handoff

Harbour dispatch `35e99812-438b-4b83-9152-8119f7f4a4ac` ran the first V1 trial with a new operator. The [operator report](handoff.json) records tooling substitutions, test counts and handoff gaps. A local replay with Node v24.22.3 confirmed the counterexample. With the same temporary state file, v2 reported `USB-C = 3` and v3 returned `[]`. Opening the file with v3 left its bytes intact. This candidate was rejected and the trial sequence stopped here.
