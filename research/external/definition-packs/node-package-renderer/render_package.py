"""Render node-package-v1 project input into package.json bytes."""

import argparse
import json
from pathlib import Path
import re
import sys

MEMBERS = ("name", "private", "main", "node", "start", "test")
NODE_MAJORS = (22, 24, 26)
NAME = re.compile(r"[a-z0-9][a-z0-9._-]*")
MAIN = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]*(/[A-Za-z0-9_][A-Za-z0-9._-]*)*")
COMMAND = re.compile(r"[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?")


class InputError(ValueError):
    pass


def _pairs(pairs):
    seen = {}
    for key, value in pairs:
        if key in seen:
            raise InputError(f"duplicate member {key!r}")
        seen[key] = value
    return seen


def _constant(token):
    raise InputError(f"unsupported JSON constant {token}")


def parse(data):
    try:
        text = data.decode("utf-8")
        return json.loads(text, object_pairs_hook=_pairs, parse_constant=_constant)
    except UnicodeDecodeError as error:
        raise InputError("input is not UTF-8") from error
    except json.JSONDecodeError as error:
        raise InputError(f"input is not JSON: {error}") from error


def validate(value):
    if not isinstance(value, dict):
        raise InputError("input must be a JSON object")
    extra = sorted(set(value) - set(MEMBERS))
    if extra:
        raise InputError(f"out-of-scope member(s): {', '.join(extra)}")
    missing = [key for key in MEMBERS if key not in value]
    if missing:
        raise InputError(f"missing member(s): {', '.join(missing)}")
    name = value["name"]
    if not (isinstance(name, str) and len(name) <= 214 and NAME.fullmatch(name)):
        raise InputError("name must be an unscoped lowercase npm package name")
    if value["private"] is not True:
        raise InputError("private must be true")
    main = value["main"]
    if not (isinstance(main, str) and MAIN.fullmatch(main)
            and main.endswith((".cjs", ".js", ".mjs"))):
        raise InputError("main must be a relative .cjs, .js or .mjs path")
    node = value["node"]
    if type(node) is not int or node not in NODE_MAJORS:
        raise InputError(f"node must be one of {', '.join(map(str, NODE_MAJORS))}")
    for key in ("start", "test"):
        command = value[key]
        if not (isinstance(command, str) and len(command) <= 200 and COMMAND.fullmatch(command)):
            raise InputError(f"{key} must be 1-200 printable ASCII characters without edge spaces")
    return value


def render(value):
    value = validate(value)
    manifest = {
        "name": value["name"],
        "private": True,
        "main": value["main"],
        "engines": {"node": f"{value['node']}.x"},
        "scripts": {"start": value["start"], "test": value["test"]},
    }
    return (json.dumps(manifest, indent=2, ensure_ascii=True) + "\n").encode("ascii")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    args = parser.parse_args()
    try:
        output = render(parse(args.input.read_bytes()))
    except InputError as error:
        print(f"render_package: {args.input}: {error}", file=sys.stderr)
        return 2
    sys.stdout.buffer.write(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
