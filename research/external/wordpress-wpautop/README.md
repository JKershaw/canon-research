# Rebuilding wpautop from a definition

This trial tests whether a frozen Canon definition carries the observable behaviour of WordPress `wpautop()`, the legacy formatter that turns blank-line-separated text into `<p>` paragraphs and single newlines into `<br />`. The oracle is the original PHP, unmodified. The candidate is JavaScript on Node, built in one tool-free request from the definition and interface alone. This is **packet-only exploratory** evidence. It makes no claim of verified independence and does not show equivalence beyond the finite corpus.

**Round 2:** a fresh child built from a revised `autop.empty` (guard-only trim) and agreed on 1712/1712 (+134, 0 regressions) on the same corpus. That is regression evidence only. See [round-2/README.md](round-2/README.md).

## Provenance

- WordPress 7.2, GPL-2.0-or-later. The official release zip's sha1 matches the published `.sha1`.
- `wp-includes/formatting.php` has SHA-256 `dd468d58…191a68d`. It is byte-identical to [wordpress-develop tag 7.2.0 @ `790d8baf`](https://github.com/WordPress/wordpress-develop/blob/790d8bafc313b3d151e7bb8f0e87749a56c2038e/src/wp-includes/formatting.php#L446-L605).
- Functions in scope: `wpautop`, `wp_replace_in_html_tags`, `wp_html_split`, `get_html_split_regex` and `_autop_newline_preservation_helper`.
- **No upstream source is vendored.** [`oracle/fetch.sh`](oracle/fetch.sh) downloads and hash-checks the zip into a scratch directory.
- The oracle is PHP 8.4.23 CLI, a static-php-cli 2.8.6 build, run with `-n`. It was fetched into scratch with a pinned SHA-256; nothing was installed globally, and Docker was not accessible.
- The bootstrap ([`oracle/oracle.php`](oracle/oracle.php)) defines `ABSPATH`, `require`s the file and calls `wpautop($text, $br)`. Every PHP warning is fatal.
- All inputs are synthetic. Hashes and links are in [provenance.json](provenance.json).

## Scope

**In scope:**
- ordinary paragraphs and newlines, CRLF and CR, blank lines that contain whitespace
- `br` on and off
- inline tags and `<br>` variants
- the 46 block names and their prefix-matching quirks
- `<pre>` preservation, including orphan and unclosed tags
- comments, CDATA and tags that span lines
- `script`/`style`/`svg`/`math` newline protection
- the option, object, audio/video and figcaption collapses
- case variants, NBSP and U+2028

**Accepted text** (see the [interface](definition/interface.md)): TAB, LF, CR, printable ASCII and BMP non-ASCII characters (excluding U+0085 and surrogates), with no placeholder strings.

**Excluded:**
- NUL, VT, FF and other controls. Upstream turns a lone `"\f"` into `"<br />\n"`.
- astral characters and invalid UTF-8
- literal `<!-- wpnl -->`, `<WPPreserveNewline />` and `wp-pre-tag-` in the input
- PCRE backtrack and size limits, and performance
- callers such as `the_content` filters, shortcodes and blocks

## Definition

[spec.json](definition/spec.json) has 18 rules with stable IDs. Root `autop` fixes the order of 14 stages. Three shared rules carry the rest: `autop.ws` (exactly six ASCII whitespace characters), `autop.blocks` (block names and three tag shapes: strict opening, closing and loose prefix) and `autop.tag.split` (the element tokeniser).

The rules are prose with literal strings, not regex code. They are still close to the upstream algorithm, because exact-string agreement for a pipeline of rewrites depends on stage order. I renamed the three internal placeholders (`<!-- nl -->`, `<KEEP-NL />` and `<pre slot-N></pre>`), which is unobservable within the accepted domain. "WordPress" is not named.

I checked the definition before freezing with a same-author [outer-control port](evidence/outer-control/autop.mjs), which was not shown to the child. It agreed on the fixed set at 112/112. After the freeze it was also run once on the held-out set, at 1712/1712; the definition was not changed after that.

## Build

- **Frozen** at `4f15592`, before the request: definition, interface, framing, corpus, oracle outputs and evaluator.
- **Request:** one Claude Opus 5.5 request through Claude Code 2.1.336 print mode, with `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, no slash commands, no session persistence and a one-line system prompt. It ran in an empty mktemp cwd, which was still empty afterwards. The prompt was [framing](candidate/framing.txt) + interface + spec.json.
- **Cost:** 52 s, 6,646 output tokens (2,983 of them thinking), $0.181 at list price.
- **Candidate:** [candidate/autop.mjs](candidate/autop.mjs), extracted verbatim and **not repaired**. The [receipt](candidate/receipt.json) holds the hashes.

**Isolation limits:**
- The child's own first line calls the module "wpautop-style", so it recognised the domain and recall cannot be excluded.
- The raw API body was not captured, so I could not verify that the CLI injected no account-level context.
- The outer researcher wrote both the definition and the fixtures.

## Results

Every case is compared as an exact string with PHP. Each text runs with `br` true (via the default argument) and false. [Full results](evidence/results.json).

| Group | Cases | Agree |
|---|---:|---:|
| Fixed seed cases (56 hand-written texts) | 112 | 110 |
| Held-out prose, seeds 1001–1200 | 400 | 356 |
| Held-out blocks | 400 | 364 |
| Held-out pre/raw/comments/multi-line tags | 400 | **400** |
| Held-out edge (case, prefixes, collapses, NBSP, U+2028, unclosed `<`) | 400 | 348 |
| **All** | **1712** | **1578** |

**Classification** ([classification.json](evidence/classification.json)):

| Class | Divergences |
|---|---:|
| Specification ambiguity in `autop.empty` | 134 |
| Candidate divergence | 0 |
| Oracle or setup issue | 0 |

I tested the classification with a [diagnostic copy](evidence/diagnostic/autop.test-only-empty.mjs) that changes only the empty check. It agrees on **1712/1712**. The diagnostic copy is evidence for the classification, not a repair.

**Finding:** the definition says *"Strip from both ends … If nothing remains, return the empty string"*. The candidate kept the stripped text. Upstream only *tests* `'' === trim($text)` and goes on with the original, so leading spaces survive: `"\n\n  indented start"` becomes `<p>  indented start…`, and a trailing `"gamma \n"` becomes `<p>gamma </p>`. 130 of the 134 divergent inputs have non-newline whitespace at an edge. In the other 4, the stripped trailing `\n` sits inside an unterminated `<` element, where it becomes a placeholder. 1,092 inputs have edge whitespace, but most agree anyway because the paragraph stage trims newlines.

The candidate followed every other subtle rule as written:
- prefix-matched loose tags
- the `<br /> \n` double break
- `$` before a final newline
- `[^\n]` rather than JS `.` (it gave U+2028 as its reason)
- an ASCII-only whitespace class

## Canon structural audit (candidate only)

I ran the rebuilt engine (`research/self/standalone-handoff/candidate/lab.cjs`, acorn 8.15.0) with no changes and `runTests:false`. The [hand-chosen map](maps/candidate.map.json) was generated by [make-candidate-map.mjs](maps/make-candidate-map.mjs). Output is in [canon-audit.txt](evidence/canon-audit.txt).

| Run | Anchors | Tokens covered | Errors |
|---|---:|---:|---:|
| Full map | 31 | 1515/1515 | 0 |
| Negative control: drop the `autop.empty` links | 29 | 1404/1515 | 2 (no anchor, uncovered lines) |
| Negative control: apply the one-line diagnostic change in place | 30 | 1499/1511 | 2 (stale fingerprint, uncovered) |

The audit is complete even though the 134 divergences all come from a correctly mapped rule. Structural coverage locates the rule but says nothing about whether the code reads it the way upstream does.

No upstream map was made, because the engine parses JavaScript only.

## Reusable text-transformation requirements (as demonstrated here)

- **Guard vs rewrite.** A rule that computes a value only to decide, such as a trim used as an emptiness test, must say that its result is discarded. "Strip … if nothing remains" was read as a rewrite. This is the one demonstrated gap.
- **Stage order.** Root order alone fixed the interaction between `br`-pair collapse, block spacing and paragraph splitting. No divergence traced to order.
- **Preserved spans.** `<pre>` extraction and restoration, placeholders for newlines inside tags, and raw-element protection all agreed: 400/400 on the preraw profile. Each worked because the placeholder text and its later visibility were stated. For example, the `>` inside a placeholder ends a loose tag.
- **Normalisation scope.** Exact character sets, ASCII whitespace and the PHP `trim` set (which includes NUL and VT but not FF), plus the "end or before a final newline" anchor, all held when stated explicitly.

## Limits

- One sample from one model. That model recognised the domain.
- The fixtures and both profile generators were written by the outer operator, who had read upstream. The held-out set is a different seed range and profile mix, not an independent corpus.
- The evaluation ran on Node 25.9.0 on macOS, not on Node 24.
- PHP is byte-oriented while JS works on UTF-16. Agreement on non-ASCII holds only for the BMP characters in the corpus.
- Round 1 itself ran no repair. See [round 2](round-2/README.md) for the revision.

## Replay

From this directory, with Node 24 or later. The PHP tarball in `fetch.sh` is for macOS arm64; on another platform, substitute a PHP 8.4 CLI and record its version.

```sh
shasum -a 256 -c inputs.sha256                         # frozen inputs at 4f15592
node evaluate.mjs candidate/autop.mjs                  # 1578/1712, exits 1
node evaluate.mjs evidence/diagnostic/autop.test-only-empty.mjs   # 1712/1712
node evidence/classify.mjs
# regenerate oracle outputs (byte-identical expected.json, sha256 6e702f58…1846714):
sh oracle/fetch.sh "$TMPDIR/wpautop-oracle"
node oracle/run.mjs "$TMPDIR/wpautop-oracle/php" "$TMPDIR/wpautop-oracle/wordpress/wp-includes/formatting.php"
```

For the audit, copy `lab.cjs` and `package.json` from `../../self/standalone-handoff/candidate/` into `$eng` and run `npm install --ignore-scripts` there. Stage `definition/spec.json`, `maps/candidate.map.json` (as `map.json`) and `candidate/autop.mjs` (under `candidate/`). Then run `node -e 'const r=require(process.argv[1]).audit(process.argv[2],{runTests:false});console.log(r.stats,r.errors)' "$eng/lab.cjs" "$stage"`.

To reproduce the child request, rebuild `user.txt` as described in the receipt. Its SHA-256 is `2d6b5c53…1f73`. Run the receipt's command from an empty directory.
