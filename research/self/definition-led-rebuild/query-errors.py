"""Follow-up probe for query exit status on a subject with audit errors."""

import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

engine = pathlib.Path(sys.argv[1]).resolve(strict=True)
node = sys.argv[2] if len(sys.argv) > 2 else "node"
example = pathlib.Path(__file__).resolve().parents[3] / "lab/examples/01-clamp"

with tempfile.TemporaryDirectory(prefix="canon-query-error-") as directory:
    subject = pathlib.Path(directory) / "subject"
    shutil.copytree(example, subject)
    with (subject / "index.cjs").open("a", encoding="utf-8") as source:
        source.write("\nconst unmapped = 1;\n")
    results = {}
    for command, args in (("audit", []), ("why", ["index.cjs", "3"]), ("where", ["clamp"])):
        run = subprocess.run(
            [node, str(engine), command, str(subject), *args], capture_output=True, text=True, timeout=15
        )
        data = json.loads(run.stdout)
        results[command] = {
            "exit": run.returncode,
            "errors": data.get("errors", []) if isinstance(data, dict) else None,
        }
    print(json.dumps(results, indent=2))
    passed = all(results[key]["exit"] and results[key]["errors"] for key in ("audit", "why"))
    sys.exit(0 if passed else 1)
