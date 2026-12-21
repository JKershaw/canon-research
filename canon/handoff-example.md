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
