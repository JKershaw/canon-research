"""Behavioral checks for a frozen Canon rebuild (Node.js 22.16.0)."""

import hashlib
import json
import pathlib
import subprocess
import sys
import tempfile


ENGINE = pathlib.Path(sys.argv[1]).resolve(strict=True)
NODE = sys.argv[2] if len(sys.argv) > 2 else "node"
LINES = ("const first = 1;", "const second = 2;", "const third = 3;")
RESULTS = []


def put_json(directory, name, value):
    (directory / name).write_text(json.dumps(value) + "\n", encoding="utf-8")


def get_json(directory, name):
    return json.loads((directory / name).read_text(encoding="utf-8"))


def anchor(line):
    return {
        "file": "subject.cjs",
        "lines": [line, line],
        "sha256": hashlib.sha256(LINES[line - 1].encode()).hexdigest(),
    }


def fixture(directory):
    (directory / "subject.cjs").write_text("\n".join(LINES[:2]) + "\n", encoding="utf-8")
    put_json(directory, "spec.json", {
        "title": "Replacement acceptance",
        "root": "root",
        "nodes": [
            {"id": "root", "rule": "Describe the subject.", "requires": ["first", "second"]},
            {"id": "second", "rule": "Declare the second value.", "requires": []},
            {"id": "first", "rule": "Declare the first value.", "requires": []},
        ],
    })
    put_json(directory, "map.json", {
        "scope": ["subject.cjs"],
        "links": {"first": [anchor(1)], "second": [anchor(2)]},
    })
    (directory / "cases.cjs").write_text(
        "module.exports = [[['first', 'second'], 'passing evidence', () => {}]];\n",
        encoding="utf-8",
    )


def run(*args):
    return subprocess.run(
        [NODE, *map(str, args)], text=True, capture_output=True, timeout=15
    )


def cli(command, directory, *args):
    return run(ENGINE, command, directory, *args)


def report(result):
    try:
        return json.loads(result.stdout)
    except ValueError as exc:
        raise AssertionError(f"Expected JSON, exit {result.returncode}: {result.stderr[:300]}") from exc


def rejected(result, data):
    assert result.returncode != 0, "CLI reported success"
    assert data["errors"], "Audit reported no errors"


def check(name):
    def decorator(test):
        with tempfile.TemporaryDirectory(prefix="canon-acceptance-") as folder:
            directory = pathlib.Path(folder)
            fixture(directory)
            try:
                test(directory)
            except (AssertionError, KeyError, TypeError, ValueError, subprocess.TimeoutExpired) as exc:
                RESULTS.append({"name": name, "pass": False, "reason": str(exc) or type(exc).__name__})
            else:
                RESULTS.append({"name": name, "pass": True})
        return test
    return decorator


@check("valid audit and programmatic report")
def valid(directory):
    cli_result = cli("audit", directory)
    data = report(cli_result)
    assert cli_result.returncode == 0 and not data["errors"] and not data["warnings"]
    assert data["stats"] == {
        "nodes": 3, "anchors": 2, "tokens": 10, "covered": 10, "shared": 0, "tests": 1, "passed": 1,
    }
    assert data["files"] == [{"name": "subject.cjs", "tokens": 10, "covered": 10, "shared": 0, "missing": []}]
    exported = run(
        "-e",
        "const p = require(process.argv[1]);"
        "console.log(JSON.stringify([Object.keys(p).sort(), p.audit(process.argv[2])]));",
        ENGINE,
        directory,
    )
    keys, api = report(exported)
    assert exported.returncode == 0 and keys == ["audit", "pin"]
    assert api["files"][0]["source"] == "\n".join(LINES[:2]) + "\n"
    del api["files"][0]["source"]
    assert api == data


@check("uncovered syntax makes audit fail")
def uncovered(directory):
    (directory / "subject.cjs").write_text("\n".join(LINES) + "\n", encoding="utf-8")
    result = cli("audit", directory)
    data = report(result)
    assert data["files"][0]["missing"] == [3]
    assert data["stats"]["covered"] == 10 and data["stats"]["tokens"] == 15
    rejected(result, data)


@check("failed evidence makes audit fail")
def failed_evidence(directory):
    (directory / "cases.cjs").write_text(
        "module.exports = [[['first', 'second'], 'failure', () => { throw new Error('fixture failure'); }]];\n",
        encoding="utf-8",
    )
    result = cli("audit", directory)
    data = report(result)
    assert data["evidence"][0]["pass"] is False and data["evidence"][0]["error"] == "fixture failure"
    rejected(result, data)


@check("unknown owners cannot add coverage, sharing, or accepted anchors")
def unknown_owner(directory):
    mapping = get_json(directory, "map.json")
    mapping["links"]["unknown"] = [anchor(1)]
    put_json(directory, "map.json", mapping)
    result = cli("audit", directory)
    data = report(result)
    assert (data["stats"]["anchors"], data["stats"]["covered"], data["stats"]["shared"]) == (2, 10, 0), data["stats"]
    rejected(result, data)

    (directory / "subject.cjs").write_text("\n".join(LINES) + "\n", encoding="utf-8")
    mapping["links"]["unknown"] = [anchor(1), anchor(3)]
    put_json(directory, "map.json", mapping)
    result = cli("audit", directory)
    data = report(result)
    assert (data["stats"]["anchors"], data["stats"]["covered"], data["stats"]["shared"]) == (2, 10, 0), data["stats"]
    assert data["files"][0]["missing"] == [3]
    rejected(result, data)


def discovered(folder):
    def test(directory):
        sub = directory / folder
        sub.mkdir()
        (sub / "cases.cjs").write_text("const undeclared = 1;\n", encoding="utf-8")
        result = cli("audit", directory)
        rejected(result, report(result))
    return test


for folder in ("nested", ".hidden", "node_modules"):
    check(f"discover undeclared nested cases.cjs in {folder}")(discovered(folder))


@check("complete closure even when a graph is rejected")
def cyclic_graph(directory):
    spec = get_json(directory, "spec.json")
    spec["nodes"][1]["requires"] = ["first"]
    spec["nodes"][2]["requires"] = ["second"]
    put_json(directory, "spec.json", spec)
    result = cli("audit", directory)
    data = report(result)
    assert {node["id"]: set(node["closure"]) for node in data["nodes"]} == {
        "root": {"root", "first", "second"}, "first": {"first", "second"}, "second": {"first", "second"},
    }
    rejected(result, data)


@check("evidence can import the running CLI's public API")
def evidence_import(directory):
    (directory / "cases.cjs").write_text(
        f"const engine = require({json.dumps(str(ENGINE))});\n"
        "module.exports = [[['first','second'], 'self import', () => {"
        " if (typeof engine.audit !== 'function' || typeof engine.pin !== 'function') throw Error('exports unavailable');"
        " }]];\n",
        encoding="utf-8",
    )
    result = cli("audit", directory)
    assert result.returncode == 0 and report(result)["stats"]["passed"] == 1


@check("queries skip evidence and preserve closure semantics")
def queries(directory):
    (directory / "cases.cjs").write_text("throw Error('queries cannot load evidence');\n", encoding="utf-8")
    where = cli("where", directory, "root")
    assert [item["id"] for item in report(where)] == ["root", "second", "first"]
    assert where.returncode == 0
    assert cli("where", directory, "unknown").returncode != 0
    why = cli("why", directory, "subject.cjs", 1)
    result = report(why)
    assert [item[0] for item in result["direct"]] == ["first"]
    assert {item[0] for item in result["dependent"]} == {"root", "first"}, result["dependent"]
    assert why.returncode == 0 and not result["errors"]


@check("pin rewrites exact fingerprints and trailing newline")
def pin(directory):
    mapping = get_json(directory, "map.json")
    for anchors in mapping["links"].values():
        anchors[0]["sha256"] = "stale"
    put_json(directory, "map.json", mapping)
    assert cli("pin", directory).returncode == 0
    assert get_json(directory, "map.json")["links"] == {"first": [anchor(1)], "second": [anchor(2)]}
    assert (directory / "map.json").read_bytes().endswith(b"\n")


print(json.dumps({"passed": sum(item["pass"] for item in RESULTS), "total": len(RESULTS), "checks": RESULTS}, indent=2))
sys.exit(0 if all(item["pass"] for item in RESULTS) else 1)
