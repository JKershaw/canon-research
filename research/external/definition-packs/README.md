# Reusing definitions across projects

This experiment tests whether one change to a shared definition can reach two different sites. The builder receives a reviewed composition of the same static-page and editorial-style definitions with one project definition. The theme renderer receives the selected palette as a separate build input. With this split, a palette change can rebuild both deployments by regenerating their common stylesheet.

| Pack | Owns | Trial |
| --- | --- | --- |
| [Static page](packs/static-page-v1.md) | Static entry point, local assets and basic navigation | Both sites |
| [Editorial style](packs/editorial-style-v1.md) | Appearance rules and the interface between the site and the generated stylesheet | Both sites |
| [Node app](packs/node-app-draft.md) | Runtime, dependencies and normal entry points | Draft for a later service or command |

Each pack has stable rule IDs and a versioned definition. Each project pins the shared definitions and its own definition by hash and reviews the composition before dispatch. Where two rules require different outcomes, resolve the conflict in the source definition before freezing the packet. The test uses a flat composition with distinct responsibilities and no overrides. Review covers meaning and the hashes cover the exact bytes.

## Freeze and check

The two projects are a [research copy of the Canon homepage](sites/website/definition.txt) and a [short guide](sites/field-guide/definition.txt). They use the same pack files without copying their rules into either project. From this directory, assemble either project in a fixed order and verify its frozen inputs and resulting packet.

```sh
project=website # or field-guide
sha256sum -c "sites/$project/inputs.sha256"
cat packs/static-page-v1.md packs/editorial-style-v1.md "sites/$project/definition.txt" > /tmp/canon-pack-definition.txt
test "$(sha256sum /tmp/canon-pack-definition.txt | cut -d ' ' -f 1)" = "$(cat "sites/$project/packet.sha256")"
sha256sum -c palettes.sha256
```

## Results

The definitions, palette revisions and comparison were frozen at `e494d87`. Two separate Harbour sessions returned the site HTML from one captured, tool-free `claude-opus-5-5` request each. The receipts verify the composed user-message hashes and preserve the returned source hashes. Claude Code added four context blocks to each request, so these are exploratory builds.

| Project | Harbour dispatch | Inner output tokens | Evidence |
| --- | --- | ---: | --- |
| Canon homepage | `b1eea68b-00b4-4c23-9d10-12b577309f89` | 8,198 | [HTML](sites/website/index.html) · [Receipt](sites/website/receipt.json) |
| Pack field guide | `55a9915b-9341-47d2-863b-542eaaa22034` | 2,522 | [HTML](sites/field-guide/index.html) · [Receipt](sites/field-guide/receipt.json) |

Changing from the rust palette to the blue palette rebuilt the shared stylesheet for both sites with **zero further model calls**. The HTML bytes for each site stayed identical. Chromium observed the new action and focus colours on both sites at 1440, 390 and 320 CSS pixels, and the checked content, layout constraints and keyboard navigation passed with both palettes. An empty stylesheet failed the colour check for both sites at 390 pixels. The trial addresses one shared change with a stable stylesheet interface. It did not price the setup, measure author or reviewer time, or test conflicting rules or a pack interface change. The homepage trial is a research copy. [Browser results](browser.json)

## Build a page from the frozen artefacts

The HTML is the Harbour result. The palette and renderer produce its companion stylesheet. This example assembles a local deployment of the field guide with the second palette.

```sh
site=$(mktemp -d)
cp sites/field-guide/index.html "$site/"
python3 render_theme.py packs/editorial-palette-v2.json > "$site/theme.css"
```

Run `python3 check.py` with Python Playwright and Chromium to replay both palettes on both sites with the network blocked. The same stylesheet bytes are used across the two sites for each palette. A change to the stylesheet interface would go through a revised pack and fresh site builds. The palette revision changes only the values inside that interface.
