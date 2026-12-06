"""Check frozen stock tally candidates through the command line."""

import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
import os
from pathlib import Path
import random
import select
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import monotonic


ROOT = Path(__file__).resolve().parent
SEED = 0xCA2026
RUNTIMES = {"node": ("node", "stock-tally.cjs"), "python": ("python3", "stock_tally.py")}


@dataclass(frozen=True)
class Case:
    name: str
    data: bytes
    expected: tuple
    args: tuple = ()


def success(output):
    return (0, output, b"")


def failure(message):
    return (2, b"", message.encode("ascii") + b"\n")


def records(events):
    return b"".join(json.dumps([code, str(amount)]).encode("ascii") + b"\n" for code, amount in events)


def baseline():
    cases = [
        Case("empty", b"", success(b"[]\n")),
        Case("blank-lines", b"\n \t\r\n\t", success(b"[]\n")),
        Case("explicit-json", b'["x","3"]', success(b'[["X",3]]\n'), ("--format=json",)),
        Case("order-and-case", records([("b-4", 3), ("A", 1), ("B-4", -5), ("1", 4), ("a", -1)]),
             success(b'[["1",4],["A",0],["B-4",-2]]\n')),
        Case("crlf-and-no-final-newline", b'["a","5"]\r\n["A","-5"]', success(b'[["A",0]]\n')),
        Case("endpoints", records([("0-XY1234", -999), ("0-xy1234", 999), ("Z", 999), ("Z", 999)]),
             success(b'[["0-XY1234",0],["Z",1998]]\n')),
        Case("escaped-ascii", b'["\\u0061-1","\\u0039"]\n', success(b'[["A-1",9]]\n')),
        Case("json-whitespace", b' \t[ "abc", "1" ] \t\n', success(b'[["ABC",1]]\n')),
        Case("physical-line-number", b'["a","1"]\n \n["a",false]\n', failure("input:3")),
        Case("first-invalid-line", b'\ninvalid\n["a",0]\n', failure("input:2")),
        Case("empty-array", b'[]\n', failure("input:1")),
        Case("object-record", b'{"code":"a","amount":"1"}\n', failure("input:1")),
        Case("numeric-adjustment", b'["a",1]\n', failure("input:1")),
        Case("extra-item", b'["a","1","b"]\n', failure("input:1")),
        Case("leading-hyphen", b'["-a","1"]\n', failure("input:1")),
        Case("empty-code", b'["","1"]\n', failure("input:1")),
        Case("long-code", b'["abcdefghi","1"]\n', failure("input:1")),
        Case("unicode-code", '["K","1"]\n'.encode(), failure("input:1")),
        Case("unicode-digit", '["a","١"]\n'.encode(), failure("input:1")),
        Case("non-ascii-whitespace", '\u00a0\n'.encode(), failure("input:1")),
        Case("escaped-linefeed-in-code", b'["a\\n","1"]\n', failure("input:1")),
        Case("escaped-linefeed-in-amount", b'["a","1\\n"]\n', failure("input:1")),
        Case("trailing-code-space", b'["a ","1"]\n', failure("input:1")),
        Case("leading-zero", b'["a","01"]\n', failure("input:1")),
        Case("minus-zero", b'["a","-0"]\n', failure("input:1")),
        Case("plus", b'["a","+1"]\n', failure("input:1")),
        Case("out-of-range", b'["a","1000"]\n', failure("input:1")),
        Case("bare-carriage-return", b'["x","1"]\r', failure("input:1")),
        Case("embedded-carriage-return", b'["x",\r"1"]\n', failure("input:1")),
        Case("invalid-utf8", b'["\xff","1"]\n', failure("input:encoding")),
        Case("invalid-encoding-precedence", b'broken\n\xff', failure("input:encoding")),
        Case("leading-bom", b'\xef\xbb\xbf["a","1"]\n', failure("input:encoding")),
        Case("size-edge", b" " * 65536, success(b"[]\n")),
        Case("size-precedence", b"\xff" * 65537, failure("input:size")),
        Case("separate-argument-token", b"", failure("usage"), ("--format", "json")),
        Case("duplicate-argument", b"", failure("usage"), ("--format=json", "--format=json")),
        Case("argument-precedence", b"\xff" * 65537, failure("usage"), ("--bad",)),
    ]
    rng = random.Random(SEED)
    codes = ("a", "A", "Ab-2", "ab-2", "0a", "ZY", "y", "B", "b", "a001")
    for trial in range(24):
        events = [(rng.choice(codes), rng.randint(-999, 999)) for _ in range(trial + 1)]
        groups = {code.upper() for code, _ in events}
        totals = [[group, sum(amount for code, amount in events if code.upper() == group)] for group in sorted(groups)]
        output = json.dumps(totals, separators=(",", ":")).encode("ascii") + b"\n"
        cases.append(Case(f"seeded-{trial:02}", records(events), success(output)))
    return cases


def version_one():
    return [*baseline(), Case("csv-not-yet-supported", b"", failure("usage"), ("--format=csv",))]


def version_two():
    csv = ("--format=csv",)
    return [
        *baseline(),
        Case("empty-csv", b"", success(b"code,total\n"), csv),
        Case("csv-case-order-and-signed-totals", records([("z", 2), ("A", -8), ("Z", -2), ("9-A", 3)]),
             success(b"code,total\n9-A,3\nA,-8\nZ,0\n"), csv),
        Case("csv-matches-json-totals", records([("b-4", 3), ("A", 1), ("B-4", -5), ("1", 4), ("a", -1)]),
             success(b"code,total\n1,4\nA,0\nB-4,-2\n"), csv),
        Case("csv-does-not-emit-partial-output", b'["a","1"]\r\n\t\n["b",4]', failure("input:3"), csv),
        Case("csv-encoding-precedence", b'broken\n\xff', failure("input:encoding"), csv),
        Case("duplicate-csv-argument", b"", failure("usage"), csv + csv),
        Case("mixed-format-arguments", b"", failure("usage"), csv + ("--format=json",)),
    ]


def captured(run):
    return (run.returncode, run.stdout, run.stderr)


def check_open_input(command, cwd):
    with subprocess.Popen([*command, "--bad"], cwd=cwd, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
        try:
            child.wait(timeout=3)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
            return False
        return (child.returncode, child.stdout.read(), child.stderr.read()) == failure("usage")


def run_open_limit(command, cwd, size):
    data = b" " * size
    with subprocess.Popen(command, cwd=cwd, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE) as child:
        try:
            fd = child.stdin.fileno()
            os.set_blocking(fd, False)
            deadline = monotonic() + 3
            offset = 0
            while offset < len(data):
                _, writable, _ = select.select([], [fd], [], max(deadline - monotonic(), 0))
                if not writable:
                    return {"written": offset, "error": "input write timed out"}
                offset += os.write(fd, data[offset:])
            try:
                child.wait(timeout=0.75)
                exited_early = True
            except subprocess.TimeoutExpired:
                exited_early = False
                child.stdin.close()
                child.wait(timeout=3)
            return {"written": offset, "exitedBeforeEOF": exited_early, "output": repr(
                (child.returncode, child.stdout.read(), child.stderr.read())
            )}
        except (BrokenPipeError, subprocess.TimeoutExpired) as error:
            return {"written": offset, "error": type(error).__name__}
        finally:
            if child.poll() is None:
                child.kill()


def check_candidate(path, runtime, cases, version):
    executable, filename = RUNTIMES[runtime]
    matches, mismatches = {}, []
    with TemporaryDirectory(prefix="canon-stock-check-") as directory:
        sandbox = Path(directory)
        shutil.copyfile(path, sandbox / filename)
        command = [executable, filename]
        for case in cases:
            try:
                run = subprocess.run([*command, *case.args], input=case.data, stdout=subprocess.PIPE,
                                     stderr=subprocess.PIPE, timeout=3, cwd=sandbox)
            except subprocess.TimeoutExpired:
                mismatches.append({"case": case.name, "timeoutSeconds": 3})
                continue
            output = captured(run)
            matches[case.name] = output
            if output != case.expected:
                mismatches.append({"case": case.name, "args": list(case.args), "inputPrefix": repr(case.data[:160]),
                                   "expected": repr(case.expected), "actual": repr(output)[:1200]})
        if not check_open_input(command, sandbox):
            mismatches.append({"case": "arguments-rejected-before-stdin-closes"})
        stream_cases = 0
        if version == "v2":
            for size, early, expected in [(65536, False, success(b"[]\n")), (65537, True, failure("input:size"))]:
                stream_cases += 1
                actual = run_open_limit(command, sandbox, size)
                if actual != {"written": size, "exitedBeforeEOF": early, "output": repr(expected)}:
                    mismatches.append({"case": f"still-open-stream-{size}", "actual": actual})
        if set(sandbox.iterdir()) != {sandbox / filename}:
            mismatches.append({"case": "unexpected-local-file-effects"})
    case_count = len(cases) + 2 + stream_cases
    summary = {"runtime": subprocess.check_output([executable, "--version"], text=True).strip(),
               "sourceSha256": sha256(path.read_bytes()).hexdigest(), "cases": case_count,
               "passed": case_count - len(mismatches), "mismatches": mismatches}
    return summary, matches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", choices=["v1", "v2"])
    parser.add_argument("--probe-open-limit", action="store_true", help="Record open-input behaviour outside the gate")
    args = parser.parse_args()
    if args.probe_open_limit:
        with TemporaryDirectory(prefix="canon-stock-probe-") as sandbox:
            probes = {runtime: run_open_limit([executable, str(ROOT / args.version / runtime / filename)], sandbox, 65537)
                      for runtime, (executable, filename) in RUNTIMES.items()}
        print(json.dumps(probes, indent=2))
        return 0
    cases = version_one() if args.version == "v1" else version_two()
    result = {"definition": args.version, "seed": SEED, "runtimes": {}}
    observed = {}
    for runtime, (_, filename) in RUNTIMES.items():
        result["runtimes"][runtime], observed[runtime] = check_candidate(
            ROOT / args.version / runtime / filename, runtime, cases, args.version
        )
    result["crossRuntimeDifferences"] = [case.name for case in cases
                                        if observed["node"].get(case.name) != observed["python"].get(case.name)]
    print(json.dumps(result, indent=2))
    return int(any(arm["mismatches"] for arm in result["runtimes"].values()))


if __name__ == "__main__":
    raise SystemExit(main())
