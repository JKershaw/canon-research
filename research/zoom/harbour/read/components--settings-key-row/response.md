## Surface

Renders the expandable rows for keys that can get into a workspace, as HTML strings for the Settings pages. There is one renderer for ordinary keys and one for short-lived keys (copied prompts and keys made for runs). Each row opens to show details and a way to revoke the key.

The module is pure: it reads no files, stores, environment variables or clock, and makes no requests. The markup it returns contains a revoke form that targets the key's DELETE route.

### Exports

**`keyRow(k, { now, cancelHref, testid })` → HTML string**

Renders one ordinary key. `testid` is optional and defaults to `settings-key-` followed by `k.source`.

**`runKeyRow(k, { now, cancelHref })` → HTML string**

Renders one short-lived key lineage.

Options:
- `now`: the current time, supplied by the caller and passed to every relative-time call.
- `cancelHref`: the page that Cancel returns to.

Fields read from `k` by both functions:
- `name`, `label`, `kind`: text. `name` and `label` may be missing.
- `can`: text saying what the key can do.
- `expiresAt`, `lastUsedAt`: ISO time, or empty.
- `revoke`: `{ allowed, route, ownerOnlyNote }`. `route` is used when `allowed` is true, `ownerOnlyNote` when it is not.

Read by `keyRow` only:
- `source`: used in the default test id.
- `hasOwner`, `waiting`: booleans.

Read by `runKeyRow` only:
- `id`: the key's id.
- `ticket`: optional task identifier the key is held to.
- `madeBy`: the value `run` means Harbour made the key for a run. Anything else means a person copied it.
- `copy`: optional `{ copiedAt, pickedUp, pickedUpAt, pickedUpFrom, lastUsedAt, triedAgain }`. It is absent for older keys with no copy behind them.

### Imports from the project

- `../utils/html.js`: `escapeHtml(text)`, which escapes text for HTML content and attributes.
- `../render.js`: `formatRelativeTime(iso, now)`, which returns a relative-time phrase that is placed after words such as "expires" or "last used".
- `./settings-row.js`: `drillRow({ label, value, flagHtml, bodyHtml, testid, attrs })`, which returns the expandable row's HTML. `label` and `value` are passed as plain, unescaped text. `flagHtml` and `bodyHtml` are ready-made HTML. `attrs` is a raw attribute string that begins with a space, and only `runKeyRow` passes it.
- `./settings-ask.js`: `askInPlace({ summary, willHappen, transport, method, action, confirmLabel, tone, cancelHref, testid })`, which returns the HTML of an in-place question with Confirm and Cancel. All values are passed as plain text.

Styles live in `public/settings.css`, so the class names below must match exactly.

## Rules

### Both rows

- The row label is `name`, else `label`, else `kind`.
- The expiry phrase is `expires {relative time}`, or `no expiry` when there is no expiry time.
- The last-use phrase is `last used {relative time}`, or `never used` when there is no last-use time.
- Every ` · ` separator is a middle dot with a space on each side.
- When `revoke.allowed` is true, the body ends with an `askInPlace` with summary `Revoke this key`, transport `script`, method `DELETE`, action `revoke.route`, confirm label `Revoke key`, tone `red`, and the caller's `cancelHref`.
- When `revoke.allowed` is false, the body ends instead with a `<p class="settings-note">` holding the escaped `ownerOnlyNote`.
- The revoke ask's test id is `settings-key-revoke` in `keyRow` and `settings-run-key-revoke` in `runKeyRow`. The owner-only note's test id is `settings-key-owner-only` and `settings-run-key-owner-only` respectively.
- The default `willHappen` text is `Anything using this key stops working. This cannot be undone.`

### `keyRow`

- The row value is `{kind} · {expiry phrase} · {last-use phrase}`.
- A caller-supplied `testid` changes only the row's own test id. The test ids inside the row stay fixed.
- Flags appear in this order, and both can show: `no owner · re-issue` when `hasOwner` is falsy (including missing), then `waiting to be used` when `waiting` is true.
- Each flag is its own `<span class="settings-row-flag" data-testid="settings-key-flag">`, with nothing between them.
- The body opens with a `<p class="settings-ask-text">` holding `can`, followed by ` · {label}` when there is a label. The label is shown here even if it is already serving as the row label.
- It always uses the default `willHappen` text.

### `runKeyRow`

- The row's test id is always `settings-run-key`, and the row carries a `data-key-id` attribute with the escaped `id`.
- The raw `label` is never shown, except as the row label when `name` is missing.
- With a `copy`, the row value is `{kind} · {copied phrase} · {pick-up phrase}`. Without one, it is `{kind} · {last-use phrase}`. Expiry appears only in the body in both cases.
- The copied phrase is `copied {relative time}`, or just `copied` when `copiedAt` is missing. For `madeBy` equal to `run`, the word is `made` instead of `copied`.
- The pick-up phrase is `not picked up yet` when `pickedUp` is falsy, `picked up {relative time}` when `pickedUpAt` is known, and otherwise `picked up`.
- With a `copy`, last use comes from `copy.lastUsedAt` (use across the whole lineage), not from the key's own `lastUsedAt`. Expiry always comes from the key's `expiresAt`.
- The body's first paragraph is `<p class="settings-ask-text" data-testid="settings-run-key-can">` holding `can`. When `ticket` is set, it is followed by ` · ` and a `<span data-testid="settings-run-key-ticket">` reading `for {ticket}`.
- The body's second paragraph is `<p class="settings-ask-text settings-run-key-facts">` holding the facts joined by ` · `. The revoke block follows it.
- With a `copy`, the facts are, in order: copied, pick-up, last use, expiry. Without one, they are last use, then expiry.
- Each fact is a `<span class="settings-run-key-fact">` with test id `settings-run-key-copied`, `settings-run-key-pickup`, `settings-run-key-used` or `settings-run-key-expiry`.
- When the key is picked up and `copy.pickedUpFrom` is present, the pick-up fact continues with ` from ` and the escaped address in `<span class="settings-run-key-address" data-testid="settings-run-key-address">`. The address appears only in the body, never in the row value.
- An address on a key that is not picked up is ignored.
- The renderer makes no check on who is viewing. The key list includes the address only for viewers allowed to see it, so its presence is the permission.
- When `copy.triedAgain` is true, the row has one flag reading `tried again`: a `<span class="settings-row-flag" data-testid="settings-run-key-tried-again">` with the title `Someone presented this copy again after it was picked up. The second try was refused.`
- The "no owner" and "waiting" flags are never shown on this row.
- With a `copy`, the `willHappen` text is `This copy and every key picked up with it stop working. This cannot be undone.` For `madeBy` equal to `run`, it begins `This run key` instead of `This copy`. Without a `copy`, the default text is used even when `madeBy` is `run`.