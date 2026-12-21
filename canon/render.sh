#!/bin/sh
# CANON.md = introduction + the whole definition, zoomed all the way in + worked example.
# Usage: render.sh COMMAND...   where COMMAND... prints `zoom --all` for canon/definition
set -eu; here=$(dirname "$0")
cat "$here/handoff-intro.md"; echo; "$@" | tail -n +3; echo; cat "$here/handoff-example.md"
