# Canon core self-description pilot

Exploratory, same-author experiment, 5 December 2026. No repository changes. Target is the unchanged 97-line lab/lab.cjs, SHA-256 a8cd64928ac37e56de71c7ba249ba284fbdd9ab1619eee01f6c69ce6e8723b3a, with Node 22.16.0 and the baseline bundled Acorn. Acorn is an external dependency of the scoped core. A directory symlink keeps the dependency outside the engine's recursive discovery scope. The scope is not the entire lab. The fixture is the baseline clamp example; cases.cjs is test evidence excluded by the current engine's discovery rule. The spec is a first-pass summary, not a complete behavioural contract. Cases test selected properties; direct evidence links do not prove semantic accuracy. The same engine acts as auditor and subject; this is not independent reconstruction or validation.

Extract this directory alongside lab/ in a disposable clone of JKershaw/canon-research at 8efc0ee4a4df4b8763140c756b8af04ee9ea9d57. From the clone root (POSIX):

```sh
cp lab/lab.cjs canon-self-pilot/lab.cjs
ln -s ../lab/vendor canon-self-pilot/vendor
node lab/lab.cjs audit canon-self-pilot > /tmp/canon-outer.json
node -e 'const {audit}=require("./canon-self-pilot/lab.cjs");const r=audit("./canon-self-pilot");console.log(JSON.stringify({...r,files:r.files.map(({source,...f})=>f)},null,2))' > /tmp/canon-inner.json
cmp /tmp/canon-outer.json /tmp/canon-inner.json
cmp canon-self-pilot/result.json /tmp/canon-inner.json
# Expected failure: the CLI is executing before module.exports is assigned.
node canon-self-pilot/lab.cjs audit canon-self-pilot > /tmp/canon-self-cli.json
# Previous command exits 1; compare the saved failure report separately.
cmp canon-self-pilot/self-cli-failure.json /tmp/canon-self-cli.json
```

The external CLI audit and the self-audit through the imported module returned 14 definitions, 20 anchors, 2265/2265 mapped syntax tokens, 7/7 passing test groups and no errors or warnings. Reports were byte identical. Direct self-audit via the target CLI instead fails because cases.cjs imports the very module whose CLI has not yet reached its module.exports assignment. This is a circular initialization issue, not a missing coverage issue. The failure report is retained. The next experiment should freeze the specification, isolate a fresh reconstruction agent from original code, mappings and evaluator outputs, then compare both auditors on independent positive, negative and stress fixtures, including their own source. Do not treat self-approval as proof of correctness.
