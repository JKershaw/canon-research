import json
import os
import re
import sys

LIMIT = 65536

CODE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,7}", re.ASCII)
ADJ_RE = re.compile(r"0|-?[1-9][0-9]{0,2}", re.ASCII)


def fail(msg):
    sys.stderr.write(msg + "\n")
    sys.stderr.flush()
    sys.exit(2)


def read_input():
    chunks = []
    total = 0
    while True:
        try:
            data = os.read(0, LIMIT + 1 - total if total <= LIMIT else 1)
        except InterruptedError:
            continue
        if not data:
            break
        chunks.append(data)
        total += len(data)
        if total > LIMIT:
            fail("input:size")
    return b"".join(chunks)


def parse_record(line):
    try:
        value = json.loads(line)
    except Exception:
        return None
    if not isinstance(value, list) or len(value) != 2:
        return None
    code, adj = value
    if not isinstance(code, str) or not isinstance(adj, str):
        return None
    if not CODE_RE.fullmatch(code):
        return None
    if not ADJ_RE.fullmatch(adj):
        return None
    return code.upper(), int(adj)


def main():
    args = sys.argv[1:]
    if args == [] or args == ["--format=json"]:
        mode = "json"
    elif args == ["--format=csv"]:
        mode = "csv"
    else:
        fail("usage")

    raw = read_input()

    if raw.startswith(b"\xef\xbb\xbf"):
        fail("input:encoding")
    try:
        text = raw.decode("utf-8", errors="strict")
    except UnicodeDecodeError:
        fail("input:encoding")

    parts = text.split("\n")
    # parts[:-1] were terminated by LF; parts[-1] is unterminated (possibly empty).
    lines = []
    for i, part in enumerate(parts):
        terminated = i < len(parts) - 1
        if not terminated and part == "":
            continue
        if terminated and part.endswith("\r"):
            part = part[:-1]
        lines.append(part)

    totals = {}
    for idx, line in enumerate(lines, start=1):
        if "\r" in line:
            fail("input:%d" % idx)
        if line.strip(" \t") == "":
            continue
        rec = parse_record(line)
        if rec is None:
            fail("input:%d" % idx)
        code, amount = rec
        totals[code] = totals.get(code, 0) + amount

    pairs = sorted(totals.items(), key=lambda kv: kv[0].encode("ascii"))

    if mode == "json":
        out = json.dumps([[c, t] for c, t in pairs], separators=(",", ":")) + "\n"
    else:
        out = "code,total\n" + "".join("%s,%d\n" % (c, t) for c, t in pairs)

    sys.stdout.buffer.write(out.encode("ascii"))
    sys.stdout.buffer.flush()
    sys.exit(0)


if __name__ == "__main__":
    main()
