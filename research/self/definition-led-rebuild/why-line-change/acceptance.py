"""Observable contract for why queries past the end of a scoped file."""

import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile

engine = pathlib.Path(sys.argv[1]).resolve(strict=True)
node = sys.argv[2] if len(sys.argv) > 2 else "node"

with tempfile.TemporaryDirectory(prefix="canon-line-intent-") as temporary:
    directory = pathlib.Path(temporary)
    line = "const n = 1;"
    (directory / "source.cjs").write_text(line + "\n\n", encoding="utf-8")
    (directory / "spec.json").write_text(json.dumps({
        "title": "Query lines", "root": "root",
        "nodes": [{"id": "root", "rule": "Declare n.", "requires": []}],
    }), encoding="utf-8")
    (directory / "map.json").write_text(json.dumps({
        "scope": ["source.cjs"],
        "links": {"root": [{"file": "source.cjs", "lines": [1, 1],
                            "sha256": hashlib.sha256(line.encode()).hexdigest()}]},
    }), encoding="utf-8")

    observations = {}
    for number in (1, 2, 3, 4, 99):
        process = subprocess.run(
            [node, str(engine), "why", str(directory), "source.cjs", str(number)],
            capture_output=True, text=True, timeout=15,
        )
        result = json.loads(process.stdout)
        observations[number] = {"exit": process.returncode, "report": result}
    print(json.dumps(observations, indent=2))

expected = {"direct": [["root", "Declare n."]], "dependent": [["root", "Declare n."]], "errors": []}
empty = {"direct": [], "dependent": [], "errors": []}
assert observations[1] == {"exit": 0, "report": expected}
for number in (2, 3):
    assert observations[number] == {"exit": 0, "report": empty}, f"Blank line {number} is valid"
for number in (4, 99):
    result = observations[number]
    assert result["exit"] != 0, f"Line {number} is outside source but the query succeeded"
    assert result["report"]["direct"] == [] and result["report"]["dependent"] == []
    assert result["report"]["errors"], f"Line {number} had no query error"
