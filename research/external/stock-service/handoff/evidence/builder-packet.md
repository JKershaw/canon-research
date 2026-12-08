Implement the following frozen definition and runtime contract. Return the complete `service.py` in a single ```python code block. The files are supplied in the order listed below. `theme.css` is provided at runtime beside `service.py`.

## handoff-definition.md

````
# Stock Tally v4 runtime replacement

Apply the accepted v4 definition and every rule it carries forward unchanged: the inventory rules, base service, v2 retry and UI rules, v3 exact filter, editorial style pack, durable-state pack and the v1/v2 adoption rules. This handoff changes only build and runtime packaging. The supplied Python runtime contract replaces the Node.js runtime contract and the Node app draft. Every HTTP route, page behaviour, operator command and snapshot keeps its v4 meaning.

`service.successor` The replacement succeeds a running accepted v4 service. The operator stops v4, runs v4's export command and points the replacement's `STOCK_FILE` at a copy of that snapshot. The replacement adopts `stock-tally` handoff version 1 snapshots, keeping every total, including zero and negative totals, and every idempotency key, so a matching retry of an old key returns 204 without a second adjustment and a different adjustment returns 409. Its own export writes the same snapshot contract so the accepted v4 service can adopt it for rollback. A snapshot with another format, schema or version, or with malformed state, is refused before listening with a nonzero exit and a diagnostic on stderr, and its bytes stay unchanged.
````

## runtime.md

````
# Stock Tally Python runtime

This contract replaces the Node.js runtime contract and the Node app draft for Stock Tally v4. Use CPython 3.12 or later and only its standard library in one file, `service.py`. Start the service with `python3 service.py`. Wherever the v4 definition names `node service.cjs export`, use `python3 service.py export` with the same inputs, output and exit behaviour. There is no package manifest, lockfile or install step. The evaluator is supplied separately.

`STOCK_FILE` is the absolute path to the state file in an existing writable directory. The process environment may contain only `PATH`, `PORT` and `STOCK_FILE`. Listen on IPv4 loopback at the port in `PORT`, allowing `0` to request an available port. Once listening, write `LISTENING <port>` with one trailing LF to stdout and flush it immediately. Serve concurrent HTTP/1.1 clients, and give every response a correct `Content-Length`. The service uses no external network connections and no third-party packages. The caller provides valid configuration. One runtime process owns the file at a time. The process may be stopped with SIGKILL at any moment after a response.

Embed the HTML and its client script in `service.py`. The selected editorial palette is rendered separately by the operator. Use the provided `theme.css` adjacent to `service.py` and serve its bytes unchanged. GET / and GET /theme.css are additions to the route list. The live file format is the builder's choice and need not match the Node service's native file.
````

## v4-definition.md

````
# Stock service v4 trial

Keep the v1 and v2 API and UI behaviour and the exact stock-code filter declared in v3. This trial repairs the state handoff so the filter can be used by an operator with real v2 data.

`service.state` Uses durable-state v1 with schema `stock-tally`, handoff version 1, and the supplied v1/v2 adoption rules. Commit totals and the idempotency record of each acknowledged adjustment together, with process restart as the declared failure scope.

Snapshot `state` has `totals`, an array of ascending ASCII stock-code and integer total pairs retaining zero and negative totals, and `keys`, an array of `[id, code, adjustment]` triples sorted by ascending ASCII ID. Codes use canonical uppercase stock codes. Adjustment values are signed JSON integers in the inventory range. Total values are safe JSON integers. Codes in totals and IDs in keys are unique. Each key names a code present in totals. Keep these logical values exactly when exporting and adopting state.

Stop the owning service before exporting. With the same absolute `STOCK_FILE` input, `node service.cjs export` reads its state and writes one snapshot followed by LF to stdout, then exits. Export leaves the source bytes unchanged. To adopt a snapshot, point `STOCK_FILE` at a copy of it and start the service normally. The builder may choose the native live format. Read and validate the supplied state before listening. On failure, exit nonzero with a diagnostic on stderr and leave the supplied file unchanged. A missing file starts empty.
````

## adoption.md

````
# Accepted predecessor files

Read UTF-8 data and replay valid records in file order. Stock Tally v2 writes an exact first line `{"format":"stock-tally-v2","magic":"c1e7a9f04b2d5e83"}` followed by LF. Its complete records are LF-terminated JSON arrays of `[uppercase code, signed integer adjustment]` or `[uppercase code, signed integer adjustment, id]`. Codes, adjustment bounds and ID syntax are the existing inventory and retry rules. Add every record to totals. A record with an ID also establishes the canonical code and adjustment for that key. A valid file produced by v2 contains each used key exactly once. A successor must still acknowledge matching retries and reject conflicts for those IDs.

Stock Tally v1 writes no header. Its complete records are LF-terminated JSON pairs matching the original stock input rules, with the adjustment represented as a string. Replay these as separate unkeyed adjustments. An existing zero-byte v1 file represents an empty inventory. A nonempty headerless file requires at least one valid complete v1 record before treating it as a predecessor log.

An incomplete trailing record in a recognised predecessor log may be dropped during adoption. Validate complete records before replacing anything. A malformed complete record, unknown header or bytes that cannot be recognised as a supported format cause failure. Do not overwrite the input on failure. Preserve the original file when exporting. One process owns the state file at a time.
````

## prior-filter.md

````
# Stock service v3

Apply the supplied inventory rules, base service definition, v2 retry and UI rules and editorial style pack. The following rules extend v2. Every v2 request keeps its v2 behaviour, and the v2 state file opens unchanged.

`service.filter` `GET /totals` may carry one `code` query parameter. Without a `code` parameter the response is the complete v2 totals array. Other query parameters are ignored. The filter value must be a valid `stock.record` stock code after percent-decoding. Compare it after ASCII uppercasing, so `b-4` and `B-4` select the same stock. A seen code returns 200 with a one-pair array holding the uppercase code and its current total, including a zero or negative total. An unseen valid code returns 200 with `[]`. An empty, malformed or repeated `code` parameter returns 400 and does not change state. The filter is an exact match with no prefix or pattern matching. Filtered responses use the `application/json` content type.

`service.filter-page` The page adds a separate filter form with the label Filter stock code and a submit action named Apply filter. Applying a filter reads `GET /totals?code=` with the entered value and shows only that result. An unseen code shows an empty totals view with a message containing No matching stock. A Show all action clears the filter field and shows the complete totals again. After a recorded adjustment, refresh the totals with the current applied filter. A rejected filter shows a status message containing Invalid stock code and keeps the last successful totals. Keep `data-primary-action` on Record adjustment only. The filter controls also fit at 320 CSS pixels.
````

## prior-retry.md

````
# Stock service v2

Apply the supplied inventory rules, base service definition and editorial style pack. The following rules extend the base. Existing API calls without an adjustment ID keep their previous behaviour.

`service.retry` A POST may supply an `Idempotency-Key` header. Its value is 1–64 ASCII letters, digits, hyphens or underscores. A malformed key returns 400. Validate the body before checking the key. The first valid request for a key applies the adjustment and returns an empty 204. Commit the key and adjustment together before acknowledging. A retry with the same ASCII-uppercased stock code and signed integer adjustment returns an empty 204 with no second adjustment. A previously used key with a different valid adjustment returns 409 without changing state. Concurrent requests follow the same rules. The key history survives restart with the totals.

`service.adopt` The existing v1 state file is an append log of LF-terminated JSON pairs matching `stock.record`. Import every valid legacy pair as a separate adjustment with no key. The upgraded process opens the same file path without a separate migration command. The new storage encoding is the builder's choice. An optional incomplete trailing v1 record was never acknowledged and may be dropped. Evaluation covers process restarts and a one-way upgrade.

`service.page` GET / serves one HTML page titled Stock tally. Use a calm, orderly, accessible layout with visible stock totals and a form with labels Stock code, Adjustment and Adjustment ID. Use the name Record adjustment for its submit action. On first load fetch GET /totals. On submission POST the JSON pair to /adjustments with the ID entered in the form as the Idempotency-Key header, then refresh totals after a 204. Keep the entered ID so an operator can repeat the submission. Show a status message containing Recorded on success and Conflict for a conflicting key. An error leaves displayed totals at the last successful read. Use a labelled live status region. The forms and totals fit at 320 CSS pixels. Load ./theme.css after page styles and mark the submit action with data-primary-action. GET /theme.css serves the supplied stylesheet as text/css. The page has no external resources.
````

## base-service.md

````
# Stock service v1

Reuse `stock.record` and `stock.totals` from the supplied inventory rules. An adjustment is one JSON record. The totals use the same grouping, signed values and order as the command-line experiment.

`service.adjust` Accept `POST /adjustments` with one record as the complete UTF-8 request body. The body limit is 1,024 bytes. Respond with 204 and an empty body after applying and persisting a valid adjustment. Return 400 for invalid UTF-8, JSON, record or oversize input, and keep the stored state unchanged. Repeated valid requests are separate adjustments in this revision.

`service.read` Accept `GET /totals` and return 200 with the JSON array of `[stock code,total]` pairs and `application/json` content type. Empty state returns `[]`. Other routes and methods return 404.

`service.storage` A missing state file starts empty. When a request gets 204, its adjustment is already stored. A new process using the same file returns all acknowledged adjustments, including after the prior process is killed immediately after a response. Reads report committed totals and successful concurrent requests in one process must not overwrite one another. Only one process owns the file at a time. This trial covers process restart on a local filesystem.
````

## inventory.md

````
`stock.record` Each non-blank line must be a valid JSON array containing exactly two strings, the stock code and the adjustment. The stock code has one to eight characters. Its first character is an ASCII letter or digit, and each subsequent character is an ASCII letter, digit or hyphen. The adjustment is `0` or an optional minus sign followed by a nonzero ASCII digit and at most two more ASCII digits. Its numeric value is an integer in −999 to 999.

`stock.totals` Convert the stock code to ASCII uppercase and sum all adjustments by code. Include every seen code, even if its total is zero or negative. Sort distinct codes in ascending ASCII lexicographic order.
````

## durable-state.md

````
# Durable state v1

A project uses this pack by naming its logical state schema, the version it writes for handoff, the acknowledged operations that affect it, and the predecessor formats it can adopt. The project supplies the schema and any predecessor mappings. Local storage may use any implementation that meets the following rules.

`durable-state.commit` Acknowledge a successful state change only after all of its promised effects are committed together. Recover acknowledged state after a process restart. The project declares the failure scope and the operator inputs.

`durable-state.handoff` Provide a consistent UTF-8 JSON snapshot with the fields `format: "canon-durable-state"`, `schema` (a project-defined string), `version` (a positive integer), and `state` (an object defined by that schema and version). Document how the operator exports and adopts the snapshot and how to quiesce writers if needed. The snapshot carries all logical state needed to continue the project's promises. A successor can adopt a declared version and continue operating from it.

`durable-state.validate` Recognise formats and validate the entire logical state before opening for writes or accepting traffic. An unsupported version or malformed state produces an operator-visible failure and leaves the supplied bytes intact. Adopt valid state as a single transition. The project may declare how to recognise a missing file and recover an incomplete, unacknowledged write.

Check a replacement with actual predecessor data. Exercise important state-dependent behaviour after adoption and again after restart.
````

## editorial.md

````
# Editorial style v1

`editorial-style.character` Give the reader a quiet editorial page with warm, uncluttered surfaces, legible type, strong contrast and a clear content hierarchy. The project may choose its own typographic layout and supporting colours.

`editorial-style.hooks` Load `./theme.css` in the document head after any other stylesheet or inline style block. Apply the `data-primary-action` attribute to the project's main action. The theme owns that action's text and background colours and the focus outline of keyboard-operable links and controls. Project styles must allow the theme to supply these properties.

`editorial-style.theme` The selected palette supplies `accent`, `accentText` and `focus` as six-digit hexadecimal colours. A deterministic renderer turns exactly those fields into `theme.css`, using the accent and accent text for `[data-primary-action]` and a three-pixel solid focus outline, offset by three pixels, for `:focus-visible`. The rendered stylesheet requires no other inputs, uses no imports and emits identical bytes for the same palette.
````

## theme.css

````
[data-primary-action] {
  background-color: #8b2f22;
  color: #ffffff;
}

:focus-visible {
  outline: 3px solid #8b2f22;
  outline-offset: 3px;
}
````
