#!/bin/sh
# Three flavours by four builders. Usage: A=.. B=.. C=.. D=.. build.sh PROJECT DISPATCH_API OUT_DIR
set -eu; here=$(cd "$(dirname "$0")" && pwd); export here project=$1 api=$2 out=$3 packs=$here/../../../canon/tree/packs A B C D
for f in ${FLAVOURS:-node python rust}; do for b in A B C D; do echo $f $b; done; done | xargs -P 12 -n 2 sh -c '
d=$out/$1-$2; test -f "$d/receipt.json" && exit 0; m=$(mktemp); F=$(sed -n "1s/# //p" "$packs/$1.md")
{ cat "$here/ask.txt"; sed "s#FLAVOUR#[$F](packs/$1.md)#" "$project"; for p in "$api" "$packs/storage.md" "$packs/$1.md"; do printf "\n---\n\n"; cat "$p"; done; } > "$m"
eval "BUILDER=\$$2"; export BUILDER; sh "$here/../build.sh" "$d" "$m" || echo "FAILED $d"; rm "$m"' _
