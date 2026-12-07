# Stock service runtime

Use Node.js 24 and its standard library in one CommonJS file `service.cjs`. Start with `node service.cjs` or the supplied `npm start` command. The evaluator and package metadata are supplied separately. `STOCK_FILE` is the absolute path to the state file in an existing writable directory. Listen on IPv4 loopback at the port in `PORT`, allowing `0` to request an available port. Once listening, write `LISTENING <port>` with one trailing LF to stdout. The service uses no external network connections or external dependencies. The caller provides valid configuration. One runtime process owns the file at a time.

Embed the HTML and its client script in service.cjs. The selected editorial palette is rendered separately by the operator. Use the provided theme.css adjacent to service.cjs and serve its bytes unchanged. GET / and GET /theme.css are additions to the route list.
