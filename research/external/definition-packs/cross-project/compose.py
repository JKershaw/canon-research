"""Test-only check of the editorial pack's companion-stylesheet seam against three projects.

Not a pack compiler. It reads pinned project definitions and artefacts and reports, for each,
whether the pack's asset seam (editorial-style.hooks) can be fulfilled or conflicts with a
project rule. Exit 0 only when the outcome matches the frozen expectation in definition.md.
"""

import json
from pathlib import Path
import re
import sys

HERE = Path(__file__).resolve().parent
PACK = HERE / "../packs/editorial-style-v1.md"
PROJECTS = {
    "field-guide": {
        "definition": HERE / "../sites/field-guide/definition.txt",
        "artefact": HERE / "../sites/field-guide/index.html",
        "delivery": "static companion file beside index.html",
    },
    "stock-tally-v4": {
        "definition": HERE / "../../stock-service/v2/definition.md",
        "artefact": HERE / "../../stock-service/v4/service.cjs",
        "delivery": "service route GET /theme.css reading the file beside service.cjs",
    },
    "harbour-dashboard-v2": {
        "definition": HERE / "../../harbour-operator-dashboard/v2/definition.md",
        "artefact": HERE / "../../harbour-operator-dashboard/v2/index.html",
        "delivery": None,
    },
}
EXPECTED = {"field-guide": "fulfilled", "stock-tally-v4": "fulfilled", "harbour-dashboard-v2": "conflict"}

LINK = re.compile(r'<link\s+rel="stylesheet"\s+href="\./theme\.css"\s*/?>')
ONE_FILE = re.compile(r"One file\.\s*Inline CSS and JavaScript only\.[^\n]*external resources", re.I)


def seam_requirements(pack_text):
    hooks = re.search(r"`editorial-style\.hooks`([^\n]*)", pack_text).group(1)
    assert "Load `./theme.css`" in hooks and "`data-primary-action`" in hooks, "pack hooks rule changed"
    return ["companion ./theme.css", "link after page styles", "data-primary-action element"]


def assess(name, spec):
    definition = spec["definition"].read_text(encoding="utf-8")
    artefact = spec["artefact"].read_text(encoding="utf-8")
    findings = []
    forbids = ONE_FILE.search(definition)
    if forbids:
        findings.append({"rule": "editorial-style.hooks", "versus": forbids.group(0),
                         "reason": "pack needs a companion stylesheet; project forbids any external resource"})
    link = LINK.search(artefact)
    last_style = artefact.rfind("</style>")
    if not link:
        findings.append({"rule": "editorial-style.hooks", "reason": "artefact does not load ./theme.css"})
    elif last_style > link.start():
        findings.append({"rule": "editorial-style.hooks", "reason": "theme.css loaded before a page style block"})
    if "data-primary-action" not in artefact:
        findings.append({"rule": "editorial-style.hooks", "reason": "no data-primary-action element"})
    if spec["delivery"] is None:
        findings.append({"rule": "editorial-style.hooks", "reason": "no delivery interface for a companion asset"})
    if name == "stock-tally-v4" and "pathname === '/theme.css'" not in artefact:
        findings.append({"rule": "editorial-style.hooks", "reason": "service has no /theme.css route"})
    return {"outcome": "conflict" if findings else "fulfilled", "delivery": spec["delivery"], "findings": findings}


def main():
    requirements = seam_requirements(PACK.read_text(encoding="utf-8"))
    results = {name: assess(name, spec) for name, spec in PROJECTS.items()}
    ok = all(results[n]["outcome"] == EXPECTED[n] for n in EXPECTED)
    print(json.dumps({"seam": requirements, "projects": results, "matchesExpectation": ok}, indent=2))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
