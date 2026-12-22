#!/bin/sh
# Hand Canon's Settling page to fresh readers, with the words and five of the builds. Usage: A=.. D=.. read.sh PROJECT DISPATCH_API ROUND_DIR OUT_DIR BUILD...
set -eu; here=$(cd "$(dirname "$0")" && pwd); project=$1; api=$2; round=$3; out=$4; shift 4; tree=$here/../../../canon/tree; m=$(mktemp)
{ cat "$here/reader-1.txt"; cat "$tree/process/settling.md"; cat "$here/reader-2.txt"; cat "$project"; for p in "$api" "$tree/packs/storage.md"; do printf '\n---\n\n'; cat "$p"; done
for n in "$@"; do printf '\n---\n\nOne build, in %s:\n\n```\n' "${n%-*}"; cat "$round/$n"/server.* "$round/$n"/main.rs 2>/dev/null || true; printf '```\n'; done; } > "$m"
for b in A D; do eval "x=\$$b"; BUILDER=$x sh "$here/../build.sh" "$out/$b" "$m" & done; wait
