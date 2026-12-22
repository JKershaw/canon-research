#!/bin/sh
# Ask readers about one array. Usage: A=.. B=.. D=.. read.sh DEFINITION BUILDS_DIR OUT_DIR [READER_TEXT]
set -eu; here=$(cd "$(dirname "$0")" && pwd); m=$(mktemp)
{ cat "${4:-$here/reader.txt}" "$1"; for n in A-plain-1 B-plain-1 C-plain-1 D-plain-1 A-stance-1; do printf '\n---\n\nOne build:\n\n```js\n'; cat "$2/$n/queue.mjs"; printf '```\n'; done; } > "$m"
for b in A B D; do eval "x=\$$b"; BUILDER=$x sh "$here/../build.sh" "$3/$b" "$m" & done; wait
