# Historical baseline manifest

The original artefacts were recovered locally on 5 December 2026 and verified for repository import that day. The ZIPs are preserved under `archives/`, and all 115 files under `lab/` match the second-round ZIP byte for byte, including historical results, bundled source and license notices. The 97-line `lab.cjs` is byte-identical in both rounds (SHA-256 `a8cd64928ac37e56de71c7ba249ba284fbdd9ab1619eee01f6c69ce6e8723b3a`).

| Archive | Verified SHA-256 |
|---|---|
| [spec-graph-lab.zip](../archives/spec-graph-lab.zip) | `1b73051fcbbe8b837eebfbfc4a82e97b9fddf6b258a854993277d5863240c346` |
| [spec-graph-lab-v2.zip](../archives/spec-graph-lab-v2.zip) | `ad303609857dcf582c5580a5a20ef2be5d9f1bf8a4febd6529dea95003562b1c` |

## Upstream provenance and publication

All six bundled license notices match those in the corresponding npm releases byte for byte. The registry SHA-512 integrity values matched the downloaded release tarballs. The three first-round source hashes in the lab README and all 52 second-round source hashes in the upstream manifest also matched. The two bundled `upstream-package.json` files matched the respective npm releases. [Lab README](../lab/README.md) · [Upstream source manifest](../lab/upstream-source-manifest.json)

| Package | Version | License | Source comparison | Release |
|---|---|---|---|---|
| ms | 2.1.3 | MIT | Exact match to npm and the official Node.js bundle | [npm](https://www.npmjs.com/package/ms/v/2.1.3) |
| brace-expansion | 2.0.1 | MIT | Exact match to the official Node.js bundle. The npm tarball has four additional trailing spaces on `index.js` line 107. | [npm](https://www.npmjs.com/package/brace-expansion/v/2.0.1) |
| balanced-match | 1.0.2 | MIT | Exact match to npm and the official Node.js bundle | [npm](https://www.npmjs.com/package/balanced-match/v/1.0.2) |
| postcss-value-parser | 4.2.0 | MIT | All five runtime JS files match npm | [npm](https://www.npmjs.com/package/postcss-value-parser/v/4.2.0) |
| semver | 7.6.3 | ISC | All 47 scoped runtime JS files match npm and the official Node.js bundle | [npm](https://www.npmjs.com/package/semver/v/7.6.3) |
| Acorn | 8.15.0 | MIT | `vendor/acorn.cjs` exactly matches `dist/acorn.js` from npm | [npm](https://www.npmjs.com/package/acorn/v/8.15.0) |

The official Linux x64 Node.js 22.16.0 release includes the first-round packages and semver in its npm dependency tree. The CSS parser and Acorn provenance was verified directly against their published npm releases. [Node.js 22.16.0 release](https://nodejs.org/dist/v22.16.0/)

The publication review covered both ZIPs and the extracted tree. The inventory contains experiment files and the identified upstream material. A targeted scan for credentials, local paths and contact data found only public upstream contact addresses in license notices and package metadata. The MIT and ISC notices are retained. Canon's own research material has no repository-wide reuse license at this revision.

## Reproduce both rounds

Run from the repository root in a POSIX shell with `unzip`, `sha256sum` and Node.js 22.16.0 on `PATH`. Compare the two ZIP hashes with the table above. The subshells run on disposable copies because the comparators, depth test and explorer builders write output files. The lab needs no package install or network access. `lab/examples/04-braces/node_modules/balanced-match/index.js` is part of the historical source and is required for the brace audit.

```sh
set -eu
node --version
sha256sum archives/spec-graph-lab.zip archives/spec-graph-lab-v2.zip

replay=$(mktemp -d)
unzip -q archives/spec-graph-lab.zip -d "$replay"
cp -R lab "$replay/round2"

(
  cd "$replay/spec-graph-lab"
  for d in examples/*; do node lab.cjs audit "$d" || exit; done
  node lab.cjs where examples/03-ms rounding
  node lab.cjs why examples/03-ms index.cjs 116
  node experiments.cjs > rerun-experiments.json
  node real-rewrite.cjs > rerun-real-rewrite.json
  cmp experiments.json rerun-experiments.json
  cmp real-rewrite.json rerun-real-rewrite.json
  node build-explorer.cjs
)

(
  cd "$replay/round2"
  for d in examples/*; do node lab.cjs audit "$d" || exit; done
  sha256sum -c reconstruction/css/frozen.sha256
  HOLDOUT=0 node reconstruction/css/compare.cjs v1 v2 v3
  HOLDOUT=1 node reconstruction/css/compare.cjs v1 v2 v3
  node reconstruction/css/depth.cjs
  node build-explorer.cjs
)

for f in results.json explorer.html ms-rewrite.patch.txt; do
  unzip -p archives/spec-graph-lab.zip "spec-graph-lab/$f" | cmp - "$replay/spec-graph-lab/$f"
done
for f in results.json explorer.html reconstruction/css/development.json \
  reconstruction/css/results.json reconstruction/css/depth.json; do
  cmp "lab/$f" "$replay/round2/$f"
done
```

The original [first-round archive](../archives/spec-graph-lab.zip), [lab README](../lab/README.md) and [round-two record](../lab/ROUND-2.md) are the primary sources for the methods and limitations. In particular, leave the known nonterminating brace expansion inputs out of the replay.

## Verification on 5 December 2026

The import verification used Node.js 22.16.0 on Linux x86-64, with V8 `12.4.254.21-node.26`, an 8 MiB shell stack limit and no Node stack-size override. Each Node invocation had a 60-second timeout. The earlier pre-import check covered round two. This replay also covered the first-round controls and rewrite.

- All four first-round and seven second-round audits passed with 100% scoped syntax-token coverage. Round one reproduced 24 passing test groups and round two reproduced 46. Semver retained its three warnings for leaves without a directly linked passing test (`exports`, `constants` and `debug`). The first-round `where` and `why` queries returned the documented rounding definition and its source links. [Round-two audit report](../lab/results.json)
- The first-round clamp control report, `ms` rewrite report and saved replacement text reproduced byte for byte. Swapping two valid anchors still passed the clamp audit despite tracing the two rules incorrectly. The rewrite still changed `clamp(-0, +0, 1)` from `-0` to `+0`. The `ms` formatting rewrite matched all 40,366 comparisons and reduced syntax tokens from 586 to 536. [Clamp controls](../lab/experiments.json) · [ms rewrite report](../lab/real-rewrite.json)
- All seven frozen CSS hashes matched. The development mismatch counts were 19,035, 1,703 and 0 out of 24,762, and the held-back counts were 7,275, 786 and 0 out of 8,334. Every revision matched all 3,012 unit cases. Both comparison reports reproduced byte for byte, including mismatch categories and sampled inputs. [Frozen hashes](../lab/reconstruction/css/frozen.sha256) · [Development report](../lab/reconstruction/css/development.json) · [Held-back report](../lab/reconstruction/css/results.json)
- The parse-only depth report reproduced byte for byte. The upstream CSS parser reached each of the five tested depths. The v3 reconstruction reached 2,000 and threw `RangeError` at 5,000 and 10,000. The threshold depends on the runtime and stack settings. [Depth report](../lab/reconstruction/css/depth.json)
- Both generated audit JSON files and both explorer HTML files reproduced byte for byte. The explorers' inline JavaScript passed a syntax check. Browser interaction was outside this replay. [Round-two explorer](../lab/explorer.html)

The archived brace-expansion whitespace differs from the npm tarball as described above. The saved experimental outputs all agreed with the replay. The CSS reconstruction was conducted with prior exposure to the upstream source, and its agreement applies to the tested inputs. Structural coverage measures mapped tokens. Independent reconstruction, complete behavioural equivalence and semantic correctness of the mappings remain unestablished.
