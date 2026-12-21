#!/bin/sh
# Build every part, each from its own zoom page. Usage: build.sh SET_DIR [PART...]
set -eu; here=$(cd "$(dirname "$0")" && pwd); set_dir=$1; shift; def=${DEFINITION:-definition}; [ $# -gt 0 ] || set -- store tasks queue prompts page server worker; tmp=$(mktemp -d)
for p in "$@"; do node "$here/../../../canon/engine/lab.cjs" zoom "$here/$def" "$p" > "$tmp/$p.md"; "$here/../../self/build.sh" "$set_dir/$p" "$here/framing.txt" "$tmp/$p.md" & done; wait
