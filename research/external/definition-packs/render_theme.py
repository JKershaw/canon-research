"""Render the frozen editorial style contract into a standalone stylesheet."""

import argparse
import json
from pathlib import Path
import re


def render(palette):
    if not isinstance(palette, dict) or set(palette) != {"accent", "accentText", "focus"}:
        raise ValueError("Expected exactly accent, accentText and focus")
    if not all(isinstance(value, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", value)
               for value in palette.values()):
        raise ValueError("Palette values must be six-digit hexadecimal colours")
    return (
        "[data-primary-action] {\n"
        f"  background-color: {palette['accent']};\n"
        f"  color: {palette['accentText']};\n"
        "}\n\n"
        ":focus-visible {\n"
        f"  outline: 3px solid {palette['focus']};\n"
        "  outline-offset: 3px;\n"
        "}\n"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("palette", type=Path)
    args = parser.parse_args()
    print(render(json.loads(args.palette.read_text(encoding="utf-8"))), end="")
