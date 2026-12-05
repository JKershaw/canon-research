# Historical baseline manifest

Status: original artefacts recovered locally on 5 December 2026; repository import pending. The original ZIPs must be stored unchanged under archives/ and the second-round tree extracted under lab/. Preserve all bundled license texts and dependency source. No source rewrite or restructuring is part of this import.

| Archive | SHA-256 |
|---|---|
| spec-graph-lab.zip | 1b73051fcbbe8b837eebfbfc4a82e97b9fddf6b258a854993277d5863240c346 |
| spec-graph-lab-v2.zip | ad303609857dcf582c5580a5a20ef2be5d9f1bf8a4febd6529dea95003562b1c |

After import, run from lab/ on Node.js 22.16.0:

```sh
for d in examples/*; do node lab.cjs audit "$d" || exit; done
sha256sum -c reconstruction/css/frozen.sha256
HOLDOUT=1 node reconstruction/css/compare.cjs v1 v2 v3
node reconstruction/css/depth.cjs
```

Run on a disposable copy to avoid overwriting historical outputs. The original second-round README.md and ROUND-2.md contain full limitations and methods. They supersede this summary for the historical record.

## Local verification, 5 December 2026

On Node.js 22.16.0, all seven example audits exited successfully; all seven frozen CSS files matched hashes. Re-running the comparator reproduced 19,035, 1,703 and 0 development differences and 7,275, 786 and 0 held-back differences; unit suites had zero differences for all revisions. The upstream parser succeeded at depths 100, 1,000, 2,000, 5,000 and 10,000; reconstructed parser succeeded through 2,000 and threw RangeError at 5,000 and 10,000. These observations are finite test results, not proof of equivalence. First-round rewrite controls were not rerun in this verification.

The local runtime lacks direct GitHub connectivity; connector writes are text-based and do not accept local archive paths. The original ZIPs and extracted tree therefore require an import from a git-capable environment or manual upload. Do not silently substitute newly authored files for historical evidence.
