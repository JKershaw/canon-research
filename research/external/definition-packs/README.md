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

The planned check rebuilds the two pages in separate fresh Harbour sessions. Run browser checks with both frozen palettes, check that the primary action and keyboard focus take the palette colour, and verify that each page retains the same HTML bytes, content and keyboard navigation. The palette change must need zero additional model calls. The homepage trial is a research copy alongside the existing live site.
