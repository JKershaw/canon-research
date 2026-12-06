"""Accept equivalent scoped paths and reject paths outside readable scope."""

import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

engine = pathlib.Path(sys.argv[1]).resolve(strict=True)
node = sys.argv[2] if len(sys.argv) > 2 else "node"
fixture = pathlib.Path(__file__).resolve().parents[3] / "lab/examples/01-clamp"

with tempfile.TemporaryDirectory(prefix="canon-why-paths-") as directory:
    subject = pathlib.Path(directory) / "subject"
    shutil.copytree(fixture, subject)
    outside = pathlib.Path(directory) / "outside.cjs"
    outside.write_text("const outside = 1;\n", encoding="utf-8")
    results = {}
    for label, file, line in (
        ("relative", "index.cjs", 3),
        ("absolute", subject / "index.cjs", 3),
        ("missing", "absent.cjs", 1),
        ("outside", outside, 1),
        ("past end", subject / "index.cjs", 999),
    ):
        result = subprocess.run(
            [node, str(engine), "why", str(subject), str(file), str(line)],
            capture_output=True, text=True, timeout=15,
        )
        results[label] = {"exit": result.returncode, "report": json.loads(result.stdout)}

print(json.dumps(results, indent=2))
assert results["relative"]["exit"] == 0 and not results["relative"]["report"]["errors"]
assert results["relative"]["report"]["direct"], "The scoped line should have an owner"
assert results["absolute"] == results["relative"], "Equivalent scoped paths returned different results"
for label in ("missing", "outside", "past end"):
    result = results[label]
    assert result["exit"] != 0 and result["report"]["errors"]
    assert result["report"]["direct"] == result["report"]["dependent"] == []
