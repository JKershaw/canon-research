# Stock service v1

Reuse `stock.record` and `stock.totals` from the supplied inventory rules. An adjustment is one JSON record. The totals use the same grouping, signed values and order as the command-line experiment.

`service.adjust` Accept `POST /adjustments` with one record as the complete UTF-8 request body. The body limit is 1,024 bytes. Respond with 204 and an empty body after applying and persisting a valid adjustment. Return 400 for invalid UTF-8, JSON, record or oversize input, and keep the stored state unchanged. Repeated valid requests are separate adjustments in this revision.

`service.read` Accept `GET /totals` and return 200 with the JSON array of `[stock code,total]` pairs and `application/json` content type. Empty state returns `[]`. Other routes and methods return 404.

`service.storage` A missing state file starts empty. When a request gets 204, its adjustment is already stored. A new process using the same file returns all acknowledged adjustments, including after the prior process is killed immediately after a response. Reads report committed totals and successful concurrent requests in one process must not overwrite one another. Only one process owns the file at a time. This trial covers process restart on a local filesystem.
