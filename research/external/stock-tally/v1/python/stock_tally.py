import json
import re
import sys

LIMIT = 65536
CODE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,7}")
ADJ_RE = re.compile(r"0|-?[1-9][0-9]{0,2}")


def fail(msg):
    sys.stderr.buffer.write((msg + "\n").encode("ascii"))
    sys.stderr.buffer.flush()
    sys.exit(2)


def parse_line(line):
    try:
        value = json.loads(line)
    except (ValueError, RecursionError):
        return None
    if not isinstance(value, list) or len(value) != 2:
        return None
    code, adj = value
    if not isinstance(code, str) or not isinstance(adj, str):
        return None
    if CODE_RE.fullmatch(code) is None or ADJ_RE.fullmatch(adj) is None:
        return None
    return code.upper(), int(adj)


def main():
    args = sys.argv[1:]
    if not (args == [] or args == ["--format=json"]):
        fail("usage")

    data = sys.stdin.buffer.read(LIMIT + 1)
    if len(data) > LIMIT:
        fail("input:size")

    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        fail("input:encoding")
    if text.startswith("\ufeff"):
        fail("input:encoding")

    parts = text.split("\n")
    # Each part except the last was followed by LF.
    lines = []
    for i, part in enumerate(parts):
        terminated = i < len(parts) - 1
        if not terminated and part == "":
            break  # nothing after the final LF (or empty input)
        if terminated and part.endswith("\r"):
            part = part[:-1]
        lines.append(part)

    totals = {}
    for number, line in enumerate(lines, start=1):
        if "\r" in line:
            fail("input:%d" % number)
        if line.strip(" \t") == "":
            continue
        record = parse_line(line)
        if record is None:
            fail("input:%d" % number)
        code, amount = record
        totals[code] = totals.get(code, 0) + amount

    result = [[code, totals[code]] for code in sorted(totals)]
    out = json.dumps(result, separators=(",", ":"), ensure_ascii=True) + "\n"
    sys.stdout.buffer.write(out.encode("ascii"))
    sys.stdout.buffer.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
